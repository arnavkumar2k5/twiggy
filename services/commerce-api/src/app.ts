import express, { type Express } from 'express';
import { createGeminiTranscriber, type SpeechTranscriber } from '@twiggy/agent';
import { prisma as defaultPrisma } from '@twiggy/database';
import { DEFAULT_CONFIG_VALUES, type CommerceApiConfig } from './config.js';
import { ApiError, errorHandler } from './errors.js';
import { createRequireAuth } from './middleware/auth.js';
import { createExplicitCors, createRateLimiter, securityHeaders } from './middleware/security.js';
import { createAgentRouter, type AgentRouterConfig } from './routes/agent.routes.js';
import { createAuthRouter } from './routes/auth.routes.js';
import { createCartRouter } from './routes/cart.routes.js';
import { createOrderRouter } from './routes/order.routes.js';
import { createRestaurantRouter } from './routes/restaurant.routes.js';
import { createTranscribeRouter } from './routes/transcribe.routes.js';

export interface CreateAppOptions extends Partial<CommerceApiConfig> {
  jwtSecret: string;
  agent?: Omit<AgentRouterConfig, 'prisma' | 'highValueThresholdInr'>;
  corsAllowedOrigins?: string[];
  enableEvalEndpoint?: boolean;
  rateLimitWindowMs?: number;
  rateLimitMaxRequests?: number;
  transcriberFactory?: () => SpeechTranscriber;
}

export function createApp(overrides: CreateAppOptions): Express {
  const config: CommerceApiConfig = {
    prisma: overrides.prisma ?? defaultPrisma,
    jwtSecret: overrides.jwtSecret,
    jwtExpiresIn: overrides.jwtExpiresIn ?? DEFAULT_CONFIG_VALUES.jwtExpiresIn,
    confirmationTtlSeconds:
      overrides.confirmationTtlSeconds ?? DEFAULT_CONFIG_VALUES.confirmationTtlSeconds,
    highValueThresholdInr:
      overrides.highValueThresholdInr ?? DEFAULT_CONFIG_VALUES.highValueThresholdInr,
    simulatorStepMs: overrides.simulatorStepMs ?? DEFAULT_CONFIG_VALUES.simulatorStepMs,
  };

  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', 1);
  app.use(securityHeaders);
  const corsMiddleware = createExplicitCors(overrides.corsAllowedOrigins ?? []);
  if (corsMiddleware) {
    app.use(corsMiddleware);
  }
  app.use(express.json({ limit: '1mb' }));

  const enableEval =
    overrides.enableEvalEndpoint !== undefined
      ? overrides.enableEvalEndpoint
      : process.env.NODE_ENV !== 'production';

  if (overrides.rateLimitMaxRequests && overrides.rateLimitWindowMs) {
    app.use(
      '/api/',
      createRateLimiter({
        windowMs: overrides.rateLimitWindowMs,
        maxRequests: overrides.rateLimitMaxRequests,
        keyPrefix: 'api',
      }),
    );
  }

  app.get('/health', (_req, res) => {
    res.json({
      service: 'commerce-api',
      status: 'ok',
      phase: 6,
    });
  });

  const requireAuth = createRequireAuth(config.jwtSecret);

  app.use(
    createAuthRouter(
      {
        prisma: config.prisma,
        jwtSecret: config.jwtSecret,
        jwtExpiresIn: config.jwtExpiresIn,
      },
      requireAuth,
      { enableEvalEndpoint: enableEval },
    ),
  );
  app.use(createRestaurantRouter(config.prisma));
  app.use(createCartRouter(config.prisma, requireAuth));
  app.use(
    createOrderRouter(
      {
        prisma: config.prisma,
        confirmationTtlSeconds: config.confirmationTtlSeconds,
        highValueThresholdInr: config.highValueThresholdInr,
        simulatorStepMs: config.simulatorStepMs,
      },
      requireAuth,
    ),
  );
  if (overrides.agent) {
    app.use(
      createAgentRouter(
        {
          prisma: config.prisma,
          highValueThresholdInr: config.highValueThresholdInr,
          ...overrides.agent,
        },
        requireAuth,
      ),
    );
    const { geminiApiKey, geminiModel } = overrides.agent;
    app.use(
      createTranscribeRouter(
        overrides.transcriberFactory ??
          (() =>
            createGeminiTranscriber(
              geminiApiKey ?? '',
              process.env.GEMINI_TRANSCRIBE_MODEL || geminiModel,
            )),
        requireAuth,
      ),
    );
  }

  app.use((_req, _res, next) => {
    next(new ApiError(404, 'ROUTE_NOT_FOUND', 'The requested endpoint does not exist.'));
  });

  app.use(errorHandler);

  return app;
}
