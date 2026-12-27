import type { IncomingMessage } from 'node:http';
import cors from 'cors';
import express, { type ErrorRequestHandler, type Express } from 'express';
import type { AuthInfo } from '@modelcontextprotocol/sdk/server/auth/types.js';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import { ApiError, createRequireAuth } from '@twiggy/commerce-api';
import { prisma as defaultPrisma } from '@twiggy/database';
import { DEFAULT_MCP_CONFIG_VALUES, type McpServerConfig } from './config.js';
import { MCP_SERVER_NAME, MCP_SERVER_VERSION, createMcpServer } from './server.js';

export function createMcpHttpApp(
  overrides: Partial<McpServerConfig> & { jwtSecret: string },
): Express {
  const config: McpServerConfig = {
    prisma: overrides.prisma ?? defaultPrisma,
    jwtSecret: overrides.jwtSecret,
    jwtExpiresIn: overrides.jwtExpiresIn ?? DEFAULT_MCP_CONFIG_VALUES.jwtExpiresIn,
    confirmationTtlSeconds:
      overrides.confirmationTtlSeconds ?? DEFAULT_MCP_CONFIG_VALUES.confirmationTtlSeconds,
    highValueThresholdInr:
      overrides.highValueThresholdInr ?? DEFAULT_MCP_CONFIG_VALUES.highValueThresholdInr,
    simulatorStepMs: overrides.simulatorStepMs ?? DEFAULT_MCP_CONFIG_VALUES.simulatorStepMs,
    allowedOrigins: overrides.allowedOrigins ?? [...DEFAULT_MCP_CONFIG_VALUES.allowedOrigins],
  };

  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', 1);
  app.use((_req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('X-Frame-Options', 'DENY');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    next();
  });
  app.use(express.json({ limit: '1mb' }));

  if (overrides.rateLimitWindowMs && overrides.rateLimitMaxRequests) {
    const windowMs = overrides.rateLimitWindowMs;
    const maxReq = overrides.rateLimitMaxRequests;
    const buckets = new Map<string, { count: number; resetAt: number }>();
    const timer = setInterval(() => {
      const now = Date.now();
      for (const [k, b] of buckets) {
        if (b.resetAt <= now) buckets.delete(k);
      }
    }, windowMs);
    timer.unref();
    app.use('/mcp', (req, res, next) => {
      const now = Date.now();
      const key = req.ip || req.socket.remoteAddress || 'unknown';
      let bucket = buckets.get(key);
      if (!bucket || bucket.resetAt <= now) {
        bucket = { count: 0, resetAt: now + windowMs };
        buckets.set(key, bucket);
      }
      bucket.count += 1;
      if (bucket.count > maxReq) {
        res.setHeader('Retry-After', String(Math.max(1, Math.ceil((bucket.resetAt - now) / 1000))));
        res.status(429).json({
          error: {
            code: 'RATE_LIMIT_EXCEEDED',
            message: 'Too many MCP requests. Please retry shortly.',
          },
        });
        return;
      }
      next();
    });
  }

  // Enable CORS strictly for explicitly configured origins (no wildcard `*`).
  if (config.allowedOrigins.length > 0) {
    const allowedSet = new Set(config.allowedOrigins);
    app.use(
      cors({
        origin: (origin, callback) => {
          if (!origin || allowedSet.has(origin)) {
            callback(null, true);
            return;
          }
          callback(null, false);
        },
        methods: ['GET', 'POST', 'DELETE', 'OPTIONS'],
        allowedHeaders: ['Content-Type', 'Authorization', 'Mcp-Session-Id', 'MCP-Protocol-Version'],
        exposedHeaders: ['Mcp-Session-Id'],
      }),
    );
  }

  app.get('/health', (_req, res) => {
    res.json({
      service: MCP_SERVER_NAME,
      version: MCP_SERVER_VERSION,
      status: 'ok',
      phase: 3,
      transport: 'streamable-http',
      mode: 'stateless',
    });
  });

  const requireAuth = createRequireAuth(config.jwtSecret);

  // Stateless Streamable HTTP transport: every POST /mcp verifies the Bearer JWT
  // and runs in an isolated McpServer instance scoped solely to req.auth.
  app.post('/mcp', requireAuth, async (req, res) => {
    if (!req.auth) {
      res.status(401).json({
        error: {
          code: 'UNAUTHORIZED',
          message: 'Authentication required.',
        },
      });
      return;
    }

    const server = createMcpServer(config, req.auth);
    const transport = new StreamableHTTPServerTransport({
      sessionIdGenerator: undefined,
      enableJsonResponse: true,
    });

    res.on('close', () => {
      void transport.close();
      void server.close();
    });

    try {
      await server.connect(transport);
      const bearerToken = req.headers.authorization?.slice('Bearer '.length).trim() ?? '';
      const mcpReq = req as unknown as IncomingMessage & { auth?: AuthInfo };
      mcpReq.auth = {
        token: bearerToken,
        clientId: req.auth.userId,
        scopes: ['twiggy:commerce'],
      };
      await transport.handleRequest(mcpReq, res, req.body);
    } catch (error) {
      console.error('Unhandled MCP HTTP transport error:', error);
      if (!res.headersSent) {
        res.status(500).json({
          jsonrpc: '2.0',
          error: {
            code: -32603,
            message: 'Internal server error',
          },
          id: null,
        });
      }
    }
  });

  // In stateless mode, standalone SSE streams and session deletions are not supported,
  // but authentication is still enforced before responding.
  const methodNotAllowedStateless = (_req: express.Request, res: express.Response) => {
    res.status(405).json({
      jsonrpc: '2.0',
      error: {
        code: -32000,
        message: 'Method not allowed in stateless Streamable HTTP mode.',
      },
      id: null,
    });
  };

  app.get('/mcp', requireAuth, methodNotAllowedStateless);
  app.delete('/mcp', requireAuth, methodNotAllowedStateless);

  const errorHandler: ErrorRequestHandler = (err, _req, res, _next) => {
    if (err instanceof ApiError) {
      res.status(err.statusCode).json({
        error: {
          code: err.code,
          message: err.message,
        },
      });
      return;
    }
    if (err instanceof SyntaxError && 'status' in err && err.status === 400) {
      res.status(400).json({
        error: {
          code: 'INVALID_JSON',
          message: 'Request body must be valid JSON.',
        },
      });
      return;
    }
    console.error('Unhandled MCP server error:', err);
    res.status(500).json({
      error: {
        code: 'INTERNAL_SERVER_ERROR',
        message: 'An unexpected server error occurred.',
      },
    });
  };

  app.use(errorHandler);

  return app;
}
