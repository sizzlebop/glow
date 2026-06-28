import { ConfigManager, LLMProvider } from './config';

export interface ModelInfo {
  id: string;
  name: string;
  description?: string;
}

export class ModelManager {
  private static readonly FALLBACK_MODELS: Record<LLMProvider, ModelInfo[]> = {
    openai: [
      { id: 'gpt-5.5', name: 'GPT-5.5' },
      { id: 'gpt-5.4-mini', name: 'GPT-5.4 Mini' },
      { id: 'o3-mini', name: 'o3 Mini' },
      { id: 'o1-mini', name: 'o1 Mini' },
      { id: 'gpt-4o-mini', name: 'GPT-4o Mini' }
    ],
    anthropic: [
      { id: 'claude-sonnet-4-6', name: 'Claude 4.6 Sonnet' },
      { id: 'claude-haiku-4-5', name: 'Claude 4.5 Haiku' },
      { id: 'claude-opus-4-8', name: 'Claude 4.8 Opus' },
      { id: 'claude-3-5-sonnet-latest', name: 'Claude 3.5 Sonnet' }
    ],
    google: [
      { id: 'gemini-3.5-flash', name: 'Gemini 3.5 Flash' },
      { id: 'gemini-3.1-pro-preview', name: 'Gemini 3.1 Pro Preview' },
      { id: 'gemini-1.5-flash', name: 'Gemini 1.5 Flash' },
      { id: 'gemini-1.5-pro', name: 'Gemini 1.5 Pro' }
    ],
    openrouter: [
      { id: 'openrouter/free', name: 'Auto Free Router' },
      { id: 'google/gemini-2.5-flash:free', name: 'Gemini 2.5 Flash (Free)' },
      { id: 'meta-llama/llama-3-8b-instruct:free', name: 'Llama 3 8B Instruct (Free)' },
      { id: 'deepseek/deepseek-chat', name: 'DeepSeek V3' }
    ],
    ollama: [
      { id: 'llama3:latest', name: 'Llama 3 (Latest)' },
      { id: 'gemma2:latest', name: 'Gemma 2 (Latest)' },
      { id: 'mistral:latest', name: 'Mistral (Latest)' },
      { id: 'phi3:latest', name: 'Phi 3 (Latest)' }
    ]
  };

  public static getFallbackModels(provider: LLMProvider): ModelInfo[] {
    return this.FALLBACK_MODELS[provider];
  }

  public static async fetchModels(provider: LLMProvider, apiKey?: string): Promise<ModelInfo[]> {
    const baseUrl = ConfigManager.getBaseUrl(provider);

    try {
      switch (provider) {
        case 'ollama': {
          const res = await fetch(`${baseUrl}/api/tags`, {
            cache: 'no-store',
            headers: {
              'Cache-Control': 'no-cache',
              'Pragma': 'no-cache'
            }
          });
          if (!res.ok) throw new Error(`HTTP ${res.status}`);
          const json = (await res.json()) as { models?: { name: string }[] };
          if (json.models && json.models.length > 0) {
            return json.models.map((m) => ({ id: m.name, name: m.name }));
          }
          break;
        }

        case 'openrouter': {
          const res = await fetch(`${baseUrl}/models`, {
            cache: 'no-store',
            headers: {
              'Cache-Control': 'no-cache',
              'Pragma': 'no-cache'
            }
          });
          if (!res.ok) throw new Error(`HTTP ${res.status}`);
          const json = (await res.json()) as { data?: { id: string; name?: string }[] };
          if (json.data && json.data.length > 0) {
            return json.data.map((m) => ({
              id: m.id,
              name: m.name || m.id
            }));
          }
          break;
        }

        case 'openai': {
          if (!apiKey) throw new Error('API Key not configured');
          const res = await fetch(`${baseUrl}/models`, {
            cache: 'no-store',
            headers: {
              Authorization: `Bearer ${apiKey}`,
              'Cache-Control': 'no-cache',
              'Pragma': 'no-cache'
            }
          });
          if (!res.ok) throw new Error(`HTTP ${res.status}`);
          const json = (await res.json()) as { data?: { id: string }[] };
          if (json.data && json.data.length > 0) {
            // Filter to keep chat/text generation models primarily
            return json.data
              .filter((m) => {
                const id = m.id.toLowerCase();
                return (
                  id.startsWith('gpt-') ||
                  id.startsWith('o1-') ||
                  id.startsWith('o3-') ||
                  id.startsWith('o4-') ||
                  id.startsWith('o5-')
                );
              })
              .map((m) => ({ id: m.id, name: m.id }));
          }
          break;
        }

        case 'anthropic': {
          if (!apiKey) throw new Error('API Key not configured');
          const res = await fetch(`${baseUrl}/models`, {
            cache: 'no-store',
            headers: {
              'x-api-key': apiKey,
              'anthropic-version': '2023-06-01',
              'Cache-Control': 'no-cache',
              'Pragma': 'no-cache'
            }
          });
          if (!res.ok) throw new Error(`HTTP ${res.status}`);
          const json = (await res.json()) as { data?: { id: string; display_name?: string }[] };
          if (json.data && json.data.length > 0) {
            return json.data.map((m) => ({
              id: m.id,
              name: m.display_name || m.id
            }));
          }
          break;
        }

        case 'google': {
          if (!apiKey) throw new Error('API Key not configured');
          // Google Gemini list models endpoint
          const res = await fetch(`${baseUrl}/v1beta/models?key=${apiKey}`, {
            cache: 'no-store',
            headers: {
              'Cache-Control': 'no-cache',
              'Pragma': 'no-cache'
            }
          });
          if (!res.ok) throw new Error(`HTTP ${res.status}`);
          const json = (await res.json()) as {
            models?: { name: string; displayName?: string; supportedGenerationMethods?: string[] }[];
          };
          if (json.models && json.models.length > 0) {
            return json.models
              .filter((m) => {
                const name = m.name.toLowerCase();
                const isGemini = name.includes('gemini');
                const supportsChat = m.supportedGenerationMethods?.includes('generateContent') ?? false;
                return isGemini && supportsChat;
              })
              .map((m) => {
                // Strip models/ prefix
                const cleanId = m.name.startsWith('models/') ? m.name.substring(7) : m.name;
                return {
                  id: cleanId,
                  name: m.displayName || cleanId
                };
              });
          }
          break;
        }
      }
    } catch (e) {
      console.warn(`[Glow] Failed to dynamically fetch ${provider} models, falling back to static list.`, e);
    }

    return this.getFallbackModels(provider);
  }

  public static async generateCommitMessage(
    provider: LLMProvider,
    model: string,
    systemPrompt: string,
    userPrompt: string,
    apiKey: string | undefined,
    signal: AbortSignal
  ): Promise<string> {
    const baseUrl = ConfigManager.getBaseUrl(provider);
    const temperature = ConfigManager.getTemperature();
    const activeModel = model || this.getFallbackModels(provider)[0].id;

    switch (provider) {
      case 'openai':
      case 'openrouter':
      case 'ollama': {
        const headers: Record<string, string> = {
          'Content-Type': 'application/json'
        };
        if (provider === 'openai' && apiKey) {
          headers['Authorization'] = `Bearer ${apiKey}`;
        } else if (provider === 'openrouter') {
          if (apiKey) {
            headers['Authorization'] = `Bearer ${apiKey}`;
          }
          headers['HTTP-Referer'] = 'https://pinkpixel.dev';
          headers['X-Title'] = 'Glow VS Code Extension';
        }

        const url = provider === 'ollama'
          ? `${baseUrl}/v1/chat/completions`
          : `${baseUrl}/chat/completions`;

        const res = await fetch(url, {
          method: 'POST',
          headers,
          body: JSON.stringify({
            model: activeModel,
            messages: [
              { role: 'system', content: systemPrompt },
              { role: 'user', content: userPrompt }
            ],
            temperature
          }),
          signal
        });

        if (!res.ok) {
          const text = await res.text();
          throw new Error(`API error (${res.status}): ${text}`);
        }

        const json = (await res.json()) as {
          choices?: { message?: { content?: string } }[];
          error?: { message?: string };
        };

        if (json.error?.message) {
          throw new Error(json.error.message);
        }

        const result = json.choices?.[0]?.message?.content;
        if (!result) {
          throw new Error('No content returned from model');
        }
        return result.trim();
      }

      case 'anthropic': {
        if (!apiKey) throw new Error('Anthropic API Key is not configured.');
        const res = await fetch(`${baseUrl}/messages`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'x-api-key': apiKey,
            'anthropic-version': '2023-06-01'
          },
          body: JSON.stringify({
            model: activeModel,
            max_tokens: 1000,
            system: systemPrompt,
            messages: [
              { role: 'user', content: userPrompt }
            ],
            temperature
          }),
          signal
        });

        if (!res.ok) {
          const text = await res.text();
          throw new Error(`API error (${res.status}): ${text}`);
        }

        const json = (await res.json()) as {
          content?: { text?: string }[];
          error?: { message?: string };
        };

        if (json.error?.message) {
          throw new Error(json.error.message);
        }

        const result = json.content?.[0]?.text;
        if (!result) {
          throw new Error('No content returned from Claude');
        }
        return result.trim();
      }

      case 'google': {
        if (!apiKey) throw new Error('Google Gemini API Key is not configured.');
        const url = `${baseUrl}/v1beta/models/${activeModel}:generateContent?key=${apiKey}`;
        const res = await fetch(url, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json'
          },
          body: JSON.stringify({
            systemInstruction: {
              parts: [{ text: systemPrompt }]
            },
            contents: [
              {
                role: 'user',
                parts: [{ text: userPrompt }]
              }
            ],
            generationConfig: {
              temperature
            }
          }),
          signal
        });

        if (!res.ok) {
          const text = await res.text();
          throw new Error(`API error (${res.status}): ${text}`);
        }

        const json = (await res.json()) as {
          candidates?: { content?: { parts?: { text?: string }[] } }[];
          error?: { message?: string };
        };

        if (json.error?.message) {
          throw new Error(json.error.message);
        }

        const result = json.candidates?.[0]?.content?.parts?.[0]?.text;
        if (!result) {
          throw new Error('No content returned from Gemini');
        }
        return result.trim();
      }

      default:
        throw new Error(`Unsupported provider: ${provider}`);
    }
  }
}
