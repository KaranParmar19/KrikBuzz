import { z } from 'zod';
import { randomUUID } from 'node:crypto';

const boolFromEnv = z
  .union([z.boolean(), z.string()])
  .optional()
  .transform((val) => {
    if (val === undefined) return undefined;
    if (typeof val === 'boolean') return val;
    const normalized = val.trim().toLowerCase();
    return normalized === 'true' || normalized === '1' || normalized === 'yes';
  });

const envSchema = z.object({
  PORT: z.coerce.number().int().min(1).max(65535).default(8080),
  HOST: z.string().default('0.0.0.0'),
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  INSTANCE_ID: z
    .string()
    .min(1)
    .default(() => `api-${randomUUID().slice(0, 8)}`),
  FLY_MACHINE_ID: z.string().min(1).optional(),
  KB_LOCAL_DEMO: boolFromEnv.transform((v) => v ?? false),
  DATABASE_URL: z.string().min(1).default('postgres://krikbuzz:krikbuzz@localhost:5433/krikbuzz'),
  REDIS_URL: z
    .string()
    .optional()
    .transform((v) => (v && v.trim() ? v.trim() : undefined)),
  JWT_SECRET: z
    .string()
    .min(16, 'JWT_SECRET must be at least 16 characters')
    .default('dev-secret-change-in-production-min-32-chars'),
  ADMIN_EMAIL: z.string().email().default('admin@krikbuzz.local'),
  ADMIN_PASSWORD: z.string().min(8).default('admin-change-me-123'),
  ADMIN_NAME: z.string().min(1).max(40).default('Match Referee'),
  GOOGLE_CLIENT_ID: z
    .string()
    .optional()
    .transform((v) => (v && v.trim() ? v.trim() : undefined)),
  WEB_ORIGIN: z.string().default('http://localhost:5173,http://localhost:8080'),
  SIM_ENABLED: boolFromEnv.transform((v) => v ?? true),
  SIM_INTERVAL_MS: z.coerce.number().int().min(200).max(3000).default(2500),
  SIM_SEED: z.coerce.number().int().default(20261225),
  DEMO_OVERS: z.coerce.number().int().min(2).max(20).default(10),
  LLM_PROVIDER: z.enum(['gemini', 'fake']).default('gemini'),
  GEMINI_API_KEY: z
    .string()
    .optional()
    .transform((v) => (v && v.trim() ? v.trim() : undefined)),
  GEMINI_MODEL: z.string().default('gemini-3.5-flash-lite'),
  GEMINI_MODEL_FAST: z.string().default('gemini-3.5-flash-lite'),
  VAPID_PUBLIC_KEY: z
    .string()
    .optional()
    .transform((v) => (v && v.trim() ? v.trim() : undefined)),
  VAPID_PRIVATE_KEY: z
    .string()
    .optional()
    .transform((v) => (v && v.trim() ? v.trim() : undefined)),
  VAPID_SUBJECT: z.string().default('mailto:admin@krikbuzz.local'),
  STATIC_DIR: z
    .string()
    .optional()
    .transform((v) => (v && v.trim() ? v.trim() : undefined)),
  TRUST_CLOUDFLARE_PROXY: boolFromEnv.transform((v) => v ?? false),
  TURNSTILE_SECRET: z
    .string()
    .optional()
    .transform((v) => (v && v.trim() ? v.trim() : undefined)),
  TURNSTILE_HOSTNAMES: z
    .string()
    .optional()
    .transform((v) =>
      v
        ? v
            .split(',')
            .map((h) => h.trim().toLowerCase())
            .filter(Boolean)
        : [],
    ),
  CF_ACCESS_TEAM_DOMAIN: z
    .string()
    .optional()
    .transform((v) => (v && v.trim() ? v.trim().replace(/^https?:\/\//i, '').replace(/\/+$/, '').toLowerCase() : undefined)),
  CF_ACCESS_AUD: z
    .string()
    .optional()
    .transform((v) => (v && v.trim() ? v.trim() : undefined)),
});

export type AppConfig = z.infer<typeof envSchema>;

const CF_ACCESS_DOMAIN_RE = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.cloudflareaccess\.com$/;

export function loadConfig(env: NodeJS.ProcessEnv = process.env): AppConfig {
  const parsed = envSchema.safeParse(env);
  if (!parsed.success) {
    const details = parsed.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; ');
    throw new Error(`Invalid environment configuration: ${details}`);
  }
  const config = parsed.data;
  if (config.FLY_MACHINE_ID) config.INSTANCE_ID = config.FLY_MACHINE_ID;
  if (!env.WEB_ORIGIN && env.RENDER_EXTERNAL_URL) {
    config.WEB_ORIGIN = env.RENDER_EXTERNAL_URL.trim().replace(/\/+$/, '');
  }

  if (Boolean(config.CF_ACCESS_TEAM_DOMAIN) !== Boolean(config.CF_ACCESS_AUD)) {
    throw new Error('CF_ACCESS_TEAM_DOMAIN and CF_ACCESS_AUD must both be set together');
  }
  if (config.CF_ACCESS_TEAM_DOMAIN && !CF_ACCESS_DOMAIN_RE.test(config.CF_ACCESS_TEAM_DOMAIN)) {
    throw new Error('CF_ACCESS_TEAM_DOMAIN must be a valid *.cloudflareaccess.com hostname');
  }
  if (config.TURNSTILE_SECRET && config.TURNSTILE_HOSTNAMES.length === 0) {
    throw new Error('TURNSTILE_HOSTNAMES must be set when TURNSTILE_SECRET is configured');
  }

  if (config.NODE_ENV === 'production' || config.FLY_MACHINE_ID) {
    const origins = config.WEB_ORIGIN.split(',').map((value) => value.trim());
    const local = (host: string) => ['localhost', '127.0.0.1', '[::1]'].includes(host);
    const loopback = origins.every(
      (value) => URL.canParse(value) && local(new URL(value).hostname),
    );
    if (config.KB_LOCAL_DEMO) {
      if (config.FLY_MACHINE_ID || !loopback) {
        throw new Error('KB_LOCAL_DEMO requires the local Compose stack with loopback origins');
      }
      return config;
    }
    const invalid: string[] = [];
    if (
      config.TURNSTILE_SECRET &&
      config.TURNSTILE_HOSTNAMES.some((host) => local(host))
    ) {
      invalid.push('TURNSTILE_HOSTNAMES');
    }
    if (
      !env.DATABASE_URL ||
      config.DATABASE_URL === 'postgres://krikbuzz:krikbuzz@localhost:5433/krikbuzz'
    ) {
      invalid.push('DATABASE_URL');
    }
    if (config.FLY_MACHINE_ID && !config.REDIS_URL) invalid.push('REDIS_URL');
    if (
      !env.JWT_SECRET ||
      config.JWT_SECRET.trim().length < 32 ||
      /^(dev-secret-|scale-demo-|change-me-)/.test(config.JWT_SECRET)
    ) {
      invalid.push('JWT_SECRET');
    }
    if (config.ADMIN_EMAIL.toLowerCase() === 'admin@krikbuzz.local') invalid.push('ADMIN_EMAIL');
    if (
      config.ADMIN_PASSWORD.trim().length < 16 ||
      ['admin-change-me-123', 'change-me-admin-password-123'].includes(config.ADMIN_PASSWORD)
    ) {
      invalid.push('ADMIN_PASSWORD');
    }
    const localTest = !config.FLY_MACHINE_ID && local(config.HOST) && loopback;
    if (
      !localTest &&
      !origins.every((value) => {
        if (!URL.canParse(value)) return false;
        const url = new URL(value);
        return (
          url.protocol === 'https:' &&
          url.origin === value &&
          !local(url.hostname) &&
          !value.includes('*')
        );
      })
    )
      invalid.push('WEB_ORIGIN');
    if (invalid.length) throw new Error(`Set production values for ${invalid.join(', ')}`);
  }
  return config;
}
