import { Router } from 'express';
import type { PrismaClient } from '@twiggy/database';
import {
  restaurantIdParamsSchema,
  restaurantListQuerySchema,
  restaurantMenuQuerySchema,
} from '@twiggy/shared';
import { asyncHandler } from '../errors.js';
import { validateParams, validateQuery } from '../middleware/validate.js';
import {
  getRestaurantById,
  getRestaurantMenu,
  listRestaurants,
  type ListRestaurantsQuery,
  type RestaurantMenuQuery,
} from '../services/restaurant.service.js';

export function createRestaurantRouter(prisma: PrismaClient): Router {
  const router = Router();

  router.get(
    '/api/restaurants',
    validateQuery(restaurantListQuerySchema),
    asyncHandler(async (req, res) => {
      const result = await listRestaurants(prisma, req.query as unknown as ListRestaurantsQuery);
      res.status(200).json(result);
    }),
  );

  router.get(
    '/api/restaurants/:id',
    validateParams(restaurantIdParamsSchema),
    asyncHandler(async (req, res) => {
      const result = await getRestaurantById(prisma, req.params.id as string);
      res.status(200).json(result);
    }),
  );

  router.get(
    '/api/restaurants/:id/menu',
    validateParams(restaurantIdParamsSchema),
    validateQuery(restaurantMenuQuerySchema),
    asyncHandler(async (req, res) => {
      const result = await getRestaurantMenu(
        prisma,
        req.params.id as string,
        req.query as unknown as RestaurantMenuQuery,
      );
      res.status(200).json(result);
    }),
  );

  return router;
}
