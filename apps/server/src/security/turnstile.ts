import type { FastifyRequest } from 'fastify';
import { AppError } from '../errors.js';

export interface TurnstileConfig {
  secret?: string;
  hostnames: string[];
  verifyUrl?: string;
  fetchImpl?: typeof fetch;
}

interface TurnstileSiteverifyResponse {
  success?: boolean;
  action?: string;
  hostname?: string;
  'error-codes'?: string[];
}

const DEFAULT_VERIFY_URL = 'https://challenges.cloudflare.com/turnstile/v0/siteverify';
const MAX_TOKEN_LENGTH = 2048;
const VERIFY_TIMEOUT_MS = 10_000;

/**
 * Canonical server-side Cloudflare Turnstile Siteverify validator.
 * Fails closed (403) on missing/invalid tokens, network/upstream errors,
 * action mismatch, or hostname outside the deployment allowlist.
 */
export class TurnstileVerifier {
  readonly enabled: boolean;
  private readonly secret: string;
  private readonly expectedHostnames: Set<string>;
  private readonly verifyUrl: string;
  private readonly fetchImpl: typeof fetch;

  constructor(config: TurnstileConfig) {
    this.secret = config.secret?.trim() ?? '';
    this.enabled = this.secret.length > 0;
    this.expectedHostnames = new Set(
      config.hostnames
        .map((h) => h.trim().toLowerCase())
        .filter(Boolean),
    );
    this.verifyUrl = config.verifyUrl ?? DEFAULT_VERIFY_URL;
    this.fetchImpl = config.fetchImpl ?? fetch;
  }

  extractToken(req: FastifyRequest): string | null {
    const body = req.body as Record<string, unknown> | null | undefined;
    if (body && typeof body === 'object' && typeof body['cf-turnstile-response'] === 'string') {
      return body['cf-turnstile-response'];
    }
    const header = req.headers['x-turnstile-token'];
    const raw = Array.isArray(header) ? header[0] : header;
    if (typeof raw === 'string') {
      return raw;
    }
    return null;
  }

  async verify(token: string | null, expectedAction: string, clientIp: string): Promise<void> {
    if (!this.enabled) return;

    if (
      typeof token !== 'string' ||
      token.length === 0 ||
      token.length > MAX_TOKEN_LENGTH ||
      this.expectedHostnames.size === 0
    ) {
      throw new AppError(403, 'turnstile_failed', 'Bot verification failed');
    }

    let result: TurnstileSiteverifyResponse;
    try {
      const response = await this.fetchImpl(this.verifyUrl, {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        signal: AbortSignal.timeout(VERIFY_TIMEOUT_MS),
        body: new URLSearchParams({
          secret: this.secret,
          response: token,
          remoteip: clientIp,
        }),
      });
      if (!response.ok) {
        throw new Error(`siteverify HTTP ${response.status}`);
      }
      result = (await response.json()) as TurnstileSiteverifyResponse;
    } catch {
      // Fail closed on network error, timeout, non-2xx, or non-JSON response.
      throw new AppError(403, 'turnstile_failed', 'Bot verification failed');
    }

    const hostname = typeof result.hostname === 'string' ? result.hostname.trim().toLowerCase() : '';
    if (
      result.success !== true ||
      result.action !== expectedAction ||
      !this.expectedHostnames.has(hostname)
    ) {
      throw new AppError(403, 'turnstile_failed', 'Bot verification failed');
    }
  }
}
