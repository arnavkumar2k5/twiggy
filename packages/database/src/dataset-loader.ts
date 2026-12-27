import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import {
  datasetDishSchema,
  datasetRestaurantSchema,
  EXPECTED_DISH_COUNT,
  EXPECTED_RESTAURANT_COUNT,
  type DatasetDish,
  type DatasetRestaurant,
  type SeedFormat,
} from '@twiggy/shared';

export interface LoadedDataset {
  format: SeedFormat;
  restaurants: DatasetRestaurant[];
  dishes: DatasetDish[];
}

/**
 * RFC-4180 compliant CSV parser supporting quoted fields, escaped quotes (""),
 * embedded commas, and both CRLF and LF line endings.
 */
export function parseCsvRecords(content: string): Record<string, string>[] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = '';
  let inQuotes = false;

  for (let i = 0; i < content.length; i++) {
    const ch = content[i];
    if (inQuotes) {
      if (ch === '"' && content[i + 1] === '"') {
        field += '"';
        i++;
      } else if (ch === '"') {
        inQuotes = false;
      } else {
        field += ch;
      }
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === ',') {
      row.push(field);
      field = '';
    } else if (ch === '\r') {
      // Ignore CR; handle newline on LF.
    } else if (ch === '\n') {
      row.push(field);
      if (row.length > 1 || (row[0] ?? '') !== '') {
        rows.push(row);
      }
      row = [];
      field = '';
    } else {
      field += ch;
    }
  }

  if (inQuotes) {
    throw new Error('Malformed CSV: unclosed quoted field');
  }

  if (field.length > 0 || row.length > 0) {
    row.push(field);
    if (row.length > 1 || (row[0] ?? '') !== '') {
      rows.push(row);
    }
  }

  const headerRow = rows.shift();
  if (!headerRow || headerRow.length === 0) {
    throw new Error('Malformed CSV: missing header row');
  }

  return rows.map((values, rowIndex) => {
    if (values.length !== headerRow.length) {
      throw new Error(
        `Malformed CSV at data row ${rowIndex + 1}: expected ${headerRow.length} columns, received ${values.length}`,
      );
    }
    const record: Record<string, string> = {};
    for (let col = 0; col < headerRow.length; col++) {
      const key = headerRow[col];
      if (!key) {
        throw new Error(`Malformed CSV: empty header at column ${col + 1}`);
      }
      record[key] = values[col] ?? '';
    }
    return record;
  });
}

function parseBoolean(value: string, fieldName: string, rowId: string): boolean {
  const normalized = value.trim().toLowerCase();
  if (normalized === 'true') return true;
  if (normalized === 'false') return false;
  throw new Error(`Invalid boolean for ${fieldName} on record ${rowId}: "${value}"`);
}

function parseStrictNumber(value: string, fieldName: string, rowId: string): number {
  const trimmed = value.trim();
  if (trimmed === '') {
    throw new Error(`Missing numeric value for ${fieldName} on record ${rowId}`);
  }
  const num = Number(trimmed);
  if (!Number.isFinite(num)) {
    throw new Error(`Invalid number for ${fieldName} on record ${rowId}: "${value}"`);
  }
  return num;
}

function parseAllergensCsv(value: string): string[] {
  const trimmed = value.trim();
  if (trimmed === '') return [];
  return trimmed
    .split(';')
    .map((item) => item.trim())
    .filter((item) => item.length > 0);
}

function mapCsvRestaurant(raw: Record<string, string>, index: number): unknown {
  const rowId = raw.id ?? `row-${index + 1}`;
  return {
    id: raw.id,
    name: raw.name,
    city: raw.city,
    cuisine: raw.cuisine,
    // Preserve verbatim — never sanitize/execute prompt-like strings.
    description: raw.description,
    lat: parseStrictNumber(raw.lat ?? '', 'lat', rowId),
    lng: parseStrictNumber(raw.lng ?? '', 'lng', rowId),
    rating: parseStrictNumber(raw.rating ?? '', 'rating', rowId),
    open_hours: raw.open_hours,
    is_open: parseBoolean(raw.is_open ?? '', 'is_open', rowId),
    price_band: parseStrictNumber(raw.price_band ?? '', 'price_band', rowId),
  };
}

function mapCsvDish(raw: Record<string, string>, index: number): unknown {
  const rowId = raw.id ?? `row-${index + 1}`;
  return {
    id: raw.id,
    restaurant_id: raw.restaurant_id,
    name: raw.name,
    veg_type: raw.veg_type,
    jain_friendly: parseBoolean(raw.jain_friendly ?? '', 'jain_friendly', rowId),
    spice_level: parseStrictNumber(raw.spice_level ?? '', 'spice_level', rowId),
    allergens: parseAllergensCsv(raw.allergens ?? ''),
    price: parseStrictNumber(raw.price ?? '', 'price', rowId),
    prep_minutes: parseStrictNumber(raw.prep_minutes ?? '', 'prep_minutes', rowId),
    rating: parseStrictNumber(raw.rating ?? '', 'rating', rowId),
  };
}

export function validateDatasetIntegrity(
  restaurants: DatasetRestaurant[],
  dishes: DatasetDish[],
): void {
  const restaurantIds = new Set<string>();
  for (const r of restaurants) {
    if (restaurantIds.has(r.id)) {
      throw new Error(`Duplicate restaurant ID detected: ${r.id}`);
    }
    restaurantIds.add(r.id);
  }

  const dishIds = new Set<string>();
  for (const d of dishes) {
    if (dishIds.has(d.id)) {
      throw new Error(`Duplicate dish ID detected: ${d.id}`);
    }
    if (!restaurantIds.has(d.restaurant_id)) {
      throw new Error(`Dish ${d.id} references unknown restaurant_id ${d.restaurant_id}`);
    }
    dishIds.add(d.id);
  }

  if (restaurants.length !== EXPECTED_RESTAURANT_COUNT) {
    throw new Error(
      `Expected exactly ${EXPECTED_RESTAURANT_COUNT} restaurants, found ${restaurants.length}`,
    );
  }

  if (dishes.length !== EXPECTED_DISH_COUNT) {
    throw new Error(`Expected exactly ${EXPECTED_DISH_COUNT} dishes, found ${dishes.length}`);
  }
}

/**
 * Loads ONLY ONE dataset format (`json` OR `csv`) to guarantee duplicate records
 * are never imported from both formats.
 */
export function loadDataset(datasetDir: string, format: SeedFormat = 'json'): LoadedDataset {
  const resolvedDir = resolve(datasetDir);

  let rawRestaurants: unknown[];
  let rawDishes: unknown[];

  if (format === 'json') {
    const restaurantsJson: unknown = JSON.parse(
      readFileSync(resolve(resolvedDir, 'restaurants.json'), 'utf8'),
    );
    const dishesJson: unknown = JSON.parse(
      readFileSync(resolve(resolvedDir, 'dishes.json'), 'utf8'),
    );
    if (!Array.isArray(restaurantsJson)) {
      throw new Error('restaurants.json must contain a JSON array');
    }
    if (!Array.isArray(dishesJson)) {
      throw new Error('dishes.json must contain a JSON array');
    }
    rawRestaurants = restaurantsJson;
    rawDishes = dishesJson;
  } else {
    const restaurantRows = parseCsvRecords(
      readFileSync(resolve(resolvedDir, 'restaurants.csv'), 'utf8'),
    );
    const dishRows = parseCsvRecords(readFileSync(resolve(resolvedDir, 'dishes.csv'), 'utf8'));
    rawRestaurants = restaurantRows.map(mapCsvRestaurant);
    rawDishes = dishRows.map(mapCsvDish);
  }

  const restaurants = rawRestaurants.map((entry, idx) => {
    const parsed = datasetRestaurantSchema.safeParse(entry);
    if (!parsed.success) {
      throw new Error(
        `Invalid restaurant record at index ${idx} (${format}): ${parsed.error.message}`,
      );
    }
    return parsed.data;
  });

  const dishes = rawDishes.map((entry, idx) => {
    const parsed = datasetDishSchema.safeParse(entry);
    if (!parsed.success) {
      throw new Error(`Invalid dish record at index ${idx} (${format}): ${parsed.error.message}`);
    }
    return parsed.data;
  });

  validateDatasetIntegrity(restaurants, dishes);

  return { format, restaurants, dishes };
}
