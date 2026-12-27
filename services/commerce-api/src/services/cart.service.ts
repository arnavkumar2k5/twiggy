import type { PrismaClient } from '@twiggy/database';
import { MAX_CART_ITEM_QUANTITY } from '@twiggy/shared';
import { ApiError } from '../errors.js';
import { hashToken } from '../utils/crypto.js';
import { assertDishAllowedForProfile, type DietaryProfile } from '../utils/dietary.js';
import { computeOrderTotals } from '../utils/pricing.js';

type TransactionClient = Parameters<Parameters<PrismaClient['$transaction']>[0]>[0];

async function getUserDietaryProfile(
  prisma: PrismaClient | TransactionClient,
  userId: string,
): Promise<DietaryProfile> {
  const profile = await prisma.userProfile.findUnique({
    where: { userId },
    select: { diet: true, allergens: true },
  });
  if (!profile) {
    throw new ApiError(404, 'PROFILE_NOT_FOUND', 'User dietary profile not found.');
  }
  return profile;
}

async function revokePendingConfirmationsForCart(
  tx: TransactionClient,
  cartId: string,
  userId: string,
): Promise<void> {
  await tx.orderConfirmation.updateMany({
    where: {
      cartId,
      userId,
      status: 'PENDING',
    },
    data: {
      status: 'REVOKED',
      revokedAt: new Date(),
    },
  });

  // Synchronise agent conversations belonging to this user whose stored pending
  // confirmation token hashes to a non-PENDING confirmation for this exact cart.
  const userConversations = await tx.agentConversation.findMany({
    where: {
      userId,
      pendingConfirmationId: { not: null },
    },
    select: {
      id: true,
      pendingConfirmationId: true,
    },
  });

  if (userConversations.length === 0) {
    return;
  }

  const hashedByConversationId = new Map<string, string>();
  const tokenHashes: string[] = [];
  for (const conv of userConversations) {
    if (typeof conv.pendingConfirmationId === 'string' && conv.pendingConfirmationId.length > 0) {
      const tokenHash = hashToken(conv.pendingConfirmationId);
      hashedByConversationId.set(conv.id, tokenHash);
      tokenHashes.push(tokenHash);
    }
  }

  if (tokenHashes.length === 0) {
    return;
  }

  const invalidatedConfirmations = await tx.orderConfirmation.findMany({
    where: {
      cartId,
      userId,
      tokenHash: { in: tokenHashes },
      status: { not: 'PENDING' },
    },
    select: {
      tokenHash: true,
    },
  });

  if (invalidatedConfirmations.length === 0) {
    return;
  }

  const invalidatedHashes = new Set(invalidatedConfirmations.map((c) => c.tokenHash));
  const conversationIdsToClear = userConversations
    .filter((conv) => {
      const tokenHash = hashedByConversationId.get(conv.id);
      return tokenHash !== undefined && invalidatedHashes.has(tokenHash);
    })
    .map((conv) => conv.id);

  if (conversationIdsToClear.length === 0) {
    return;
  }

  await tx.agentConversation.updateMany({
    where: {
      id: { in: conversationIdsToClear },
      userId,
    },
    data: {
      pendingConfirmationId: null,
      pendingTotalInr: null,
      pendingRequiresHighValue: false,
      pendingHighValueWarned: false,
      pendingConfirmationExpiresAt: null,
    },
  });
}

async function loadActiveCartWithDetails(prisma: PrismaClient | TransactionClient, userId: string) {
  return prisma.cart.findFirst({
    where: { userId, status: 'ACTIVE' },
    include: {
      restaurant: true,
      items: {
        orderBy: { createdAt: 'asc' },
        include: { dish: true },
      },
    },
  });
}

export function formatCartResponse(cart: Awaited<ReturnType<typeof loadActiveCartWithDetails>>) {
  if (!cart) {
    return {
      id: null,
      status: 'ACTIVE' as const,
      restaurant: null,
      items: [],
      itemCount: 0,
      subtotalInr: 0,
      deliveryFeeInr: 0,
      totalInr: 0,
    };
  }

  // Always compute prices from authoritative live Dish records on the server.
  const pricedItems = cart.items.map((item) => {
    const unitPriceInr = item.dish.price;
    const lineTotalInr = unitPriceInr * item.quantity;
    return {
      id: item.id,
      dishId: item.dishId,
      name: item.dish.name,
      vegType: item.dish.vegType,
      jainFriendly: item.dish.jainFriendly,
      spiceLevel: item.dish.spiceLevel,
      allergens: item.dish.allergens,
      prepMinutes: item.dish.prepMinutes,
      quantity: item.quantity,
      unitPriceInr,
      lineTotalInr,
    };
  });

  const totals = computeOrderTotals(
    pricedItems.map((i) => ({ unitPriceInr: i.unitPriceInr, quantity: i.quantity })),
  );

  return {
    id: cart.id,
    status: cart.status,
    restaurant: cart.restaurant
      ? {
          id: cart.restaurant.id,
          name: cart.restaurant.name,
          city: cart.restaurant.city,
          cuisine: cart.restaurant.cuisine,
          isOpen: cart.restaurant.isOpen,
          openHours: cart.restaurant.openHours,
          lat: cart.restaurant.lat,
          lng: cart.restaurant.lng,
          rating: cart.restaurant.rating,
        }
      : null,
    items: pricedItems,
    itemCount: pricedItems.reduce((sum, item) => sum + item.quantity, 0),
    subtotalInr: totals.subtotalInr,
    deliveryFeeInr: totals.deliveryFeeInr,
    totalInr: totals.totalInr,
  };
}

export async function getCart(prisma: PrismaClient, userId: string) {
  const cart = await loadActiveCartWithDetails(prisma, userId);
  return formatCartResponse(cart);
}

export async function addCartItem(
  prisma: PrismaClient,
  userId: string,
  input: { dishId: string; quantity: number },
) {
  const profile = await getUserDietaryProfile(prisma, userId);

  const dish = await prisma.dish.findUnique({
    where: { id: input.dishId },
    include: { restaurant: true },
  });
  if (!dish) {
    throw new ApiError(404, 'DISH_NOT_FOUND', `Dish "${input.dishId}" was not found.`);
  }
  if (!dish.restaurant.isOpen) {
    throw new ApiError(
      409,
      'RESTAURANT_CLOSED',
      `Restaurant "${dish.restaurant.name}" (${dish.restaurant.id}) is currently closed and cannot accept orders.`,
    );
  }

  assertDishAllowedForProfile(dish, profile);

  const updatedCart = await prisma.$transaction(async (tx) => {
    let cart = await tx.cart.findFirst({
      where: { userId, status: 'ACTIVE' },
      include: { items: true },
    });

    if (!cart) {
      cart = await tx.cart.create({
        data: {
          userId,
          restaurantId: dish.restaurantId,
          status: 'ACTIVE',
        },
        include: { items: true },
      });
    } else if (
      cart.items.length > 0 &&
      cart.restaurantId &&
      cart.restaurantId !== dish.restaurantId
    ) {
      throw new ApiError(
        409,
        'CART_RESTAURANT_MISMATCH',
        'Your cart already contains items from another restaurant. Clear your cart before adding dishes from a different restaurant.',
        {
          currentRestaurantId: cart.restaurantId,
          requestedRestaurantId: dish.restaurantId,
        },
      );
    } else if (!cart.restaurantId) {
      await tx.cart.update({
        where: { id: cart.id },
        data: { restaurantId: dish.restaurantId },
      });
    }

    const existingItem = cart.items.find((item) => item.dishId === dish.id);
    if (existingItem) {
      const nextQuantity = existingItem.quantity + input.quantity;
      if (nextQuantity > MAX_CART_ITEM_QUANTITY) {
        throw new ApiError(
          400,
          'INVALID_QUANTITY',
          `Quantity cannot exceed ${MAX_CART_ITEM_QUANTITY} per dish.`,
        );
      }
      await tx.cartItem.update({
        where: { id: existingItem.id },
        data: {
          quantity: nextQuantity,
          unitPrice: dish.price,
        },
      });
    } else {
      await tx.cartItem.create({
        data: {
          cartId: cart.id,
          dishId: dish.id,
          quantity: input.quantity,
          unitPrice: dish.price,
        },
      });
    }

    await revokePendingConfirmationsForCart(tx, cart.id, userId);

    return loadActiveCartWithDetails(tx, userId);
  });

  return formatCartResponse(updatedCart);
}

export async function updateCartItemQuantity(
  prisma: PrismaClient,
  userId: string,
  cartItemId: string,
  quantity: number,
) {
  const profile = await getUserDietaryProfile(prisma, userId);

  const updatedCart = await prisma.$transaction(async (tx) => {
    const item = await tx.cartItem.findFirst({
      where: {
        id: cartItemId,
        cart: { userId, status: 'ACTIVE' },
      },
      include: {
        dish: { include: { restaurant: true } },
        cart: true,
      },
    });

    if (!item) {
      throw new ApiError(404, 'CART_ITEM_NOT_FOUND', 'Cart item was not found.');
    }
    if (!item.dish.restaurant.isOpen) {
      throw new ApiError(
        409,
        'RESTAURANT_CLOSED',
        `Restaurant "${item.dish.restaurant.name}" (${item.dish.restaurant.id}) is currently closed.`,
      );
    }

    assertDishAllowedForProfile(item.dish, profile);

    await tx.cartItem.update({
      where: { id: item.id },
      data: {
        quantity,
        unitPrice: item.dish.price,
      },
    });

    await revokePendingConfirmationsForCart(tx, item.cartId, userId);

    return loadActiveCartWithDetails(tx, userId);
  });

  return formatCartResponse(updatedCart);
}

export async function removeCartItem(prisma: PrismaClient, userId: string, cartItemId: string) {
  const updatedCart = await prisma.$transaction(async (tx) => {
    const item = await tx.cartItem.findFirst({
      where: {
        id: cartItemId,
        cart: { userId, status: 'ACTIVE' },
      },
    });

    if (!item) {
      throw new ApiError(404, 'CART_ITEM_NOT_FOUND', 'Cart item was not found.');
    }

    await tx.cartItem.delete({ where: { id: item.id } });

    const remaining = await tx.cartItem.count({ where: { cartId: item.cartId } });
    if (remaining === 0) {
      await tx.cart.update({
        where: { id: item.cartId },
        data: { restaurantId: null },
      });
    }

    await revokePendingConfirmationsForCart(tx, item.cartId, userId);

    return loadActiveCartWithDetails(tx, userId);
  });

  return formatCartResponse(updatedCart);
}

export async function clearCart(prisma: PrismaClient, userId: string) {
  await prisma.$transaction(async (tx) => {
    const cart = await tx.cart.findFirst({
      where: { userId, status: 'ACTIVE' },
      select: { id: true },
    });

    if (!cart) {
      return;
    }

    await tx.cartItem.deleteMany({ where: { cartId: cart.id } });
    await tx.cart.update({
      where: { id: cart.id },
      data: { restaurantId: null },
    });
    await revokePendingConfirmationsForCart(tx, cart.id, userId);
  });

  return formatCartResponse(null);
}
