import * as vscode from 'vscode';
import { ConfigManager, LLMProvider } from './config';
import { GitManager, Repository } from './git';
import { ModelManager } from './models';
import { ContextManager } from './context';

let activeAbortController: AbortController | undefined;
let statusBarItem: vscode.StatusBarItem | undefined;
let isHandlingCommand = false;

export async function activate(context: vscode.ExtensionContext) {
  console.log('[Glow] Extension activating...');

  // Initialize Git API
  const gitInitialized = await GitManager.initialize();
  if (!gitInitialized) {
    vscode.window.showErrorMessage(
      'Glow: Failed to find VS Code Git extension. Please make sure Git is enabled.'
    );
    return;
  }

  // Create Status Bar Item
  statusBarItem = vscode.window.createStatusBarItem(
    vscode.StatusBarAlignment.Left,
    100
  );
  statusBarItem.command = 'glow.selectModel';
  context.subscriptions.push(statusBarItem);
  updateStatusBar();
  statusBarItem.show();

  // Listen for config changes to update status bar
  let isPrompting = false;
  context.subscriptions.push(
    vscode.workspace.onDidChangeConfiguration(async (e) => {
      if (e.affectsConfiguration('glow.provider')) {
        if (!isHandlingCommand && !isPrompting) {
          isPrompting = true;
          try {
            const provider = ConfigManager.getProvider();
            await selectModelForProvider(context, provider);
          } finally {
            isPrompting = false;
          }
        }
      }
      if (e.affectsConfiguration('glow.provider') || e.affectsConfiguration('glow.model')) {
        updateStatusBar();
      }
    })
  );

  // Set initial SCM generating context
  vscode.commands.executeCommand('setContext', 'glow.generating', false);

  // Command: Generate Commit Message
  const generateCommand = vscode.commands.registerCommand(
    'glow.generateCommitMessage',
    async () => {
      const repo = GitManager.getActiveRepository();
      if (!repo) {
        vscode.window.showErrorMessage('Glow: No active Git repository found.');
        return;
      }

      // Check if already generating
      if (activeAbortController) {
        vscode.window.showWarningMessage('Glow: Message generation is already in progress.');
        return;
      }

      // Fetch staging diff
      let diff = '';
      try {
        diff = await GitManager.getStagedDiff(repo);
      } catch (err: any) {
        vscode.window.showErrorMessage(`Glow: Error fetching staged diff: ${err.message}`);
        return;
      }

      if (!diff || diff.trim().length === 0) {
        vscode.window.showWarningMessage(
          'Glow: No staged changes found. Please stage your changes before generating a commit message.'
        );
        return;
      }

      // Read Workspace Context (e.g. CHANGELOG.md)
      let workspaceContext = '';
      try {
        workspaceContext = await ContextManager.getWorkspaceContext(repo.rootUri.fsPath);
      } catch (err) {
        console.warn('[Glow] Error fetching workspace context:', err);
      }

      const provider = ConfigManager.getProvider();
      const model = ConfigManager.getModel();

      if (!model) {
        const action = await vscode.window.showErrorMessage(
          `Glow: No model is selected for ${provider.toUpperCase()}. Please select a model first.`,
          'Select Model'
        );
        if (action === 'Select Model') {
          await vscode.commands.executeCommand('glow.selectModel');
        }
        return;
      }

      const systemPrompt = ConfigManager.getSystemPrompt();

      // Retrieve API key if required
      let apiKey: string | undefined;
      if (provider !== 'ollama') {
        apiKey = await ConfigManager.getApiKey(context, provider);
        if (!apiKey) {
          const action = await vscode.window.showErrorMessage(
            `Glow: API Key for ${provider.toUpperCase()} is not configured.`,
            'Configure API Key'
          );
          if (action === 'Configure API Key') {
            await vscode.commands.executeCommand('glow.configureKeys');
          }
          return;
        }
      }

      // Set generating context
      vscode.commands.executeCommand('setContext', 'glow.generating', true);
      activeAbortController = new AbortController();

      // Setup LLM input prompt
      const compactedDiff = GitManager.compactDiff(diff);
      let userPrompt = '';
      if (workspaceContext) {
        userPrompt += `Here is context from relevant project documentation:\n${workspaceContext}\n\n`;
      }
      userPrompt += `Here is the staged git diff:\n${compactedDiff}`;

      try {
        await vscode.window.withProgress(
          {
            location: vscode.ProgressLocation.Notification,
            title: 'Glow: Generating commit message...',
            cancellable: true
          },
          async (progress, token) => {
            token.onCancellationRequested(() => {
              cancelGeneration();
            });

            if (activeAbortController) {
              const commitMessage = await ModelManager.generateCommitMessage(
                provider,
                model,
                systemPrompt,
                userPrompt,
                apiKey,
                activeAbortController.signal
              );
              
              GitManager.writeToCommitInput(repo, commitMessage);
              vscode.window.showInformationMessage('Glow: Commit message generated!');
            }
          }
        );
      } catch (err: any) {
        if (err.name === 'AbortError' || err.message === 'canceled') {
          // Handled cancellation
        } else {
          vscode.window.showErrorMessage(`Glow: Error generating message: ${err.message}`);
        }
      } finally {
        // Reset state
        activeAbortController = undefined;
        vscode.commands.executeCommand('setContext', 'glow.generating', false);
      }
    }
  );

  // Command: Cancel Generation
  const cancelCommand = vscode.commands.registerCommand('glow.cancelGeneration', () => {
    cancelGeneration();
  });

  // Command: Select Model / Provider
  const selectModelCommand = vscode.commands.registerCommand(
    'glow.selectModel',
    async () => {
      const providers: { label: string; id: LLMProvider; description: string }[] = [
        { label: 'OpenAI', id: 'openai', description: 'Query OpenAI GPT models' },
        { label: 'Anthropic', id: 'anthropic', description: 'Query Claude models' },
        { label: 'Google Gemini', id: 'google', description: 'Query Gemini models' },
        { label: 'OpenRouter', id: 'openrouter', description: 'Query open-source and proprietary models' },
        { label: 'Ollama', id: 'ollama', description: 'Query local Ollama models' }
      ];

      const selectedProviderItem = await vscode.window.showQuickPick(providers, {
        placeHolder: 'Select LLM Provider'
      });

      if (!selectedProviderItem) return;
      const provider = selectedProviderItem.id;

      isHandlingCommand = true;
      try {
        // Save provider
        await ConfigManager.setProvider(provider);
        // Prompt for key and select model
        await selectModelForProvider(context, provider);
      } finally {
        isHandlingCommand = false;
      }
    }
  );

  // Command: Configure API Keys
  const configureKeysCommand = vscode.commands.registerCommand(
    'glow.configureKeys',
    async () => {
      const options = [
        { label: 'OpenAI API Key', provider: 'openai' as LLMProvider },
        { label: 'Anthropic API Key', provider: 'anthropic' as LLMProvider },
        { label: 'Google API Key', provider: 'google' as LLMProvider },
        { label: 'OpenRouter API Key', provider: 'openrouter' as LLMProvider }
      ];

      const selectedOption = await vscode.window.showQuickPick(options, {
        placeHolder: 'Select API Key to configure'
      });

      if (!selectedOption) return;

      const provider = selectedOption.provider;
      const existingKey = await ConfigManager.getApiKey(context, provider);

      const input = await vscode.window.showInputBox({
        prompt: `Enter API Key for ${provider.toUpperCase()}${existingKey ? ' (leave empty to remove existing)' : ''}`,
        password: true,
        placeHolder: existingKey ? '••••••••••••••••' : 'Key content'
      });

      if (input === undefined) return; // User cancelled

      if (input.trim() === '') {
        if (existingKey) {
          await ConfigManager.deleteApiKey(context, provider);
          vscode.window.showInformationMessage(`Glow: API Key for ${provider.toUpperCase()} has been deleted.`);
        }
      } else {
        await ConfigManager.setApiKey(context, provider, input);
        vscode.window.showInformationMessage(`Glow: API Key for ${provider.toUpperCase()} configured successfully.`);
        
        // Auto-trigger model selection for this provider
        isHandlingCommand = true;
        try {
          await ConfigManager.setProvider(provider);
          await selectModelForProvider(context, provider);
        } finally {
          isHandlingCommand = false;
        }
      }
    }
  );

  context.subscriptions.push(
    generateCommand,
    cancelCommand,
    selectModelCommand,
    configureKeysCommand
  );
}

function cancelGeneration() {
  if (activeAbortController) {
    activeAbortController.abort();
    activeAbortController = undefined;
    vscode.commands.executeCommand('setContext', 'glow.generating', false);
    vscode.window.showInformationMessage('Glow: Generation cancelled.');
  }
}

function updateStatusBar() {
  if (!statusBarItem) return;
  const provider = ConfigManager.getProvider();
  const model = ConfigManager.getModel();
  const displayText = model || '(Select Model...)';
  statusBarItem.text = `$(sparkle) Glow: ${displayText}`;
  statusBarItem.tooltip = model
    ? `Glow: Active model is ${model} (${provider}). Click to select model.`
    : `Glow: No model configured. Click to select model.`;
}

export function deactivate() {
  if (activeAbortController) {
    activeAbortController.abort();
  }
}

interface ModelInfo {
  id: string;
  name: string;
}

async function ensureApiKey(context: vscode.ExtensionContext, provider: LLMProvider): Promise<string | undefined> {
  if (provider === 'ollama') {
    return undefined;
  }
  let apiKey = await ConfigManager.getApiKey(context, provider);
  if (!apiKey) {
    const input = await vscode.window.showInputBox({
      prompt: `Enter API Key for ${provider.toUpperCase()}`,
      password: true,
      placeHolder: 'Key content'
    });
    if (input && input.trim() !== '') {
      await ConfigManager.setApiKey(context, provider, input);
      apiKey = input.trim();
      vscode.window.showInformationMessage(`Glow: API Key for ${provider.toUpperCase()} configured successfully.`);
    }
  }
  return apiKey;
}

async function selectModelForProvider(context: vscode.ExtensionContext, provider: LLMProvider): Promise<void> {
  let apiKey: string | undefined;
  if (provider !== 'ollama') {
    apiKey = await ensureApiKey(context, provider);
    if (!apiKey) {
      const choice = await vscode.window.showWarningMessage(
        `Glow: API Key for ${provider.toUpperCase()} is required to fetch models dynamically.`,
        'Configure API Key',
        'Enter Custom Model Name'
      );
      if (choice === 'Configure API Key') {
        await selectModelForProvider(context, provider);
        return;
      } else if (choice === 'Enter Custom Model Name') {
        const customName = await vscode.window.showInputBox({
          prompt: 'Enter the exact model identifier (e.g. gpt-4o-mini, claude-3-5-sonnet-latest)',
          placeHolder: 'model-identifier'
        });
        if (!customName) return;
        const modelId = customName.trim();
        await ConfigManager.setModel(modelId);
        updateStatusBar();
        vscode.window.showInformationMessage(`Glow: Configured to use ${provider}/${modelId}`);
        return;
      } else {
        return; // user cancelled completely
      }
    }
  }

  let models: ModelInfo[] = [];
  const providerLabel = provider.charAt(0).toUpperCase() + provider.slice(1);
  await vscode.window.withProgress(
    {
      location: vscode.ProgressLocation.Notification,
      title: `Glow: Fetching ${providerLabel} models...`,
      cancellable: false
    },
    async () => {
      models = await ModelManager.fetchModels(provider, apiKey);
    }
  );

  const modelItems = models.map((m) => ({
    label: m.name,
    id: m.id,
    description: m.id
  }));

  const placeholder = modelItems.length > 0
    ? `Select model for ${providerLabel}`
    : `No models found for ${providerLabel}. Enter a custom model name.`;

  const selectedModelItem = await vscode.window.showQuickPick(
    [...modelItems, { label: '$(edit) Enter custom model name...', id: 'custom', description: '' }],
    { placeHolder: placeholder }
  );

  if (!selectedModelItem) return;

  let modelId = selectedModelItem.id;
  if (modelId === 'custom') {
    const customName = await vscode.window.showInputBox({
      prompt: 'Enter the exact model identifier (e.g. gpt-4o-mini, llama3.1)',
      placeHolder: 'model-identifier'
    });
    if (!customName) return;
    modelId = customName.trim();
  }

  await ConfigManager.setModel(modelId);
  updateStatusBar();
  vscode.window.showInformationMessage(`Glow: Configured to use ${provider}/${modelId}`);
}
