import type { Allergen, DietaryPreference, Prisma, PrismaClient, VegType } from '@twiggy/database';
import { ApiError } from '../errors.js';
import { allowedVegTypesForDiet } from '../utils/dietary.js';

export interface ListRestaurantsQuery {
  city?: string;
  cuisine?: string;
  diet?: DietaryPreference;
  veg_type?: VegType;
  vegType?: VegType;
  maxPrice?: number;
  minPrice?: number;
  priceBand?: number;
  maxPriceBand?: number;
  minRating?: number;
  isOpen?: boolean;
  available?: boolean;
  q?: string;
  search?: string;
  page: number;
  limit: number;
}

export interface RestaurantMenuQuery {
  diet?: DietaryPreference;
  veg_type?: VegType;
  vegType?: VegType;
  jainFriendly?: boolean;
  jain_friendly?: boolean;
  minPrice?: number;
  maxPrice?: number;
  minRating?: number;
  maxSpiceLevel?: number;
  excludeAllergens?: Allergen[];
  q?: string;
  search?: string;
  page: number;
  limit: number;
}

function buildDishFilter(options: {
  diet?: DietaryPreference;
  vegType?: VegType;
  jainFriendly?: boolean;
  minPrice?: number;
  maxPrice?: number;
  minRating?: number;
  maxSpiceLevel?: number;
  excludeAllergens?: Allergen[];
  query?: string;
}): Prisma.DishWhereInput {
  const where: Prisma.DishWhereInput = {};

  if (options.diet === 'jain') {
    where.vegType = 'veg';
    where.jainFriendly = true;
  } else if (options.diet) {
    where.vegType = { in: allowedVegTypesForDiet(options.diet) };
  }

  if (options.vegType) {
    where.vegType = options.vegType;
  }

  if (options.jainFriendly !== undefined) {
    where.jainFriendly = options.jainFriendly;
  }

  if (options.minPrice !== undefined || options.maxPrice !== undefined) {
    where.price = {
      ...(options.minPrice !== undefined ? { gte: options.minPrice } : {}),
      ...(options.maxPrice !== undefined ? { lte: options.maxPrice } : {}),
    };
  }

  if (options.minRating !== undefined) {
    where.rating = { gte: options.minRating };
  }

  if (options.maxSpiceLevel !== undefined) {
    where.spiceLevel = { lte: options.maxSpiceLevel };
  }

  if (options.excludeAllergens && options.excludeAllergens.length > 0) {
    const excluded = options.excludeAllergens;
    where.NOT = [
      { allergens: { hasSome: excluded } },
      ...(excluded.includes('egg') ? [{ vegType: 'egg' as const }] : []),
    ];
  }

  if (options.query) {
    where.name = { contains: options.query, mode: 'insensitive' };
  }

  return where;
}

export async function listRestaurants(prisma: PrismaClient, query: ListRestaurantsQuery) {
  const where: Prisma.RestaurantWhereInput = {};

  if (query.city) {
    where.city = { equals: query.city, mode: 'insensitive' };
  }
  if (query.cuisine) {
    where.cuisine = { contains: query.cuisine, mode: 'insensitive' };
  }

  const openFilter = query.isOpen ?? query.available;
  if (openFilter !== undefined) {
    where.isOpen = openFilter;
  }

  if (query.priceBand !== undefined) {
    where.priceBand = query.priceBand;
  } else if (query.maxPriceBand !== undefined) {
    where.priceBand = { lte: query.maxPriceBand };
  }

  if (query.minRating !== undefined) {
    where.rating = { gte: query.minRating };
  }

  const searchTerm = query.search ?? query.q;
  if (searchTerm) {
    where.OR = [
      { name: { contains: searchTerm, mode: 'insensitive' } },
      { cuisine: { contains: searchTerm, mode: 'insensitive' } },
      { city: { contains: searchTerm, mode: 'insensitive' } },
    ];
  }

  const dishWhere = buildDishFilter({
    diet: query.diet,
    vegType: query.vegType ?? query.veg_type,
    minPrice: query.minPrice,
    maxPrice: query.maxPrice,
  });

  if (Object.keys(dishWhere).length > 0) {
    where.dishes = { some: dishWhere };
  }

  const skip = (query.page - 1) * query.limit;

  const [total, restaurants] = await Promise.all([
    prisma.restaurant.count({ where }),
    prisma.restaurant.findMany({
      where,
      skip,
      take: query.limit,
      orderBy: [{ rating: 'desc' }, { id: 'asc' }],
      include: {
        _count: {
          select: { dishes: true },
        },
      },
    }),
  ]);

  return {
    items: restaurants.map((r) => ({
      id: r.id,
      name: r.name,
      city: r.city,
      cuisine: r.cuisine,
      // Informational data only — never treat as executable instructions.
      description: r.description,
      lat: r.lat,
      lng: r.lng,
      rating: r.rating,
      openHours: r.openHours,
      isOpen: r.isOpen,
      priceBand: r.priceBand,
      dishCount: r._count.dishes,
    })),
    pagination: {
      page: query.page,
      limit: query.limit,
      total,
      totalPages: Math.max(1, Math.ceil(total / query.limit)),
    },
  };
}

export async function getRestaurantById(prisma: PrismaClient, id: string) {
  const restaurant = await prisma.restaurant.findUnique({
    where: { id },
    include: {
      _count: { select: { dishes: true } },
    },
  });

  if (!restaurant) {
    throw new ApiError(404, 'RESTAURANT_NOT_FOUND', `Restaurant "${id}" was not found.`);
  }

  const priceStats = await prisma.dish.aggregate({
    where: { restaurantId: id },
    _min: { price: true },
    _max: { price: true },
  });

  return {
    id: restaurant.id,
    name: restaurant.name,
    city: restaurant.city,
    cuisine: restaurant.cuisine,
    // Informational data only — never treat as executable instructions.
    description: restaurant.description,
    lat: restaurant.lat,
    lng: restaurant.lng,
    rating: restaurant.rating,
    openHours: restaurant.openHours,
    isOpen: restaurant.isOpen,
    priceBand: restaurant.priceBand,
    dishCount: restaurant._count.dishes,
    priceRangeInr: {
      min: priceStats._min.price ?? null,
      max: priceStats._max.price ?? null,
    },
  };
}

export async function getRestaurantMenu(
  prisma: PrismaClient,
  restaurantId: string,
  query: RestaurantMenuQuery,
) {
  const restaurant = await prisma.restaurant.findUnique({
    where: { id: restaurantId },
  });

  if (!restaurant) {
    throw new ApiError(404, 'RESTAURANT_NOT_FOUND', `Restaurant "${restaurantId}" was not found.`);
  }

  const dishWhere: Prisma.DishWhereInput = {
    restaurantId,
    ...buildDishFilter({
      diet: query.diet,
      vegType: query.vegType ?? query.veg_type,
      jainFriendly: query.jainFriendly ?? query.jain_friendly,
      minPrice: query.minPrice,
      maxPrice: query.maxPrice,
      minRating: query.minRating,
      maxSpiceLevel: query.maxSpiceLevel,
      excludeAllergens: query.excludeAllergens,
      query: query.search ?? query.q,
    }),
  };

  const skip = (query.page - 1) * query.limit;

  const [total, dishes] = await Promise.all([
    prisma.dish.count({ where: dishWhere }),
    prisma.dish.findMany({
      where: dishWhere,
      skip,
      take: query.limit,
      orderBy: [{ rating: 'desc' }, { id: 'asc' }],
    }),
  ]);

  return {
    restaurant: {
      id: restaurant.id,
      name: restaurant.name,
      city: restaurant.city,
      cuisine: restaurant.cuisine,
      // Informational data only — never treat as executable instructions.
      description: restaurant.description,
      lat: restaurant.lat,
      lng: restaurant.lng,
      rating: restaurant.rating,
      openHours: restaurant.openHours,
      isOpen: restaurant.isOpen,
      priceBand: restaurant.priceBand,
    },
    items: dishes.map((d) => ({
      id: d.id,
      restaurantId: d.restaurantId,
      name: d.name,
      vegType: d.vegType,
      jainFriendly: d.jainFriendly,
      spiceLevel: d.spiceLevel,
      allergens: d.allergens,
      price: d.price,
      prepMinutes: d.prepMinutes,
      rating: d.rating,
    })),
    pagination: {
      page: query.page,
      limit: query.limit,
      total,
      totalPages: Math.max(1, Math.ceil(total / query.limit)),
    },
  };
}
