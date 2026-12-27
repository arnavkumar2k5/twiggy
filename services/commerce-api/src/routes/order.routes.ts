import { Router, type RequestHandler } from 'express';
import {
  cuidIdParamsSchema,
  orderAdvanceBodySchema,
  orderCancelBodySchema,
  orderListQuerySchema,
  orderPlaceBodySchema,
  orderPreviewBodySchema,
} from '@twiggy/shared';
import { ApiError, asyncHandler } from '../errors.js';
import { validateBody, validateParams, validateQuery } from '../middleware/validate.js';
import {
  cancelOrder,
  formatOrderResponse,
  getOrderById,
  listOrders,
  placeOrder,
  previewOrder,
  type OrderServiceDeps,
} from '../services/order.service.js';
import { advanceOrderStatus } from '../services/order-simulator.service.js';

export function createOrderRouter(deps: OrderServiceDeps, requireAuth: RequestHandler): Router {
  const router = Router();

  router.use('/api/orders', requireAuth);

  router.post(
    '/api/orders/preview',
    validateBody(orderPreviewBodySchema),
    asyncHandler(async (req, res) => {
      if (!req.auth) throw new ApiError(401, 'UNAUTHORIZED', 'Authentication required.');
      const preview = await previewOrder(deps, req.auth.userId, req.body);
      res.status(200).json(preview);
    }),
  );

  router.post(
    '/api/orders/place',
    validateBody(orderPlaceBodySchema),
    asyncHandler(async (req, res) => {
      if (!req.auth) throw new ApiError(401, 'UNAUTHORIZED', 'Authentication required.');
      const order = await placeOrder(deps, req.auth.userId, req.body);
      res.status(201).json(order);
    }),
  );

  router.get(
    '/api/orders',
    validateQuery(orderListQuerySchema),
    asyncHandler(async (req, res) => {
      if (!req.auth) throw new ApiError(401, 'UNAUTHORIZED', 'Authentication required.');
      const result = await listOrders(
        deps.prisma,
        req.auth.userId,
        req.query as unknown as { page: number; limit: number },
        deps.simulatorStepMs,
      );
      res.status(200).json(result);
    }),
  );

  router.get(
    '/api/orders/:id',
    validateParams(cuidIdParamsSchema),
    asyncHandler(async (req, res) => {
      if (!req.auth) throw new ApiError(401, 'UNAUTHORIZED', 'Authentication required.');
      const order = await getOrderById(
        deps.prisma,
        req.auth.userId,
        req.params.id as string,
        deps.simulatorStepMs,
      );
      res.status(200).json(order);
    }),
  );

  router.post(
    '/api/orders/:id/cancel',
    validateParams(cuidIdParamsSchema),
    validateBody(orderCancelBodySchema),
    asyncHandler(async (req, res) => {
      if (!req.auth) throw new ApiError(401, 'UNAUTHORIZED', 'Authentication required.');
      const order = await cancelOrder(
        deps.prisma,
        req.auth.userId,
        req.params.id as string,
        req.body.reason,
        deps.simulatorStepMs,
      );
      res.status(200).json(order);
    }),
  );

  router.post(
    '/api/orders/:id/advance',
    validateParams(cuidIdParamsSchema),
    validateBody(orderAdvanceBodySchema),
    asyncHandler(async (req, res) => {
      if (!req.auth) throw new ApiError(401, 'UNAUTHORIZED', 'Authentication required.');
      const order = await advanceOrderStatus(deps.prisma, {
        orderId: req.params.id as string,
        userId: req.auth.userId,
        targetStatus: req.body.targetStatus,
      });
      res.status(200).json(formatOrderResponse(order, deps.simulatorStepMs));
    }),
  );

  return router;
}
