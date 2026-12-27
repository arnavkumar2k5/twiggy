import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { EXPECTED_DISH_COUNT, EXPECTED_RESTAURANT_COUNT } from '@twiggy/shared';
import { loadDataset, parseCsvRecords } from '../src/dataset-loader.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);
const DATASET_DIR = resolve(__dirname, '../../../dataset');

describe('Dataset loader (JSON & CSV parity, no duplication)', () => {
  const jsonDataset = loadDataset(DATASET_DIR, 'json');
  const csvDataset = loadDataset(DATASET_DIR, 'csv');

  it('loads exactly 120 restaurants and 3,000 dishes from JSON only', () => {
    expect(jsonDataset.format).toBe('json');
    expect(jsonDataset.restaurants).toHaveLength(EXPECTED_RESTAURANT_COUNT);
    expect(jsonDataset.dishes).toHaveLength(EXPECTED_DISH_COUNT);
  });

  it('loads exactly 120 restaurants and 3,000 dishes from CSV only', () => {
    expect(csvDataset.format).toBe('csv');
    expect(csvDataset.restaurants).toHaveLength(EXPECTED_RESTAURANT_COUNT);
    expect(csvDataset.dishes).toHaveLength(EXPECTED_DISH_COUNT);
  });

  it('produces identical restaurant and dish records across JSON and CSV formats', () => {
    expect(csvDataset.restaurants).toEqual(jsonDataset.restaurants);
    expect(csvDataset.dishes).toEqual(jsonDataset.dishes);
  });

  it('preserves original restaurant IDs R001-R120 and dish IDs D0001-D3000', () => {
    const expectedRestaurantIds = Array.from(
      { length: EXPECTED_RESTAURANT_COUNT },
      (_, i) => `R${String(i + 1).padStart(3, '0')}`,
    );
    const expectedDishIds = Array.from(
      { length: EXPECTED_DISH_COUNT },
      (_, i) => `D${String(i + 1).padStart(4, '0')}`,
    );

    expect(jsonDataset.restaurants.map((r) => r.id)).toEqual(expectedRestaurantIds);
    expect(jsonDataset.dishes.map((d) => d.id)).toEqual(expectedDishIds);
  });

  it('preserves closed restaurant records without dropping them', () => {
    const closedIds = jsonDataset.restaurants.filter((r) => !r.is_open).map((r) => r.id);
    expect(closedIds).toEqual([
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
  });

  it('preserves dish allergens as structured arrays and spice_level including 0', () => {
    const d0003 = jsonDataset.dishes.find((d) => d.id === 'D0003');
    expect(d0003?.allergens).toEqual(['gluten', 'tree_nut']);

    const d0001 = jsonDataset.dishes.find((d) => d.id === 'D0001');
    expect(d0001?.allergens).toEqual([]);

    const zeroSpiceCount = jsonDataset.dishes.filter((d) => d.spice_level === 0).length;
    expect(zeroSpiceCount).toBe(430);
  });

  it('has valid restaurant-dish relationships with 25 dishes per restaurant', () => {
    const counts = new Map<string, number>();
    for (const d of jsonDataset.dishes) {
      counts.set(d.restaurant_id, (counts.get(d.restaurant_id) ?? 0) + 1);
    }
    expect(counts.size).toBe(EXPECTED_RESTAURANT_COUNT);
    for (const r of jsonDataset.restaurants) {
      expect(counts.get(r.id)).toBe(25);
    }
  });

  it('handles quoted CSV fields with embedded commas and escaped quotes', () => {
    const rows = parseCsvRecords(
      'id,description\r\nR001,"Fresh, spicy ""special"" food"\r\nR002,"Plain text"\r\n',
    );
    expect(rows).toEqual([
      { id: 'R001', description: 'Fresh, spicy "special" food' },
      { id: 'R002', description: 'Plain text' },
    ]);
  });
});
