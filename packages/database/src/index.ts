export { Prisma, PrismaClient } from '@prisma/client';
export type {
  User,
  UserProfile,
  Restaurant,
  Dish,
  Cart,
  CartItem,
  Order,
  OrderItem,
  OrderConfirmation,
  DietaryPreference,
  VegType,
  Allergen,
  CartStatus,
  OrderStatus,
  ConfirmationStatus,
} from '@prisma/client';

export { prisma, createPrismaClient } from './client.js';
export {
  loadDataset,
  parseCsvRecords,
  validateDatasetIntegrity,
  type LoadedDataset,
} from './dataset-loader.js';
export { seedDatabase, type SeedResult } from './seed.js';
