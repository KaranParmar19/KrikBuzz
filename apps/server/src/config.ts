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
  INSTANCE_ID: z.string().min(1).default(() => `api-${randomUUID().slice(0, 8)}`),
  DATABASE_URL: z
    .string()
    .min(1)
    .default('postgres://krikbuzz:krikbuzz@localhost:5432/krikbuzz'),
  REDIS_URL: z.string().optional().transform((v) => (v && v.trim() ? v.trim() : undefined)),
  JWT_SECRET: z
    .string()
    .min(16, 'JWT_SECRET must be at least 16 characters')
    .default('dev-secret-change-in-production-min-32-chars'),
  ADMIN_EMAIL: z.string().email().default('admin@krikbuzz.local'),
  ADMIN_PASSWORD: z.string().min(8).default('admin-change-me-123'),
  ADMIN_NAME: z.string().min(1).max(40).default('Match Referee'),
  WEB_ORIGIN: z.string().default('http://localhost:5173,http://localhost:8080'),
  SIM_ENABLED: boolFromEnv.transform((v) => v ?? true),
  SIM_INTERVAL_MS: z.coerce.number().int().min(200).max(3000).default(2500),
  SIM_SEED: z.coerce.number().int().default(20261225),
  DEMO_OVERS: z.coerce.number().int().min(2).max(20).default(10),
  LLM_PROVIDER: z.enum(['gemini', 'fake']).default('gemini'),
  GEMINI_API_KEY: z.string().optional().transform((v) => (v && v.trim() ? v.trim() : undefined)),
  GEMINI_MODEL: z.string().default('gemini-2.5-flash'),
  GEMINI_MODEL_FAST: z.string().default('gemini-2.5-flash-lite'),
  VAPID_PUBLIC_KEY: z.string().optional().transform((v) => (v && v.trim() ? v.trim() : undefined)),
  VAPID_PRIVATE_KEY: z.string().optional().transform((v) => (v && v.trim() ? v.trim() : undefined)),
  VAPID_SUBJECT: z.string().default('mailto:admin@krikbuzz.local'),
  STATIC_DIR: z.string().optional().transform((v) => (v && v.trim() ? v.trim() : undefined)),
});

export type AppConfig = z.infer<typeof envSchema>;

export function loadConfig(env: NodeJS.ProcessEnv = process.env): AppConfig {
  const parsed = envSchema.safeParse(env);
  if (!parsed.success) {
    const details = parsed.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; ');
    throw new Error(`Invalid environment configuration: ${details}`);
  }
  return parsed.data;
}
