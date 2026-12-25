export class LlmRateLimitError extends Error {
  constructor(message = 'LLM rate limit exceeded (HTTP 429)') {
    super(message);
    this.name = 'LlmRateLimitError';
  }
}

export interface GenerateJsonOptions {
  timeoutMs: number;
  model?: string;
  systemInstruction?: string;
}

export interface LlmClient {
  readonly providerName: string;
  generateJson<T>(
    prompt: string,
    responseSchema: Record<string, unknown>,
    options: GenerateJsonOptions,
  ): Promise<T | null>;
}
