import 'dotenv/config';
import { z } from 'zod';

const optional = z
  .string()
  .optional()
  .transform((v) => (v === undefined || v.trim() === '' ? undefined : v.trim()));

const EnvSchema = z
  .object({
    MONDAY_MODE: z.enum(['mock', 'live']).default('mock'),
    MONDAY_API_TOKEN: optional,
    MONDAY_API_VERSION: z.string().default('2026-10'),
    MONDAY_SIGNING_SECRET: optional,
    MONDAY_WORKSPACE_ID: optional,
    MANAGER_USER_ID: z.string().default('1001'),
    DIRECTOR_USER_ID: z.string().default('1002'),
    APPROVAL_THRESHOLD_USD: z.coerce.number().positive().default(10_000),
    PUBLIC_URL: optional,
    PORT: z.coerce.number().int().default(3000),
    DOMO_CLIENT_ID: optional,
    DOMO_CLIENT_SECRET: optional,
    DOMO_API_HOST: z.string().url().default('https://api.domo.com'),
    LOG_LEVEL: z.string().default('info'),
  })
  .refine((e) => e.MONDAY_MODE === 'mock' || e.MONDAY_API_TOKEN, {
    message: 'MONDAY_API_TOKEN is required when MONDAY_MODE=live',
  });

export type Env = z.infer<typeof EnvSchema>;

export function loadEnv(source: NodeJS.ProcessEnv = process.env): Env {
  return EnvSchema.parse(source);
}
