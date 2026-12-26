import { createRemoteJWKSet, jwtVerify, type JWTVerifyGetKey } from 'jose';
import type { FastifyRequest } from 'fastify';
import { AppError } from '../errors.js';

export interface CloudflareAccessConfig {
  teamDomain?: string;
  audience?: string;
  jwks?: JWTVerifyGetKey;
}

export interface CloudflareAccessIdentity {
  email?: string;
  sub: string;
  commonName?: string;
}

/**
 * Verifies Cloudflare Access (Zero Trust) `Cf-Access-Jwt-Assertion` JWTs
 * against the team's public JWKS (`/cdn-cgi/access/certs`) and configured AUD tag.
 * Inactive when `CF_ACCESS_TEAM_DOMAIN` / `CF_ACCESS_AUD` are unset.
 */
export class CloudflareAccessVerifier {
  readonly enabled: boolean;
  private readonly issuer: string;
  private readonly audience: string;
  private readonly jwks: JWTVerifyGetKey | null;

  constructor(config: CloudflareAccessConfig) {
    const domain = config.teamDomain?.trim().replace(/^https?:\/\//i, '').replace(/\/+$/, '') ?? '';
    const aud = config.audience?.trim() ?? '';
    this.enabled = domain.length > 0 && aud.length > 0;
    this.issuer = domain ? `https://${domain}` : '';
    this.audience = aud;
    this.jwks = this.enabled
      ? (config.jwks ?? createRemoteJWKSet(new URL(`${this.issuer}/cdn-cgi/access/certs`)))
      : null;
  }

  async verifyRequest(req: FastifyRequest): Promise<CloudflareAccessIdentity | null> {
    if (!this.enabled || !this.jwks) return null;

    const header = req.headers['cf-access-jwt-assertion'];
    const token = (Array.isArray(header) ? header[0] : header)?.trim();
    if (!token) {
      throw new AppError(403, 'cf_access_required', 'Cloudflare Access verification required');
    }

    try {
      const { payload } = await jwtVerify(token, this.jwks, {
        issuer: this.issuer,
        audience: this.audience,
        algorithms: ['RS256'],
      });
      const sub = typeof payload.sub === 'string' ? payload.sub : '';
      const email = typeof payload.email === 'string' ? payload.email : undefined;
      const commonName = typeof payload.common_name === 'string' ? payload.common_name : undefined;
      if (!sub && !commonName) {
        throw new Error('Missing Access subject');
      }
      return { sub: sub || commonName!, email, commonName };
    } catch {
      throw new AppError(403, 'cf_access_invalid', 'Invalid Cloudflare Access assertion');
    }
  }
}
