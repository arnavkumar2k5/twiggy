import { z } from 'zod';
import {
  DEFAULT_HIGH_VALUE_ORDER_THRESHOLD_INR,
  DEFAULT_ORDER_CONFIRMATION_TTL_SECONDS,
  DEFAULT_ORDER_SIMULATOR_STEP_MS,
} from './constants.js';
import { seedFormatSchema } from './schemas.js';

export const nodeEnvSchema = z.enum(['development', 'test', 'production']).default('development');

export const databaseEnvSchema = z.object({
  NODE_ENV: nodeEnvSchema,
  DATABASE_URL: z.string().url('DATABASE_URL must be a valid PostgreSQL connection URL'),
  DIRECT_URL: z.string().url('DIRECT_URL must be a valid PostgreSQL connection URL').optional(),
  SEED_FORMAT: seedFormatSchema.default('json'),
  DATASET_DIR: z.string().min(1).default('./dataset'),
});

export const commerceApiEnvSchema = z.object({
  NODE_ENV: nodeEnvSchema,
  DATABASE_URL: z.string().url('DATABASE_URL must be a valid PostgreSQL connection URL'),
  DIRECT_URL: z.string().url('DIRECT_URL must be a valid PostgreSQL connection URL').optional(),
  COMMERCE_API_PORT: z.coerce.number().int().min(1).max(65535).default(4000),
  PORT: z.coerce.number().int().min(1).max(65535).optional(),
  CORS_ALLOWED_ORIGINS: z.string().optional(),
  ENABLE_EVAL_ENDPOINT: z
    .enum(['true', 'false'])
    .optional()
    .transform((v) => (v === undefined ? undefined : v === 'true')),
  RATE_LIMIT_WINDOW_MS: z.coerce.number().int().positive().default(60_000),
  RATE_LIMIT_MAX_REQUESTS: z.coerce.number().int().positive().default(120),
  JWT_SECRET: z.string().min(16, 'JWT_SECRET must be at least 16 characters long'),
  JWT_EXPIRES_IN: z.string().min(1).default('24h'),
  ORDER_CONFIRMATION_TTL_SECONDS: z.coerce
    .number()
    .int()
    .positive()
    .default(DEFAULT_ORDER_CONFIRMATION_TTL_SECONDS),
  HIGH_VALUE_ORDER_THRESHOLD_INR: z.coerce
    .number()
    .int()
    .positive()
    .default(DEFAULT_HIGH_VALUE_ORDER_THRESHOLD_INR),
  // Order status simulator step duration in ms. Defaults to 15000 (15s/stage, ~60s total).
  // 0 = disabled (orders stay PLACED until advanced manually).
  // > 0 = DB-backed elapsed-time progression (1 step per interval: PLACED -> ACCEPTED -> PREPARING -> OUT_FOR_DELIVERY -> DELIVERED).
  ORDER_SIMULATOR_STEP_MS: z.coerce.number().int().min(0).default(DEFAULT_ORDER_SIMULATOR_STEP_MS),
  // Server-side Genie Agent configuration (Phase 4). Never expose GEMINI_API_KEY to clients.
  GEMINI_API_KEY: z.string().min(1).optional(),
  GEMINI_MODEL: z.string().min(1).default('gemini-3.5-flash-lite'),
  MCP_SERVER_URL: z.string().url().default('http://127.0.0.1:4001/mcp'),
  AGENT_MAX_ITERATIONS: z.coerce.number().int().min(1).max(20).default(12),
});

export const mcpServerEnvSchema = z.object({
  NODE_ENV: nodeEnvSchema,
  DATABASE_URL: z.string().url('DATABASE_URL must be a valid PostgreSQL connection URL'),
  DIRECT_URL: z.string().url('DIRECT_URL must be a valid PostgreSQL connection URL').optional(),
  MCP_PORT: z.coerce.number().int().min(1).max(65535).default(4001),
  PORT: z.coerce.number().int().min(1).max(65535).optional(),
  MCP_HOST: z.string().min(1).default('0.0.0.0'),
  MCP_ALLOWED_ORIGINS: z.string().optional(),
  RATE_LIMIT_WINDOW_MS: z.coerce.number().int().positive().default(60_000),
  RATE_LIMIT_MAX_REQUESTS: z.coerce.number().int().positive().default(180),
  JWT_SECRET: z.string().min(16, 'JWT_SECRET must be at least 16 characters long'),
  JWT_EXPIRES_IN: z.string().min(1).default('24h'),
  ORDER_CONFIRMATION_TTL_SECONDS: z.coerce
    .number()
    .int()
    .positive()
    .default(DEFAULT_ORDER_CONFIRMATION_TTL_SECONDS),
  HIGH_VALUE_ORDER_THRESHOLD_INR: z.coerce
    .number()
    .int()
    .positive()
    .default(DEFAULT_HIGH_VALUE_ORDER_THRESHOLD_INR),
  ORDER_SIMULATOR_STEP_MS: z.coerce.number().int().min(0).default(DEFAULT_ORDER_SIMULATOR_STEP_MS),
});

export type DatabaseEnv = z.infer<typeof databaseEnvSchema>;
export type CommerceApiEnv = z.infer<typeof commerceApiEnvSchema>;
export type McpServerEnv = z.infer<typeof mcpServerEnvSchema>;

export function parseEnv<TSchema extends z.ZodTypeAny>(
  schema: TSchema,
  source: Record<string, string | undefined> = process.env,
): z.infer<TSchema> {
  const result = schema.safeParse(source);
  if (!result.success) {
    const details = result.error.issues
      .map((issue) => `${issue.path.join('.') || '<root>'}: ${issue.message}`)
      .join('; ');
    throw new Error(`Invalid environment configuration: ${details}`);
  }
  return result.data;
}
