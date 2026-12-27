import { existsSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import dotenv from 'dotenv';
import type { PrismaClient } from '@prisma/client';
import {
  EXPECTED_DISH_COUNT,
  EXPECTED_RESTAURANT_COUNT,
  seedFormatSchema,
  type SeedFormat,
} from '@twiggy/shared';
import { createPrismaClient } from './client.js';
import { loadDataset, type LoadedDataset } from './dataset-loader.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);
const WORKSPACE_ROOT = resolve(__dirname, '../../..');

// Load .env from workspace root if present (without overriding explicit env vars).
const rootEnvPath = resolve(WORKSPACE_ROOT, '.env');
if (existsSync(rootEnvPath)) {
  dotenv.config({ path: rootEnvPath });
}

export interface SeedResult {
  format: SeedFormat;
  restaurantsProcessed: number;
  dishesInserted: number;
  dishesUpdated: number;
  totalRestaurantsInDb: number;
  totalDishesInDb: number;
  closedRestaurantsInDb: number;
}

const CHUNK_SIZE = 500;

function sameStringArray(a: readonly string[], b: readonly string[]): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) {
    if (a[i] !== b[i]) return false;
  }
  return true;
}

/**
 * Idempotently seeds all 120 restaurants and 3,000 dishes from a single format.
 * Preserves original IDs (R001-R120, D0001-D3000) and all source values verbatim.
 */
export async function seedDatabase(
  prisma: PrismaClient,
  dataset: LoadedDataset,
): Promise<SeedResult> {
  return prisma.$transaction(
    async (tx) => {
      const existingRestaurants = await tx.restaurant.findMany({
        select: {
          id: true,
          name: true,
          city: true,
          cuisine: true,
          description: true,
          lat: true,
          lng: true,
          rating: true,
          openHours: true,
          isOpen: true,
          priceBand: true,
        },
      });
      const existingRestaurantsById = new Map(existingRestaurants.map((r) => [r.id, r]));

      const restaurantsToInsert = [];
      const restaurantsToUpdate = [];

      for (const r of dataset.restaurants) {
        const existing = existingRestaurantsById.get(r.id);
        if (!existing) {
          restaurantsToInsert.push({
            id: r.id,
            name: r.name,
            city: r.city,
            cuisine: r.cuisine,
            description: r.description,
            lat: r.lat,
            lng: r.lng,
            rating: r.rating,
            openHours: r.open_hours,
            isOpen: r.is_open,
            priceBand: r.price_band,
          });
          continue;
        }

        const changed =
          existing.name !== r.name ||
          existing.city !== r.city ||
          existing.cuisine !== r.cuisine ||
          existing.description !== r.description ||
          existing.lat !== r.lat ||
          existing.lng !== r.lng ||
          existing.rating !== r.rating ||
          existing.openHours !== r.open_hours ||
          existing.isOpen !== r.is_open ||
          existing.priceBand !== r.price_band;

        if (changed) {
          restaurantsToUpdate.push(r);
        }
      }

      if (restaurantsToInsert.length > 0) {
        await tx.restaurant.createMany({
          data: restaurantsToInsert,
          skipDuplicates: true,
        });
      }

      for (const r of restaurantsToUpdate) {
        await tx.restaurant.update({
          where: { id: r.id },
          data: {
            name: r.name,
            city: r.city,
            cuisine: r.cuisine,
            description: r.description,
            lat: r.lat,
            lng: r.lng,
            rating: r.rating,
            openHours: r.open_hours,
            isOpen: r.is_open,
            priceBand: r.price_band,
          },
        });
      }

      const existingDishes = await tx.dish.findMany({
        select: {
          id: true,
          restaurantId: true,
          name: true,
          vegType: true,
          jainFriendly: true,
          spiceLevel: true,
          allergens: true,
          price: true,
          prepMinutes: true,
          rating: true,
        },
      });
      const existingById = new Map(existingDishes.map((d) => [d.id, d]));

      const toInsert = [];
      const toUpdate = [];

      for (const d of dataset.dishes) {
        const existing = existingById.get(d.id);
        if (!existing) {
          toInsert.push({
            id: d.id,
            restaurantId: d.restaurant_id,
            name: d.name,
            vegType: d.veg_type,
            jainFriendly: d.jain_friendly,
            spiceLevel: d.spice_level,
            allergens: d.allergens,
            price: d.price,
            prepMinutes: d.prep_minutes,
            rating: d.rating,
          });
          continue;
        }

        const changed =
          existing.restaurantId !== d.restaurant_id ||
          existing.name !== d.name ||
          existing.vegType !== d.veg_type ||
          existing.jainFriendly !== d.jain_friendly ||
          existing.spiceLevel !== d.spice_level ||
          existing.price !== d.price ||
          existing.prepMinutes !== d.prep_minutes ||
          existing.rating !== d.rating ||
          !sameStringArray(existing.allergens, d.allergens);

        if (changed) {
          toUpdate.push(d);
        }
      }

      for (let i = 0; i < toInsert.length; i += CHUNK_SIZE) {
        const batch = toInsert.slice(i, i + CHUNK_SIZE);
        await tx.dish.createMany({
          data: batch,
          skipDuplicates: true,
        });
      }

      for (const d of toUpdate) {
        await tx.dish.update({
          where: { id: d.id },
          data: {
            restaurantId: d.restaurant_id,
            name: d.name,
            vegType: d.veg_type,
            jainFriendly: d.jain_friendly,
            spiceLevel: d.spice_level,
            allergens: d.allergens,
            price: d.price,
            prepMinutes: d.prep_minutes,
            rating: d.rating,
          },
        });
      }

      const [totalRestaurantsInDb, totalDishesInDb, closedRestaurantsInDb] = await Promise.all([
        tx.restaurant.count(),
        tx.dish.count(),
        tx.restaurant.count({ where: { isOpen: false } }),
      ]);

      if (totalRestaurantsInDb !== EXPECTED_RESTAURANT_COUNT) {
        throw new Error(
          `Post-seed invariant failed: expected ${EXPECTED_RESTAURANT_COUNT} restaurants, found ${totalRestaurantsInDb}`,
        );
      }

      if (totalDishesInDb !== EXPECTED_DISH_COUNT) {
        throw new Error(
          `Post-seed invariant failed: expected ${EXPECTED_DISH_COUNT} dishes, found ${totalDishesInDb}`,
        );
      }

      return {
        format: dataset.format,
        restaurantsProcessed: dataset.restaurants.length,
        dishesInserted: toInsert.length,
        dishesUpdated: toUpdate.length,
        totalRestaurantsInDb,
        totalDishesInDb,
        closedRestaurantsInDb,
      };
    },
    { timeout: 60000, maxWait: 10000 },
  );
}

function parseFormatArg(argv: string[]): SeedFormat {
  const formatFlag = argv.find((arg) => arg.startsWith('--format='));
  const rawFormat = formatFlag ? formatFlag.split('=')[1] : (process.env.SEED_FORMAT ?? 'json');
  const parsed = seedFormatSchema.safeParse(rawFormat);
  if (!parsed.success) {
    throw new Error(`Invalid SEED_FORMAT "${rawFormat}". Expected "json" or "csv".`);
  }
  return parsed.data;
}

async function main(): Promise<void> {
  if (!process.env.DATABASE_URL) {
    throw new Error(
      'DATABASE_URL is not set. Copy .env.example to .env and configure your PostgreSQL connection string.',
    );
  }

  const format = parseFormatArg(process.argv.slice(2));
  const datasetDir = process.env.DATASET_DIR
    ? resolve(WORKSPACE_ROOT, process.env.DATASET_DIR)
    : resolve(WORKSPACE_ROOT, 'dataset');

  console.info(`Loading dataset from ${datasetDir} using single format: ${format}`);
  const dataset = loadDataset(datasetDir, format);

  const prisma = createPrismaClient();
  try {
    const result = await seedDatabase(prisma, dataset);
    console.info('Seed completed successfully:', result);
  } finally {
    await prisma.$disconnect();
  }
}

const isDirectExecution =
  process.argv[1] !== undefined && resolve(process.argv[1]) === resolve(__filename);

if (isDirectExecution) {
  main().catch((error: unknown) => {
    console.error('Seed failed:', error);
    process.exitCode = 1;
  });
}
