import { randomUUID } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { loadConfig } from './config.js';

const production = {
  NODE_ENV: 'production',
  WEB_ORIGIN: 'https://match.example.org',
  DATABASE_URL: 'postgres://db.internal/krikbuzz',
  ADMIN_EMAIL: 'referee@example.org',
  ADMIN_PASSWORD: randomUUID(),
  JWT_SECRET: randomUUID(),
};

describe('deployment configuration', () => {
  it('keeps the loopback demo opt-in separate from a public release', () => {
    expect(() => loadConfig({ NODE_ENV: 'production' })).toThrow(/JWT_SECRET/);
    const demo = { NODE_ENV: 'production', KB_LOCAL_DEMO: 'true' };
    expect(loadConfig(demo).KB_LOCAL_DEMO).toBe(true);
    expect(() => loadConfig({ ...production, ...demo })).toThrow(/KB_LOCAL_DEMO/);
    expect(() => loadConfig({ ...demo, FLY_MACHINE_ID: 'ab123' })).toThrow(/KB_LOCAL_DEMO/);
  });

  it.each([
    ['WEB_ORIGIN', '*'],
    ['WEB_ORIGIN', 'http://match.example.org'],
    ['WEB_ORIGIN', 'https://match.example.org/path'],
    ['JWT_SECRET', 'change-me-to-a-long-random-string-at-least-32-chars'],
    ['ADMIN_PASSWORD', 'change-me-admin-password-123'],
    ['ADMIN_EMAIL', 'admin@krikbuzz.local'],
  ])('rejects invalid production %s', (key, value) => {
    expect(() => loadConfig({ ...production, [key]: value })).toThrow(key);
  });

  it('uses a unique Machine ID and requires Redis for Fly replicas', () => {
    const fly = { ...production, FLY_MACHINE_ID: 'ab123', INSTANCE_ID: 'shared' };
    expect(() => loadConfig(fly)).toThrow(/REDIS_URL/);
    expect(loadConfig({ ...fly, REDIS_URL: 'redis://cache.internal' }).INSTANCE_ID).toBe('ab123');
  });

  it('validates Cloudflare Turnstile and Access configuration rules', () => {
    expect(() => loadConfig({ ...production, TURNSTILE_SECRET: 'secret-123' })).toThrow(
      /TURNSTILE_HOSTNAMES/,
    );
    expect(() =>
      loadConfig({
        ...production,
        TURNSTILE_SECRET: 'secret-123',
        TURNSTILE_HOSTNAMES: 'match.example.org,localhost',
      }),
    ).toThrow(/TURNSTILE_HOSTNAMES/);
    expect(
      loadConfig({
        ...production,
        TURNSTILE_SECRET: 'secret-123',
        TURNSTILE_HOSTNAMES: 'match.example.org',
      }).TURNSTILE_HOSTNAMES,
    ).toEqual(['match.example.org']);

    expect(() =>
      loadConfig({ ...production, CF_ACCESS_TEAM_DOMAIN: 'krikbuzz.cloudflareaccess.com' }),
    ).toThrow(/CF_ACCESS_AUD/);
    expect(() =>
      loadConfig({
        ...production,
        CF_ACCESS_TEAM_DOMAIN: 'evil.example.com',
        CF_ACCESS_AUD: 'aud-1',
      }),
    ).toThrow(/CF_ACCESS_TEAM_DOMAIN/);
    expect(
      loadConfig({
        ...production,
        CF_ACCESS_TEAM_DOMAIN: 'https://krikbuzz.cloudflareaccess.com/',
        CF_ACCESS_AUD: 'aud-1',
      }).CF_ACCESS_TEAM_DOMAIN,
    ).toBe('krikbuzz.cloudflareaccess.com');
  });
});
