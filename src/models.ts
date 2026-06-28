import { ConfigManager, LLMProvider } from './config';

export interface ModelInfo {
  id: string;
  name: string;
  description?: string;
}

export class ModelManager {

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
      console.warn(`[Glow] Failed to dynamically fetch ${provider} models.`, e);
    }

    return [];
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
    const activeModel = model;

    if (!activeModel) {
      throw new Error(`No model is configured for ${provider.toUpperCase()}. Please select a model first.`);
    }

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
