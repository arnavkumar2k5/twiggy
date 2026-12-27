import { existsSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import dotenv from 'dotenv';
import { prisma } from '@twiggy/database';
import { commerceApiEnvSchema, parseEnv } from '@twiggy/shared';
import { createApp } from './app.js';
import { parseCsvOrigins } from './middleware/security.js';
import {
  startOrderSimulatorSweeper,
  syncAllActiveSimulatedOrders,
} from './services/order-simulator.service.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);
const rootEnvPath = resolve(__dirname, '../../../.env');

if (existsSync(rootEnvPath)) {
  dotenv.config({ path: rootEnvPath });
}

const env = parseEnv(commerceApiEnvSchema);
const listenPort = env.PORT ?? env.COMMERCE_API_PORT;
const app = createApp({
  prisma,
  jwtSecret: env.JWT_SECRET,
  jwtExpiresIn: env.JWT_EXPIRES_IN,
  confirmationTtlSeconds: env.ORDER_CONFIRMATION_TTL_SECONDS,
  highValueThresholdInr: env.HIGH_VALUE_ORDER_THRESHOLD_INR,
  simulatorStepMs: env.ORDER_SIMULATOR_STEP_MS,
  corsAllowedOrigins: parseCsvOrigins(env.CORS_ALLOWED_ORIGINS),
  enableEvalEndpoint: env.ENABLE_EVAL_ENDPOINT,
  rateLimitWindowMs: env.RATE_LIMIT_WINDOW_MS,
  rateLimitMaxRequests: env.RATE_LIMIT_MAX_REQUESTS,
  agent: {
    geminiApiKey: env.GEMINI_API_KEY,
    geminiModel: env.GEMINI_MODEL,
    mcpServerUrl: env.MCP_SERVER_URL,
    maxIterations: env.AGENT_MAX_ITERATIONS,
  },
});

const simulatorSweeper = startOrderSimulatorSweeper({
  prisma,
  stepIntervalMs: env.ORDER_SIMULATOR_STEP_MS,
  onError: (error) => {
    console.error('order-simulator background sweep failed:', error);
  },
});

const server = app.listen(listenPort, '0.0.0.0', () => {
  console.info(
    `commerce-api listening on http://0.0.0.0:${listenPort} (orderSimulator=${
      env.ORDER_SIMULATOR_STEP_MS > 0 ? `enabled:${env.ORDER_SIMULATOR_STEP_MS}ms` : 'disabled'
    })`,
  );
  if (env.ORDER_SIMULATOR_STEP_MS > 0) {
    void syncAllActiveSimulatedOrders(prisma, env.ORDER_SIMULATOR_STEP_MS)
      .then(({ checked, advanced }) => {
        if (advanced > 0) {
          console.info(
            `order-simulator startup catch-up advanced ${advanced}/${checked} active order(s)`,
          );
        }
      })
      .catch((error) => {
        console.error('order-simulator startup catch-up failed:', error);
      });
  }
});

const shutdown = () => {
  simulatorSweeper.stop();
  server.close(() => {
    void prisma.$disconnect().finally(() => process.exit(0));
  });
};

process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
