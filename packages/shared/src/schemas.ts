import { z } from 'zod';
import { PREDICTION_BUCKETS } from './buckets.js';

export const signupSchema = z.object({
  email: z.string().trim().toLowerCase().email('Enter a valid email address').max(120),
  password: z.string().min(8, 'Password must be at least 8 characters').max(128),
  name: z
    .string()
    .trim()
    .min(1, 'Enter your name')
    .max(40, 'Name must be 40 characters or fewer'),
});

export const loginSchema = z.object({
  email: z.string().trim().toLowerCase().email('Enter a valid email address').max(120),
  password: z.string().min(1, 'Enter your password').max(128),
});

export const predictionBucketSchema = z.enum(PREDICTION_BUCKETS);

export const createPredictionSchema = z.object({
  innings: z.union([z.literal(1), z.literal(2)]),
  over: z.number().int().min(0).max(50),
  bucket: predictionBucketSchema,
});

export const chatMessageSchema = z.object({
  text: z
    .string()
    .transform((s) => s.trim())
    .pipe(
      z
        .string()
        .min(1, 'Type a message before sending')
        .max(280, 'Messages must be 280 characters or fewer'),
    ),
});

export const askQuestionSchema = z.object({
  question: z
    .string()
    .transform((s) => s.trim())
    .pipe(
      z
        .string()
        .min(3, 'Ask a question of at least 3 characters')
        .max(300, 'Questions must be 300 characters or fewer'),
    ),
});

export const simulateForceOutcomeSchema = z.enum([
  '0',
  '1',
  '2',
  '3',
  '4',
  '6',
  'W',
  'wd',
  'nb',
]);

export const simulateActionSchema = z.object({
  action: z.enum(['step', 'speed', 'pause', 'resume', 'new_cycle']),
  count: z.number().int().min(1).max(60).optional(),
  intervalMs: z.number().int().min(200).max(3000).optional(),
  force: simulateForceOutcomeSchema.optional(),
});

export const pushSubscribeSchema = z.object({
  matchId: z.string().min(1).max(64),
  subscription: z.object({
    endpoint: z.string().url().max(1000),
    keys: z.object({
      p256dh: z.string().min(1).max(300),
      auth: z.string().min(1).max(300),
    }),
  }),
});

export const pushUnsubscribeSchema = z.object({
  endpoint: z.string().url().max(1000),
});

export type SignupInput = z.infer<typeof signupSchema>;
export type LoginInput = z.infer<typeof loginSchema>;
export type CreatePredictionInput = z.infer<typeof createPredictionSchema>;
export type ChatInput = z.infer<typeof chatMessageSchema>;
export type AskInput = z.infer<typeof askQuestionSchema>;
export type SimulateActionInput = z.infer<typeof simulateActionSchema>;
export type SimulateForceOutcome = z.infer<typeof simulateForceOutcomeSchema>;
