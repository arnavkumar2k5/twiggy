import type { PrismaClient } from '@twiggy/database';
import {
  DEFAULT_HIGH_VALUE_ORDER_THRESHOLD_INR,
  DEFAULT_ORDER_CONFIRMATION_TTL_SECONDS,
  DEFAULT_ORDER_SIMULATOR_STEP_MS,
} from '@twiggy/shared';

export interface McpServerConfig {
  prisma: PrismaClient;
  jwtSecret: string;
  jwtExpiresIn: string;
  confirmationTtlSeconds: number;
  highValueThresholdInr: number;
  simulatorStepMs: number;
  allowedOrigins: string[];
  rateLimitWindowMs?: number;
  rateLimitMaxRequests?: number;
}

export const DEFAULT_MCP_CONFIG_VALUES = {
  jwtExpiresIn: '24h',
  confirmationTtlSeconds: DEFAULT_ORDER_CONFIRMATION_TTL_SECONDS,
  highValueThresholdInr: DEFAULT_HIGH_VALUE_ORDER_THRESHOLD_INR,
  simulatorStepMs: DEFAULT_ORDER_SIMULATOR_STEP_MS,
  allowedOrigins: [] as string[],
} as const;

export function parseAllowedOrigins(raw?: string): string[] {
  if (!raw) return [];
  return raw
    .split(',')
    .map((origin) => origin.trim())
    .filter((origin) => origin.length > 0);
}
