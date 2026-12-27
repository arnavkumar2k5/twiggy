import { Router, type RequestHandler } from 'express';
import {
  evalTokenBodySchema,
  loginBodySchema,
  signupBodySchema,
  updateProfileBodySchema,
} from '@twiggy/shared';
import { ApiError, asyncHandler } from '../errors.js';
import { validateBody } from '../middleware/validate.js';
import {
  createEvalTokenUser,
  getAuthenticatedUser,
  loginUser,
  signupUser,
  updateAuthenticatedUserProfile,
  type AuthServiceDeps,
} from '../services/auth.service.js';

export function createAuthRouter(
  deps: AuthServiceDeps,
  requireAuth: RequestHandler,
  options?: { enableEvalEndpoint?: boolean },
): Router {
  const router = Router();
  const evalEnabled = options?.enableEvalEndpoint ?? true;

  router.post(
    '/api/auth/signup',
    validateBody(signupBodySchema),
    asyncHandler(async (req, res) => {
      const result = await signupUser(deps, req.body);
      res.status(201).json(result);
    }),
  );

  router.post(
    '/api/auth/login',
    validateBody(loginBodySchema),
    asyncHandler(async (req, res) => {
      const result = await loginUser(deps, req.body);
      res.status(200).json(result);
    }),
  );

  router.get(
    '/api/auth/me',
    requireAuth,
    asyncHandler(async (req, res) => {
      if (!req.auth) {
        throw new ApiError(401, 'UNAUTHORIZED', 'Authentication required.');
      }
      const result = await getAuthenticatedUser(deps.prisma, req.auth.userId);
      res.status(200).json(result);
    }),
  );

  router.patch(
    '/api/auth/me',
    requireAuth,
    validateBody(updateProfileBodySchema),
    asyncHandler(async (req, res) => {
      if (!req.auth) {
        throw new ApiError(401, 'UNAUTHORIZED', 'Authentication required.');
      }
      const result = await updateAuthenticatedUserProfile(deps.prisma, req.auth.userId, req.body);
      res.status(200).json(result);
    }),
  );

  router.post(
    '/api/eval/token',
    validateBody(evalTokenBodySchema),
    asyncHandler(async (req, res) => {
      if (!evalEnabled) {
        throw new ApiError(
          403,
          'EVAL_ENDPOINT_DISABLED',
          'Evaluation token endpoint is disabled in this environment.',
        );
      }
      const result = await createEvalTokenUser(deps, req.body);
      res.status(201).json(result);
    }),
  );

  return router;
}
