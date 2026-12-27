import type { PrismaClient } from '@twiggy/database';
import {
  DEFAULT_HIGH_VALUE_ORDER_THRESHOLD_INR,
  DEFAULT_ORDER_CONFIRMATION_TTL_SECONDS,
  DEFAULT_ORDER_SIMULATOR_STEP_MS,
} from '@twiggy/shared';

export interface CommerceApiConfig {
  prisma: PrismaClient;
  jwtSecret: string;
  jwtExpiresIn: string;
  confirmationTtlSeconds: number;
  highValueThresholdInr: number;
  simulatorStepMs: number;
}

export const DEFAULT_CONFIG_VALUES = {
  jwtExpiresIn: '24h',
  confirmationTtlSeconds: DEFAULT_ORDER_CONFIRMATION_TTL_SECONDS,
  highValueThresholdInr: DEFAULT_HIGH_VALUE_ORDER_THRESHOLD_INR,
  simulatorStepMs: DEFAULT_ORDER_SIMULATOR_STEP_MS,
} as const;
