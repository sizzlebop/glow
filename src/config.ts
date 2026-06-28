import * as vscode from 'vscode';

export type LLMProvider = 'openai' | 'anthropic' | 'google' | 'openrouter' | 'ollama';

export class ConfigManager {
  private static readonly SECRET_PREFIX = 'glow.apiKey.';

  public static getProvider(): LLMProvider {
    const config = vscode.workspace.getConfiguration('glow');
    const provider = config.get<string>('provider', 'openai');
    return (['openai', 'anthropic', 'google', 'openrouter', 'ollama'].includes(provider)
      ? provider
      : 'openai') as LLMProvider;
  }

  public static async setProvider(provider: LLMProvider): Promise<void> {
    const config = vscode.workspace.getConfiguration('glow');
    await config.update('provider', provider, vscode.ConfigurationTarget.Global);
  }

  public static getModel(): string {
    const config = vscode.workspace.getConfiguration('glow');
    return config.get<string>('model', '').trim();
  }

  public static async setModel(model: string): Promise<void> {
    const config = vscode.workspace.getConfiguration('glow');
    await config.update('model', model, vscode.ConfigurationTarget.Global);
  }

  public static getSystemPrompt(): string {
    const config = vscode.workspace.getConfiguration('glow');
    return config.get<string>('systemPrompt', '');
  }

  public static getTemperature(): number {
    const config = vscode.workspace.getConfiguration('glow');
    return config.get<number>('temperature', 0.2);
  }

  public static getIncludeWorkspaceDocs(): boolean {
    const config = vscode.workspace.getConfiguration('glow');
    return config.get<boolean>('includeWorkspaceDocs', true);
  }

  public static getContextFiles(): string[] {
    const config = vscode.workspace.getConfiguration('glow');
    return config.get<string[]>('contextFiles', ['CHANGELOG.md']);
  }

  public static getBaseUrl(provider: LLMProvider): string {
    const config = vscode.workspace.getConfiguration('glow');
    switch (provider) {
      case 'openai':
        return config.get<string>('openaiBaseUrl', 'https://api.openai.com/v1');
      case 'anthropic':
        return config.get<string>('anthropicBaseUrl', 'https://api.anthropic.com/v1');
      case 'google':
        return config.get<string>('googleBaseUrl', 'https://generativelanguage.googleapis.com');
      case 'openrouter':
        return config.get<string>('openrouterBaseUrl', 'https://openrouter.ai/api/v1');
      case 'ollama':
        return config.get<string>('ollamaBaseUrl', 'http://localhost:11434');
    }
  }

  public static async getApiKey(context: vscode.ExtensionContext, provider: LLMProvider): Promise<string | undefined> {
    if (provider === 'ollama') {
      return undefined;
    }
    return await context.secrets.get(this.SECRET_PREFIX + provider);
  }

  public static async setApiKey(context: vscode.ExtensionContext, provider: LLMProvider, key: string): Promise<void> {
    if (provider === 'ollama') {
      return;
    }
    await context.secrets.store(this.SECRET_PREFIX + provider, key.trim());
  }

  public static async deleteApiKey(context: vscode.ExtensionContext, provider: LLMProvider): Promise<void> {
    if (provider === 'ollama') {
      return;
    }
    await context.secrets.delete(this.SECRET_PREFIX + provider);
  }
}
