import { describe, expect, it } from 'vitest';
import { SignJWT, createLocalJWKSet, exportJWK, generateKeyPair } from 'jose';
import type { FastifyReply, FastifyRequest } from 'fastify';
import { isSafePushEndpoint, pushSubscribeSchema } from '@krikbuzz/shared';
import { AuthService } from '../auth/service.js';
import { createAuthGuards } from '../auth/guards.js';
import { MemorySlidingWindowLimiter } from '../chat/rateLimit.js';
import { AppError } from '../errors.js';
import { isTrustedProxyAddress, resolveClientIp } from './clientIp.js';
import { TurnstileVerifier } from './turnstile.js';
import { CloudflareAccessVerifier } from './cloudflareAccess.js';

function fakeRequest(overrides: {
  headers?: Record<string, string>;
  ip?: string;
  remoteAddress?: string;
  body?: unknown;
}): FastifyRequest {
  return {
    headers: overrides.headers ?? {},
    ip: overrides.ip ?? '203.0.113.10',
    socket: { remoteAddress: overrides.remoteAddress ?? '203.0.113.10' },
    body: overrides.body,
    authUser: null,
  } as unknown as FastifyRequest;
}

describe('AuthService & authorization guards', () => {
  const secret = 'unit-test-jwt-secret-at-least-32-chars-long';
  const auth = new AuthService(secret);

  it('signs and verifies tokens with strict issuer and audience claims', async () => {
    const token = await auth.signToken({ id: 'u1', role: 'admin', name: 'Ref' });
    const payload = await auth.verifyToken(token);
    expect(payload).toEqual({ sub: 'u1', role: 'admin', name: 'Ref' });

    // Token missing expected iss/aud must be rejected even with the same secret.
    const foreignToken = await new SignJWT({ role: 'admin', name: 'Ref' })
      .setProtectedHeader({ alg: 'HS256' })
      .setSubject('u1')
      .setIssuer('other-app')
      .setAudience('other-api')
      .setExpirationTime('1h')
      .sign(new TextEncoder().encode(secret));
    expect(await auth.verifyToken(foreignToken)).toBeNull();
  });

  it('verifies passwords safely when hash is missing', async () => {
    const hash = await auth.hashPassword('SecretPass123!');
    expect(await auth.verifyPasswordTimingSafe('SecretPass123!', hash)).toBe(true);
    expect(await auth.verifyPasswordTimingSafe('WrongPass123!', hash)).toBe(false);
    expect(await auth.verifyPasswordTimingSafe('SecretPass123!', null)).toBe(false);
  });

  it('revokes admin access immediately when live DB role is demoted or deleted', async () => {
    const adminToken = await auth.signToken({ id: 'admin-1', role: 'admin', name: 'Ref' });
    let liveRole: 'admin' | 'fan' | null = 'admin';
    const { requireRole } = createAuthGuards(auth, {
      lookupUserRole: async () => liveRole,
    });
    const reply = {} as FastifyReply;

    // Active admin succeeds.
    await expect(
      requireRole('admin')(
        fakeRequest({ headers: { authorization: `Bearer ${adminToken}` } }),
        reply,
      ),
    ).resolves.toBeUndefined();

    // Demoted admin is blocked with 403 even with a valid unexpired JWT.
    liveRole = 'fan';
    await expect(
      requireRole('admin')(
        fakeRequest({ headers: { authorization: `Bearer ${adminToken}` } }),
        reply,
      ),
    ).rejects.toMatchObject({ statusCode: 403, code: 'forbidden' });

    // Deleted admin is blocked with 401.
    liveRole = null;
    await expect(
      requireRole('admin')(
        fakeRequest({ headers: { authorization: `Bearer ${adminToken}` } }),
        reply,
      ),
    ).rejects.toMatchObject({ statusCode: 401, code: 'unauthorized' });
  });
});

describe('Cloudflare TurnstileVerifier', () => {
  it('passes through when disabled (no secret configured)', async () => {
    const verifier = new TurnstileVerifier({ hostnames: [] });
    expect(verifier.enabled).toBe(false);
    await expect(verifier.verify(null, 'signup', '1.2.3.4')).resolves.toBeUndefined();
  });

  it('validates success, exact action, and deployment hostname allowlist', async () => {
    const mockFetch: typeof fetch = async (_url, init) => {
      const body = init?.body?.toString() ?? '';
      expect(body).toContain('secret=ts-secret');
      expect(body).toContain('response=valid-token');
      expect(body).toContain('remoteip=198.51.100.7');
      return new Response(
        JSON.stringify({
          success: true,
          action: 'signup',
          hostname: 'match.example.org',
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      );
    };

    const verifier = new TurnstileVerifier({
      secret: 'ts-secret',
      hostnames: ['match.example.org'],
      fetchImpl: mockFetch,
    });

    await expect(verifier.verify('valid-token', 'signup', '198.51.100.7')).resolves.toBeUndefined();

    // Action mismatch must fail closed with 403.
    await expect(verifier.verify('valid-token', 'login', '198.51.100.7')).rejects.toMatchObject({
      statusCode: 403,
      code: 'turnstile_failed',
    });

    // Missing or overlong token must fail closed with 403.
    await expect(verifier.verify('', 'signup', '198.51.100.7')).rejects.toBeInstanceOf(AppError);
    await expect(verifier.verify('x'.repeat(2049), 'signup', '198.51.100.7')).rejects.toBeInstanceOf(
      AppError,
    );
  });

  it('fails closed on hostname mismatch or upstream error', async () => {
    const wrongHost = new TurnstileVerifier({
      secret: 'ts-secret',
      hostnames: ['match.example.org'],
      fetchImpl: async () =>
        new Response(
          JSON.stringify({ success: true, action: 'signup', hostname: 'evil.example.org' }),
          { status: 200 },
        ),
    });
    await expect(wrongHost.verify('tok', 'signup', '1.1.1.1')).rejects.toMatchObject({
      statusCode: 403,
    });

    const upstreamFail = new TurnstileVerifier({
      secret: 'ts-secret',
      hostnames: ['match.example.org'],
      fetchImpl: async () => new Response('down', { status: 502 }),
    });
    await expect(upstreamFail.verify('tok', 'signup', '1.1.1.1')).rejects.toMatchObject({
      statusCode: 403,
    });
  });
});

describe('CloudflareAccessVerifier (Zero Trust)', () => {
  it('verifies RS256 Cf-Access-Jwt-Assertion against team JWKS and AUD', async () => {
    const { publicKey, privateKey } = await generateKeyPair('RS256');
    const jwk = await exportJWK(publicKey);
    jwk.kid = 'cf-key-1';
    jwk.alg = 'RS256';
    const jwks = createLocalJWKSet({ keys: [jwk] });

    const verifier = new CloudflareAccessVerifier({
      teamDomain: 'krikbuzz.cloudflareaccess.com',
      audience: 'aud-tag-123',
      jwks,
    });

    const validJwt = await new SignJWT({ email: 'referee@example.org' })
      .setProtectedHeader({ alg: 'RS256', kid: 'cf-key-1' })
      .setIssuer('https://krikbuzz.cloudflareaccess.com')
      .setAudience('aud-tag-123')
      .setSubject('user-sub-1')
      .setExpirationTime('10m')
      .sign(privateKey);

    const identity = await verifier.verifyRequest(
      fakeRequest({ headers: { 'cf-access-jwt-assertion': validJwt } }),
    );
    expect(identity).toEqual({
      sub: 'user-sub-1',
      email: 'referee@example.org',
      commonName: undefined,
    });

    // Missing assertion fails closed with 403.
    await expect(verifier.verifyRequest(fakeRequest({}))).rejects.toMatchObject({
      statusCode: 403,
      code: 'cf_access_required',
    });

    // Wrong audience fails closed with 403.
    const wrongAudJwt = await new SignJWT({ email: 'referee@example.org' })
      .setProtectedHeader({ alg: 'RS256', kid: 'cf-key-1' })
      .setIssuer('https://krikbuzz.cloudflareaccess.com')
      .setAudience('wrong-aud')
      .setSubject('user-sub-1')
      .setExpirationTime('10m')
      .sign(privateKey);
    await expect(
      verifier.verifyRequest(fakeRequest({ headers: { 'cf-access-jwt-assertion': wrongAudJwt } })),
    ).rejects.toMatchObject({
      statusCode: 403,
      code: 'cf_access_invalid',
    });
  });
});

describe('Trusted proxy and client IP resolution', () => {
  it('rejects CF-Connecting-IP spoofing from untrusted direct peers or when disabled', () => {
    expect(isTrustedProxyAddress('127.0.0.1')).toBe(true);
    expect(isTrustedProxyAddress('172.18.0.5')).toBe(true);
    expect(isTrustedProxyAddress('198.51.100.20')).toBe(false);

    // Disabled -> ignores CF-Connecting-IP even from loopback proxy.
    const req1 = fakeRequest({
      ip: '127.0.0.1',
      remoteAddress: '127.0.0.1',
      headers: { 'cf-connecting-ip': '203.0.113.99' },
    });
    expect(resolveClientIp(req1, { TRUST_CLOUDFLARE_PROXY: false })).toBe('127.0.0.1');

    // Enabled + trusted proxy -> honors validated CF-Connecting-IP.
    expect(resolveClientIp(req1, { TRUST_CLOUDFLARE_PROXY: true })).toBe('203.0.113.99');

    // Enabled + untrusted public peer -> ignores spoofed CF-Connecting-IP.
    const reqSpoof = fakeRequest({
      ip: '198.51.100.20',
      remoteAddress: '198.51.100.20',
      headers: { 'cf-connecting-ip': '203.0.113.99' },
    });
    expect(resolveClientIp(reqSpoof, { TRUST_CLOUDFLARE_PROXY: true })).toBe('198.51.100.20');
  });
});

describe('Web Push SSRF protection', () => {
  it('accepts public HTTPS endpoints and blocks private, loopback, metadata, and HTTP URLs', () => {
    expect(isSafePushEndpoint('https://fcm.googleapis.com/fcm/send/abc123')).toBe(true);
    expect(isSafePushEndpoint('https://updates.push.services.mozilla.com/wpush/v2/xyz')).toBe(true);

    const blocked = [
      'http://fcm.googleapis.com/fcm/send/abc',
      'https://localhost/hook',
      'https://127.0.0.1:8080/api/admin/stats',
      'https://169.254.169.254/latest/meta-data/',
      'https://10.0.0.5/internal',
      'https://172.16.0.1/internal',
      'https://192.168.1.1/router',
      'https://[::1]/internal',
      'https://user:pass@fcm.googleapis.com/fcm/send/abc',
    ];
    for (const url of blocked) {
      expect(isSafePushEndpoint(url)).toBe(false);
      const parsed = pushSubscribeSchema.safeParse({
        matchId: 'demo',
        subscription: { endpoint: url, keys: { p256dh: 'key1', auth: 'key2' } },
      });
      expect(parsed.success).toBe(false);
    }
  });
});

describe('MemorySlidingWindowLimiter', () => {
  it('enforces max requests per window', async () => {
    const limiter = new MemorySlidingWindowLimiter();
    expect((await limiter.check('k', 2, 10_000)).allowed).toBe(true);
    expect((await limiter.check('k', 2, 10_000)).allowed).toBe(true);
    const third = await limiter.check('k', 2, 10_000);
    expect(third.allowed).toBe(false);
    expect(third.retryAfterSec).toBeGreaterThanOrEqual(1);
  });
});
