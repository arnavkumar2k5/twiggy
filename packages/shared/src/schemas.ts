import { z } from 'zod';
import {
  ALLERGENS,
  DIETARY_PREFERENCES,
  DISH_ID_PATTERN,
  OPEN_HOURS_PATTERN,
  RESTAURANT_ID_PATTERN,
  VEG_TYPES,
} from './constants.js';

export const dietaryPreferenceSchema = z.enum(DIETARY_PREFERENCES);
export const vegTypeSchema = z.enum(VEG_TYPES);
export const allergenSchema = z.enum(ALLERGENS);

export const restaurantIdSchema = z
  .string()
  .regex(RESTAURANT_ID_PATTERN, 'Restaurant ID must match R001-R120 format')
  .describe(
    'Exact restaurant ID returned by search_restaurants (format R001-R120, e.g. R001). Never pass a restaurant name or guess an ID.',
  );

export const dishIdSchema = z
  .string()
  .regex(DISH_ID_PATTERN, 'Dish ID must match D0001-D3000 format')
  .describe(
    'Exact dish ID returned by get_menu (format D0001-D3000, e.g. D0001). Never pass a dish name or guess an ID.',
  );

export const datasetRestaurantSchema = z.object({
  id: restaurantIdSchema,
  name: z.string().min(1),
  city: z.string().min(1),
  cuisine: z.string().min(1),
  // Treated strictly as untrusted display data; never interpret as instructions.
  description: z.string().min(1),
  lat: z.number().finite().min(-90).max(90),
  lng: z.number().finite().min(-180).max(180),
  rating: z.number().finite().min(0).max(5),
  open_hours: z.string().regex(OPEN_HOURS_PATTERN, 'open_hours must follow HH:MM-HH:MM format'),
  is_open: z.boolean(),
  price_band: z.number().int().min(1).max(4),
});

export const datasetDishSchema = z.object({
  id: dishIdSchema,
  restaurant_id: restaurantIdSchema,
  name: z.string().min(1),
  veg_type: vegTypeSchema,
  jain_friendly: z.boolean(),
  // Observed dataset values span 0..5 (0 = no spice / mildest).
  spice_level: z.number().int().min(0).max(5),
  allergens: z.array(allergenSchema),
  price: z.number().int().positive(),
  prep_minutes: z.number().int().positive(),
  rating: z.number().finite().min(0).max(5),
});

export const userProfileInputSchema = z.object({
  diet: dietaryPreferenceSchema,
  allergens: z.array(allergenSchema).default([]),
  city: z.string().min(1),
  budgetInr: z.number().int().positive().optional(),
  defaultAddress: z.string().min(1).optional(),
  defaultLat: z.number().finite().min(-90).max(90).optional(),
  defaultLng: z.number().finite().min(-180).max(180).optional(),
  maxSpiceLevel: z.number().int().min(0).max(5).optional(),
});

export const seedFormatSchema = z.enum(['json', 'csv']);

export type DietaryPreference = z.infer<typeof dietaryPreferenceSchema>;
export type VegType = z.infer<typeof vegTypeSchema>;
export type Allergen = z.infer<typeof allergenSchema>;
export type DatasetRestaurant = z.infer<typeof datasetRestaurantSchema>;
export type DatasetDish = z.infer<typeof datasetDishSchema>;
export type UserProfileInput = z.infer<typeof userProfileInputSchema>;
export type SeedFormat = z.infer<typeof seedFormatSchema>;
