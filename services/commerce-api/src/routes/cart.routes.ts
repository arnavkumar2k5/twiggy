import { Router, type RequestHandler } from 'express';
import type { PrismaClient } from '@twiggy/database';
import {
  addCartItemBodySchema,
  cuidIdParamsSchema,
  updateCartItemBodySchema,
} from '@twiggy/shared';
import { ApiError, asyncHandler } from '../errors.js';
import { validateBody, validateParams } from '../middleware/validate.js';
import {
  addCartItem,
  clearCart,
  getCart,
  removeCartItem,
  updateCartItemQuantity,
} from '../services/cart.service.js';

export function createCartRouter(prisma: PrismaClient, requireAuth: RequestHandler): Router {
  const router = Router();

  router.use('/api/cart', requireAuth);

  router.get(
    '/api/cart',
    asyncHandler(async (req, res) => {
      if (!req.auth) throw new ApiError(401, 'UNAUTHORIZED', 'Authentication required.');
      const cart = await getCart(prisma, req.auth.userId);
      res.status(200).json(cart);
    }),
  );

  router.post(
    '/api/cart/items',
    validateBody(addCartItemBodySchema),
    asyncHandler(async (req, res) => {
      if (!req.auth) throw new ApiError(401, 'UNAUTHORIZED', 'Authentication required.');
      const cart = await addCartItem(prisma, req.auth.userId, req.body);
      res.status(201).json(cart);
    }),
  );

  router.patch(
    '/api/cart/items/:id',
    validateParams(cuidIdParamsSchema),
    validateBody(updateCartItemBodySchema),
    asyncHandler(async (req, res) => {
      if (!req.auth) throw new ApiError(401, 'UNAUTHORIZED', 'Authentication required.');
      const cart = await updateCartItemQuantity(
        prisma,
        req.auth.userId,
        req.params.id as string,
        req.body.quantity,
      );
      res.status(200).json(cart);
    }),
  );

  router.delete(
    '/api/cart/items/:id',
    validateParams(cuidIdParamsSchema),
    asyncHandler(async (req, res) => {
      if (!req.auth) throw new ApiError(401, 'UNAUTHORIZED', 'Authentication required.');
      const cart = await removeCartItem(prisma, req.auth.userId, req.params.id as string);
      res.status(200).json(cart);
    }),
  );

  router.delete(
    '/api/cart',
    asyncHandler(async (req, res) => {
      if (!req.auth) throw new ApiError(401, 'UNAUTHORIZED', 'Authentication required.');
      const cart = await clearCart(prisma, req.auth.userId);
      res.status(200).json(cart);
    }),
  );

  return router;
}
