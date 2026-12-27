import { existsSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import dotenv from 'dotenv';
import { afterAll, describe, expect, it } from 'vitest';
import {
  EXPECTED_DISH_COUNT,
  EXPECTED_DISHES_PER_RESTAURANT,
  EXPECTED_RESTAURANT_COUNT,
} from '@twiggy/shared';
import { createPrismaClient } from '../src/client.js';
import { loadDataset } from '../src/dataset-loader.js';
import { seedDatabase } from '../src/seed.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);
const WORKSPACE_ROOT = resolve(__dirname, '../../..');
const DATASET_DIR = resolve(WORKSPACE_ROOT, 'dataset');

const envFile = resolve(WORKSPACE_ROOT, '.env');
if (existsSync(envFile)) {
  dotenv.config({ path: envFile });
}

const hasDatabaseUrl = Boolean(process.env.DATABASE_URL);

describe.skipIf(!hasDatabaseUrl)('Seed verification tests (PostgreSQL)', () => {
  const prisma = createPrismaClient();

  afterAll(async () => {
    await prisma.$disconnect();
  });

  it('contains exactly 120 restaurants', async () => {
    const count = await prisma.restaurant.count();
    expect(count).toBe(EXPECTED_RESTAURANT_COUNT);
  });

  it('contains exactly 3,000 dishes', async () => {
    const count = await prisma.dish.count();
    expect(count).toBe(EXPECTED_DISH_COUNT);
  });

  it('preserves original restaurant IDs R001-R120 and dish IDs D0001-D3000', async () => {
    const restaurants = await prisma.restaurant.findMany({
      select: { id: true },
      orderBy: { id: 'asc' },
    });
    const dishes = await prisma.dish.findMany({
      select: { id: true },
      orderBy: { id: 'asc' },
    });

    const expectedRestaurantIds = Array.from(
      { length: EXPECTED_RESTAURANT_COUNT },
      (_, i) => `R${String(i + 1).padStart(3, '0')}`,
    );
    const expectedDishIds = Array.from(
      { length: EXPECTED_DISH_COUNT },
      (_, i) => `D${String(i + 1).padStart(4, '0')}`,
    );

    expect(restaurants.map((r) => r.id)).toEqual(expectedRestaurantIds);
    expect(dishes.map((d) => d.id)).toEqual(expectedDishIds);
  });

  it('maintains valid restaurant-dish relationships with 25 dishes per restaurant', async () => {
    const grouped = await prisma.dish.groupBy({
      by: ['restaurantId'],
      _count: { id: true },
    });

    expect(grouped).toHaveLength(EXPECTED_RESTAURANT_COUNT);
    for (const entry of grouped) {
      expect(entry._count.id).toBe(EXPECTED_DISHES_PER_RESTAURANT);
    }

    const orphanCount = await prisma.$queryRaw<[{ count: bigint }]>`
      SELECT COUNT(*)::bigint AS count
      FROM dishes d
      LEFT JOIN restaurants r ON r.id = d.restaurant_id
      WHERE r.id IS NULL
    `;
    expect(Number(orphanCount[0].count)).toBe(0);
  });

  it('preserves closed restaurant records verbatim', async () => {
    const closed = await prisma.restaurant.findMany({
      where: { isOpen: false },
      select: { id: true, openHours: true },
      orderBy: { id: 'asc' },
    });

    expect(closed).toHaveLength(9);
    expect(closed.map((r) => r.id)).toEqual([
      'R013',
      'R026',
      'R039',
      'R052',
      'R065',
      'R078',
      'R091',
      'R104',
      'R117',
    ]);
    for (const r of closed) {
      expect(r.openHours).toMatch(/^\d{2}:\d{2}-\d{2}:\d{2}$/);
    }
  });

  it('preserves structured allergen arrays, spice_level=0, and source descriptions verbatim', async () => {
    const source = loadDataset(DATASET_DIR, 'json');
    const sourceR007 = source.restaurants.find((r) => r.id === 'R007');
    const sourceD0003 = source.dishes.find((d) => d.id === 'D0003');

    const [r007, d0003, zeroSpiceCount] = await Promise.all([
      prisma.restaurant.findUnique({ where: { id: 'R007' } }),
      prisma.dish.findUnique({ where: { id: 'D0003' } }),
      prisma.dish.count({ where: { spiceLevel: 0 } }),
    ]);

    expect(r007?.description).toBe(sourceR007?.description);
    expect(d0003?.allergens).toEqual(sourceD0003?.allergens);
    expect(zeroSpiceCount).toBe(430);
  });

  it('is idempotent when re-seeded from CSV without duplicating records', async () => {
    const csvDataset = loadDataset(DATASET_DIR, 'csv');
    const result = await seedDatabase(prisma, csvDataset);

    expect(result.dishesInserted).toBe(0);
    expect(result.dishesUpdated).toBe(0);
    expect(result.totalRestaurantsInDb).toBe(EXPECTED_RESTAURANT_COUNT);
    expect(result.totalDishesInDb).toBe(EXPECTED_DISH_COUNT);
  });
});
