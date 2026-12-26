import { isIP } from 'node:net';
import type { FastifyRequest } from 'fastify';
import type { AppConfig } from '../config.js';

function normalizeIp(raw: string): string {
  const trimmed = raw.trim();
  if (trimmed.startsWith('::ffff:')) {
    const v4 = trimmed.slice(7);
    if (isIP(v4) === 4) return v4;
  }
  return trimmed;
}

/**
 * Returns true if the direct socket address is a loopback or RFC1918/ULA private
 * network address (e.g., local Nginx, Docker network, Fly internal proxy, or cloudflared).
 */
export function isTrustedProxyAddress(address: string | undefined): boolean {
  if (!address) return false;
  const ip = normalizeIp(address);
  if (ip === '127.0.0.1' || ip === '::1') return true;
  if (ip.startsWith('10.')) return true;
  if (ip.startsWith('192.168.')) return true;
  if (ip.startsWith('172.')) {
    const second = Number.parseInt(ip.split('.')[1] ?? '', 10);
    if (second >= 16 && second <= 31) return true;
  }
  const lower = ip.toLowerCase();
  if (
    lower.includes(':') &&
    (/^(?:fc|fd)[0-9a-f]{2}:/.test(lower) || lower.startsWith('fe80:'))
  ) {
    return true;
  }
  return false;
}

/**
 * Resolves the canonical client IP for rate limiting and Turnstile Siteverify `remoteip`.
 * Only honours `CF-Connecting-IP` when `TRUST_CLOUDFLARE_PROXY` is explicitly enabled AND
 * the direct socket peer is a trusted proxy address, preventing header spoofing.
 */
export function resolveClientIp(req: FastifyRequest, config: Pick<AppConfig, 'TRUST_CLOUDFLARE_PROXY'>): string {
  if (config.TRUST_CLOUDFLARE_PROXY && isTrustedProxyAddress(req.socket.remoteAddress)) {
    const cfHeader = req.headers['cf-connecting-ip'];
    const cfRaw = Array.isArray(cfHeader) ? cfHeader[0] : cfHeader;
    if (typeof cfRaw === 'string') {
      const candidate = normalizeIp(cfRaw);
      if (isIP(candidate) !== 0) {
        return candidate;
      }
    }
  }
  return normalizeIp(req.ip || req.socket.remoteAddress || '0.0.0.0');
}
