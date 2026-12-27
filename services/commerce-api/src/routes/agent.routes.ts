import { Router, type RequestHandler } from 'express';
import {
  AgentError,
  connectToTwiggyMcp,
  createGeminiGenerator,
  createPrismaConversationStore,
  runGenieAgent,
  type GeminiGenerator,
  type McpClientAdapter,
} from '@twiggy/agent';
import type { PrismaClient } from '@twiggy/database';
import {
  agentChatBodySchema,
  agentConversationListQuerySchema,
  cuidIdParamsSchema,
} from '@twiggy/shared';
import { ApiError, asyncHandler } from '../errors.js';
import { validateBody, validateParams, validateQuery } from '../middleware/validate.js';

export interface AgentRouterConfig {
  prisma: PrismaClient;
  geminiApiKey?: string;
  geminiModel: string;
  mcpServerUrl: string;
  maxIterations: number;
  highValueThresholdInr: number;
  geminiFactory?: () => GeminiGenerator;
  mcpClientFactory?: (bearerToken: string) => Promise<McpClientAdapter>;
}

function mapAgentError(error: unknown): unknown {
  if (error instanceof AgentError) {
    return new ApiError(error.statusCode, error.code, error.message);
  }
  return error;
}

export function createAgentRouter(config: AgentRouterConfig, requireAuth: RequestHandler): Router {
  const router = Router();
  const store = createPrismaConversationStore(config.prisma);

  router.use('/api/agent', requireAuth);

  router.post(
    '/api/agent/chat',
    validateBody(agentChatBodySchema),
    asyncHandler(async (req, res) => {
      if (!req.auth) throw new ApiError(401, 'UNAUTHORIZED', 'Authentication required.');

      const header = req.headers.authorization;
      const bearerToken = header?.startsWith('Bearer ')
        ? header.slice('Bearer '.length).trim()
        : '';
      if (!bearerToken) {
        throw new ApiError(401, 'UNAUTHORIZED', 'Missing Authorization Bearer token.');
      }

      const user = await config.prisma.user.findUnique({
        where: { id: req.auth.userId },
        include: { profile: true },
      });
      if (!user?.profile) {
        throw new ApiError(404, 'PROFILE_NOT_FOUND', 'User dietary profile not found.');
      }

      try {
        const gemini = config.geminiFactory
          ? config.geminiFactory()
          : createGeminiGenerator(config.geminiApiKey ?? '');

        const mcpClient = config.mcpClientFactory
          ? await config.mcpClientFactory(bearerToken)
          : await connectToTwiggyMcp({
              mcpServerUrl: config.mcpServerUrl,
              bearerToken,
            });

        const result = await runGenieAgent({
          message: req.body.message,
          conversationId: req.body.conversationId,
          preferredLanguage: req.body.preferredLanguage,
          userProfile: {
            userId: user.id,
            email: user.email,
            name: user.name,
            diet: user.profile.diet,
            allergens: user.profile.allergens,
            city: user.profile.city,
            budgetInr: user.profile.budgetInr,
            deliveryAddress: user.profile.defaultAddress,
            deliveryLat: user.profile.defaultLat,
            deliveryLng: user.profile.defaultLng,
            maxSpiceLevel: user.profile.maxSpiceLevel,
          },
          bearerToken,
          model: config.geminiModel,
          maxIterations: config.maxIterations,
          highValueThresholdInr: config.highValueThresholdInr,
          gemini,
          mcpClient,
          conversationStore: store,
          secretsToMask: config.geminiApiKey ? [config.geminiApiKey] : [],
        });

        res.status(200).json(result);
      } catch (error) {
        throw mapAgentError(error);
      }
    }),
  );

  router.post(
    '/api/agent/chat/stream',
    validateBody(agentChatBodySchema),
    asyncHandler(async (req, res) => {
      if (!req.auth) throw new ApiError(401, 'UNAUTHORIZED', 'Authentication required.');

      const header = req.headers.authorization;
      const bearerToken = header?.startsWith('Bearer ')
        ? header.slice('Bearer '.length).trim()
        : '';
      if (!bearerToken) {
        throw new ApiError(401, 'UNAUTHORIZED', 'Missing Authorization Bearer token.');
      }

      const user = await config.prisma.user.findUnique({
        where: { id: req.auth.userId },
        include: { profile: true },
      });
      if (!user?.profile) {
        throw new ApiError(404, 'PROFILE_NOT_FOUND', 'User dietary profile not found.');
      }

      // Establish true Server-Sent Events (SSE) stream.
      res.status(200);
      res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
      res.setHeader('Cache-Control', 'no-cache, no-transform');
      res.setHeader('Connection', 'keep-alive');
      res.setHeader('X-Accel-Buffering', 'no');
      res.flushHeaders();

      const abortController = new AbortController();
      let clientClosed = false;
      res.on('close', () => {
        clientClosed = true;
        abortController.abort();
      });

      const writeEvent = (eventName: string, data: unknown): void => {
        if (clientClosed || res.writableEnded) return;
        res.write(`event: ${eventName}\ndata: ${JSON.stringify(data)}\n\n`);
      };

      try {
        const gemini = config.geminiFactory
          ? config.geminiFactory()
          : createGeminiGenerator(config.geminiApiKey ?? '');

        const mcpClient = config.mcpClientFactory
          ? await config.mcpClientFactory(bearerToken)
          : await connectToTwiggyMcp({
              mcpServerUrl: config.mcpServerUrl,
              bearerToken,
            });

        await runGenieAgent({
          message: req.body.message,
          conversationId: req.body.conversationId,
          preferredLanguage: req.body.preferredLanguage,
          userProfile: {
            userId: user.id,
            email: user.email,
            name: user.name,
            diet: user.profile.diet,
            allergens: user.profile.allergens,
            city: user.profile.city,
            budgetInr: user.profile.budgetInr,
            deliveryAddress: user.profile.defaultAddress,
            deliveryLat: user.profile.defaultLat,
            deliveryLng: user.profile.defaultLng,
            maxSpiceLevel: user.profile.maxSpiceLevel,
          },
          bearerToken,
          model: config.geminiModel,
          maxIterations: config.maxIterations,
          highValueThresholdInr: config.highValueThresholdInr,
          gemini,
          mcpClient,
          conversationStore: store,
          secretsToMask: config.geminiApiKey ? [config.geminiApiKey] : [],
          signal: abortController.signal,
          onEvent: (evt) => {
            writeEvent(evt.type, evt);
          },
        });
      } catch (error) {
        if (!clientClosed && !res.writableEnded) {
          const code = error instanceof AgentError ? error.code : 'INTERNAL_SERVER_ERROR';
          const message =
            error instanceof AgentError
              ? error.message
              : 'An unexpected error occurred while streaming your response.';
          writeEvent('error', { type: 'error', code, message });
        }
      } finally {
        if (!res.writableEnded) {
          res.end();
        }
      }
    }),
  );

  router.get(
    '/api/agent/conversations',
    validateQuery(agentConversationListQuerySchema),
    asyncHandler(async (req, res) => {
      if (!req.auth) throw new ApiError(401, 'UNAUTHORIZED', 'Authentication required.');
      const q = req.query as unknown as { page: number; limit: number };
      const result = await store.list(req.auth.userId, q.page, q.limit);
      res.status(200).json(result);
    }),
  );

  router.get(
    '/api/agent/conversations/:id',
    validateParams(cuidIdParamsSchema),
    asyncHandler(async (req, res) => {
      if (!req.auth) throw new ApiError(401, 'UNAUTHORIZED', 'Authentication required.');
      try {
        const result = await store.getById(req.auth.userId, req.params.id as string);
        res.status(200).json(result);
      } catch (error) {
        throw mapAgentError(error);
      }
    }),
  );

  router.delete(
    '/api/agent/conversations/:id',
    validateParams(cuidIdParamsSchema),
    asyncHandler(async (req, res) => {
      if (!req.auth) throw new ApiError(401, 'UNAUTHORIZED', 'Authentication required.');
      try {
        const result = await store.delete(req.auth.userId, req.params.id as string);
        res.status(200).json(result);
      } catch (error) {
        throw mapAgentError(error);
      }
    }),
  );

  return router;
}
