import { LlmRateLimitError, type GenerateJsonOptions, type LlmClient } from './llm.js';

interface GeminiCandidate {
  content?: {
    parts?: Array<{ text?: string }>;
  };
}

interface GeminiResponse {
  candidates?: GeminiCandidate[];
}

export class GeminiClient implements LlmClient {
  readonly providerName = 'gemini';

  constructor(
    private readonly apiKey: string,
    private readonly defaultModel: string,
  ) {}

  async generateJson<T>(
    prompt: string,
    responseSchema: Record<string, unknown>,
    options: GenerateJsonOptions,
  ): Promise<T | null> {
    const model = options.model ?? this.defaultModel;
    const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(this.apiKey)}`;

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), options.timeoutMs);

    try {
      const body: Record<string, unknown> = {
        contents: [{ role: 'user', parts: [{ text: prompt }] }],
        generationConfig: {
          responseMimeType: 'application/json',
          responseSchema,
          temperature: 0.2,
        },
      };
      if (options.systemInstruction) {
        body.systemInstruction = { parts: [{ text: options.systemInstruction }] };
      }

      const res = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
        signal: controller.signal,
      });

      if (res.status === 429) {
        throw new LlmRateLimitError(`Gemini HTTP 429 on model ${model}`);
      }
      if (!res.ok) {
        const text = await res.text().catch(() => '');
        throw new Error(`Gemini HTTP ${res.status}: ${text.slice(0, 200)}`);
      }

      const data = (await res.json()) as GeminiResponse;
      const rawText = data.candidates?.[0]?.content?.parts?.[0]?.text;
      if (!rawText) return null;
      return JSON.parse(rawText) as T;
    } finally {
      clearTimeout(timer);
    }
  }
}
