import { existsSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import dotenv from 'dotenv';
import { prisma } from '@twiggy/database';
import { mcpServerEnvSchema, parseEnv } from '@twiggy/shared';
import { parseAllowedOrigins } from './config.js';
import { createMcpHttpApp } from './http.js';

export { createMcpHttpApp } from './http.js';
export { createMcpServer, MCP_SERVER_NAME, MCP_SERVER_VERSION } from './server.js';
export { registerTwiggyTools } from './tools.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);

function startServer(): void {
  const rootEnvPath = resolve(__dirname, '../../../.env');
  if (existsSync(rootEnvPath)) {
    dotenv.config({ path: rootEnvPath });
  }

  const env = parseEnv(mcpServerEnvSchema);
  const listenPort = env.PORT ?? env.MCP_PORT;
  const app = createMcpHttpApp({
    prisma,
    jwtSecret: env.JWT_SECRET,
    jwtExpiresIn: env.JWT_EXPIRES_IN,
    confirmationTtlSeconds: env.ORDER_CONFIRMATION_TTL_SECONDS,
    highValueThresholdInr: env.HIGH_VALUE_ORDER_THRESHOLD_INR,
    simulatorStepMs: env.ORDER_SIMULATOR_STEP_MS,
    allowedOrigins: parseAllowedOrigins(env.MCP_ALLOWED_ORIGINS),
    rateLimitWindowMs: env.RATE_LIMIT_WINDOW_MS,
    rateLimitMaxRequests: env.RATE_LIMIT_MAX_REQUESTS,
  });

  const server = app.listen(listenPort, env.MCP_HOST, () => {
    console.info(`twiggy-genie-mcp listening on http://${env.MCP_HOST}:${listenPort}/mcp`);
  });

  const shutdown = () => {
    server.close(() => {
      void prisma.$disconnect().finally(() => process.exit(0));
    });
  };

  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
}

const isDirectExecution =
  process.argv[1] !== undefined && resolve(process.argv[1]) === resolve(__filename);

if (isDirectExecution) {
  startServer();
}
