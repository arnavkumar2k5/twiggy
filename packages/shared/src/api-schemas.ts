import { z } from 'zod';
import { MAX_CART_ITEM_QUANTITY } from './constants.js';
import {
  allergenSchema,
  dietaryPreferenceSchema,
  dishIdSchema,
  restaurantIdSchema,
  vegTypeSchema,
} from './schemas.js';

// -----------------------------------------------------------------------------
// Auth & Eval Token
// -----------------------------------------------------------------------------

export const signupBodySchema = z.object({
  email: z.string().trim().email('Valid email is required').max(255),
  password: z.string().min(8, 'Password must be at least 8 characters').max(128),
  name: z.string().trim().min(1, 'Name is required').max(120),
  phone: z.string().trim().min(7).max(20).optional(),
  diet: dietaryPreferenceSchema.default('veg'),
  allergens: z.array(allergenSchema).default([]),
  city: z.string().trim().min(1, 'City is required').max(100),
  budget: z.number().int().positive().optional(),
  budgetInr: z.number().int().positive().optional(),
  deliveryAddress: z.string().trim().min(1).max(500).optional(),
  deliveryLat: z.number().finite().min(-90).max(90).optional(),
  deliveryLng: z.number().finite().min(-180).max(180).optional(),
  maxSpiceLevel: z.number().int().min(0).max(5).optional(),
});

export const loginBodySchema = z.object({
  email: z.string().trim().email('Valid email is required').max(255),
  password: z.string().min(1, 'Password is required').max(128),
});

export const evalTokenBodySchema = z.object({
  diet: dietaryPreferenceSchema,
  allergens: z.array(allergenSchema).default([]),
  city: z.string().trim().min(1, 'City is required').max(100),
  budget: z.number().int().positive().optional(),
  deliveryAddress: z.string().trim().min(1).max(500).optional(),
  deliveryLat: z.number().finite().min(-90).max(90).optional(),
  deliveryLng: z.number().finite().min(-180).max(180).optional(),
  maxSpiceLevel: z.number().int().min(0).max(5).optional(),
});

// -----------------------------------------------------------------------------
// Restaurants & Menu
// -----------------------------------------------------------------------------

const optionalBooleanQuery = z
  .enum(['true', 'false', '1', '0'])
  .transform((val) => val === 'true' || val === '1')
  .optional();

export const restaurantListQuerySchema = z.object({
  city: z.string().trim().min(1).optional(),
  cuisine: z.string().trim().min(1).optional(),
  diet: dietaryPreferenceSchema.optional(),
  veg_type: vegTypeSchema.optional(),
  vegType: vegTypeSchema.optional(),
  maxPrice: z.coerce.number().int().positive().optional(),
  minPrice: z.coerce.number().int().positive().optional(),
  priceBand: z.coerce.number().int().min(1).max(4).optional(),
  maxPriceBand: z.coerce.number().int().min(1).max(4).optional(),
  minRating: z.coerce.number().finite().min(0).max(5).optional(),
  isOpen: optionalBooleanQuery,
  available: optionalBooleanQuery,
  q: z.string().trim().min(1).max(100).optional(),
  search: z.string().trim().min(1).max(100).optional(),
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(20),
});

export const restaurantIdParamsSchema = z.object({
  id: restaurantIdSchema,
});

export const restaurantMenuQuerySchema = z.object({
  diet: dietaryPreferenceSchema.optional(),
  veg_type: vegTypeSchema.optional(),
  vegType: vegTypeSchema.optional(),
  jainFriendly: optionalBooleanQuery,
  jain_friendly: optionalBooleanQuery,
  minPrice: z.coerce.number().int().positive().optional(),
  maxPrice: z.coerce.number().int().positive().optional(),
  minRating: z.coerce.number().finite().min(0).max(5).optional(),
  maxSpiceLevel: z.coerce.number().int().min(0).max(5).optional(),
  excludeAllergens: z
    .string()
    .trim()
    .transform((raw) =>
      raw
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean),
    )
    .pipe(z.array(allergenSchema))
    .optional(),
  q: z.string().trim().min(1).max(100).optional(),
  search: z.string().trim().min(1).max(100).optional(),
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(25),
});

// -----------------------------------------------------------------------------
// Cart
// -----------------------------------------------------------------------------

export const addCartItemBodySchema = z
  .object({
    dishId: dishIdSchema,
    quantity: z.number().int().min(1).max(MAX_CART_ITEM_QUANTITY),
  })
  .strict();

export const updateCartItemBodySchema = z
  .object({
    quantity: z.number().int().min(1).max(MAX_CART_ITEM_QUANTITY),
  })
  .strict();

export const cuidIdParamsSchema = z.object({
  id: z.string().trim().min(1, 'ID is required').max(100),
});

// -----------------------------------------------------------------------------
// Orders & Confirmations
// -----------------------------------------------------------------------------

export const orderPreviewBodySchema = z
  .object({
    deliveryAddress: z.string().trim().min(1).max(500).optional(),
    deliveryLat: z.number().finite().min(-90).max(90).optional(),
    deliveryLng: z.number().finite().min(-180).max(180).optional(),
    specialInstructions: z.string().trim().max(500).optional(),
  })
  .strict()
  .refine(
    (data) =>
      (data.deliveryLat === undefined && data.deliveryLng === undefined) ||
      (data.deliveryLat !== undefined && data.deliveryLng !== undefined),
    {
      message: 'Both deliveryLat and deliveryLng must be provided together',
      path: ['deliveryLat'],
    },
  );

export const orderPlaceBodySchema = z
  .object({
    confirmationId: z.string().trim().min(16, 'Invalid confirmationId').max(256),
    confirmHighValue: z.boolean().optional().default(false),
    specialInstructions: z.string().trim().max(500).optional(),
  })
  .strict();

export const orderListQuerySchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(20),
});

export const orderCancelBodySchema = z
  .object({
    reason: z.string().trim().min(1).max(300).optional(),
  })
  .strict()
  .default({});

export const orderAdvanceBodySchema = z
  .object({
    targetStatus: z
      .enum(['PLACED', 'ACCEPTED', 'PREPARING', 'OUT_FOR_DELIVERY', 'DELIVERED', 'CANCELLED'])
      .optional(),
  })
  .strict()
  .default({});

// -----------------------------------------------------------------------------
// Agent Chat & Conversations (Phase 4)
// -----------------------------------------------------------------------------

export const responseLanguageSchema = z.enum(['en', 'hi', 'hinglish']);

export const agentChatBodySchema = z
  .object({
    message: z.string().trim().min(1, 'Message cannot be empty').max(2000),
    conversationId: z.string().trim().min(1).max(100).optional(),
    preferredLanguage: responseLanguageSchema.optional(),
  })
  .strict();

export const agentConversationListQuerySchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(50).default(20),
});

export const updateProfileBodySchema = z
  .object({
    name: z.string().trim().min(1, 'Name is required').max(120).optional(),
    phone: z.string().trim().min(7).max(20).nullable().optional(),
    diet: dietaryPreferenceSchema.optional(),
    allergens: z.array(allergenSchema).optional(),
    city: z.string().trim().min(1, 'City is required').max(100).optional(),
    budgetInr: z.number().int().positive().nullable().optional(),
    budget: z.number().int().positive().nullable().optional(),
    deliveryAddress: z.string().trim().min(1).max(500).nullable().optional(),
    deliveryLat: z.number().finite().min(-90).max(90).nullable().optional(),
    deliveryLng: z.number().finite().min(-180).max(180).nullable().optional(),
    maxSpiceLevel: z.number().int().min(0).max(5).nullable().optional(),
  })
  .strict();
