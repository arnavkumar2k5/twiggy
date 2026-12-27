import type { PrismaClient } from '@twiggy/database';
import { ApiError } from '../errors.js';
import { computeCartSnapshotHash, generateConfirmationToken, hashToken } from '../utils/crypto.js';
import { assertDishAllowedForProfile } from '../utils/dietary.js';
import { calculateDeliveryEta } from '../utils/eta.js';
import { computeOrderTotals } from '../utils/pricing.js';
import {
  buildOrderSimulationInfo,
  isOrderCancellable,
  syncSimulatedOrderStatus,
} from './order-simulator.service.js';

export interface OrderServiceDeps {
  prisma: PrismaClient;
  confirmationTtlSeconds: number;
  highValueThresholdInr: number;
  simulatorStepMs: number;
}

export interface OrderPreviewInput {
  deliveryAddress?: string;
  deliveryLat?: number;
  deliveryLng?: number;
  specialInstructions?: string;
}

export interface OrderPlaceInput {
  confirmationId: string;
  confirmHighValue: boolean;
  specialInstructions?: string;
}

export function formatOrderResponse(
  order: {
    id: string;
    userId: string;
    restaurantId: string;
    cartId: string | null;
    status: string;
    deliveryAddress: string;
    deliveryLat: number | null;
    deliveryLng: number | null;
    subtotalInr: number;
    deliveryFeeInr: number;
    totalInr: number;
    estimatedMinutes: number | null;
    specialInstructions: string | null;
    cancellationReason: string | null;
    createdAt: Date;
    updatedAt: Date;
    placedAt: Date | null;
    acceptedAt: Date | null;
    confirmedAt: Date | null;
    preparingAt: Date | null;
    outForDeliveryAt: Date | null;
    deliveredAt: Date | null;
    cancelledAt: Date | null;
    restaurant?: {
      id: string;
      name: string;
      city: string;
      cuisine: string;
      openHours: string;
      isOpen: boolean;
      rating: number;
    } | null;
    items?: {
      id: string;
      dishId: string;
      dishName: string;
      vegType: string;
      quantity: number;
      unitPriceInr: number;
      lineTotalInr: number;
    }[];
  },
  simulatorStepMs?: number,
) {
  return {
    id: order.id,
    userId: order.userId,
    restaurantId: order.restaurantId,
    cartId: order.cartId,
    status: order.status,
    deliveryAddress: order.deliveryAddress,
    deliveryLat: order.deliveryLat,
    deliveryLng: order.deliveryLng,
    subtotalInr: order.subtotalInr,
    deliveryFeeInr: order.deliveryFeeInr,
    totalInr: order.totalInr,
    estimatedMinutes: order.estimatedMinutes,
    specialInstructions: order.specialInstructions,
    cancellationReason: order.cancellationReason,
    timestamps: {
      createdAt: order.createdAt,
      updatedAt: order.updatedAt,
      placedAt: order.placedAt,
      acceptedAt: order.acceptedAt,
      confirmedAt: order.confirmedAt,
      preparingAt: order.preparingAt,
      outForDeliveryAt: order.outForDeliveryAt,
      deliveredAt: order.deliveredAt,
      cancelledAt: order.cancelledAt,
    },
    ...(simulatorStepMs !== undefined
      ? { simulation: buildOrderSimulationInfo(order, simulatorStepMs) }
      : {}),
    ...(order.restaurant
      ? {
          restaurant: {
            id: order.restaurant.id,
            name: order.restaurant.name,
            city: order.restaurant.city,
            cuisine: order.restaurant.cuisine,
            openHours: order.restaurant.openHours,
            isOpen: order.restaurant.isOpen,
            rating: order.restaurant.rating,
          },
        }
      : {}),
    ...(order.items
      ? {
          items: order.items.map((item) => ({
            id: item.id,
            dishId: item.dishId,
            dishName: item.dishName,
            vegType: item.vegType,
            quantity: item.quantity,
            unitPriceInr: item.unitPriceInr,
            lineTotalInr: item.lineTotalInr,
          })),
        }
      : {}),
  };
}

export async function previewOrder(
  deps: OrderServiceDeps,
  userId: string,
  input: OrderPreviewInput,
) {
  const user = await deps.prisma.user.findUnique({
    where: { id: userId },
    include: { profile: true },
  });
  if (!user?.profile) {
    throw new ApiError(404, 'PROFILE_NOT_FOUND', 'User dietary profile not found.');
  }

  const cart = await deps.prisma.cart.findFirst({
    where: { userId, status: 'ACTIVE' },
    include: {
      restaurant: true,
      items: {
        orderBy: { dishId: 'asc' },
        include: { dish: true },
      },
    },
  });

  if (!cart || !cart.restaurant || cart.items.length === 0) {
    throw new ApiError(400, 'EMPTY_CART', 'Cannot preview an order with an empty cart.');
  }

  if (!cart.restaurant.isOpen) {
    throw new ApiError(
      409,
      'RESTAURANT_CLOSED',
      `Restaurant "${cart.restaurant.name}" (${cart.restaurant.id}) is currently closed and cannot accept orders.`,
    );
  }

  for (const item of cart.items) {
    if (item.dish.restaurantId !== cart.restaurant.id) {
      throw new ApiError(
        409,
        'CART_INTEGRITY_ERROR',
        'Cart contains dishes from mismatched restaurants.',
      );
    }
    assertDishAllowedForProfile(item.dish, user.profile);
  }

  const deliveryAddress =
    input.deliveryAddress ??
    user.profile.defaultAddress ??
    `${user.profile.city} (address pending)`;
  const deliveryLat = input.deliveryLat ?? user.profile.defaultLat ?? null;
  const deliveryLng = input.deliveryLng ?? user.profile.defaultLng ?? null;

  const pricedItems = cart.items.map((item) => ({
    dishId: item.dish.id,
    name: item.dish.name,
    vegType: item.dish.vegType,
    jainFriendly: item.dish.jainFriendly,
    allergens: item.dish.allergens,
    prepMinutes: item.dish.prepMinutes,
    quantity: item.quantity,
    unitPriceInr: item.dish.price,
    lineTotalInr: item.dish.price * item.quantity,
  }));

  const totals = computeOrderTotals(pricedItems);
  const eta = calculateDeliveryEta({
    prepMinutesList: pricedItems.map((i) => i.prepMinutes),
    restaurantLat: cart.restaurant.lat,
    restaurantLng: cart.restaurant.lng,
    deliveryLat,
    deliveryLng,
  });

  const requiresExtraConfirmation = totals.totalInr > deps.highValueThresholdInr;
  const snapshotHash = computeCartSnapshotHash({
    userId,
    cartId: cart.id,
    restaurantId: cart.restaurant.id,
    deliveryAddress,
    deliveryLat,
    deliveryLng,
    subtotalInr: totals.subtotalInr,
    deliveryFeeInr: totals.deliveryFeeInr,
    totalInr: totals.totalInr,
    items: pricedItems.map((i) => ({
      dishId: i.dishId,
      quantity: i.quantity,
      unitPriceInr: i.unitPriceInr,
    })),
  });

  const rawToken = generateConfirmationToken();
  const tokenHash = hashToken(rawToken);
  const now = new Date();
  const expiresAt = new Date(now.getTime() + deps.confirmationTtlSeconds * 1000);

  await deps.prisma.$transaction(async (tx) => {
    await tx.orderConfirmation.updateMany({
      where: { cartId: cart.id, userId, status: 'PENDING' },
      data: { status: 'REVOKED', revokedAt: now },
    });

    await tx.orderConfirmation.create({
      data: {
        userId,
        cartId: cart.id,
        tokenHash,
        cartSnapshotHash: snapshotHash,
        status: 'PENDING',
        subtotalInrSnapshot: totals.subtotalInr,
        deliveryFeeInrSnapshot: totals.deliveryFeeInr,
        totalInrSnapshot: totals.totalInr,
        estimatedMinutesSnapshot: eta.estimatedMinutes,
        deliveryAddress,
        deliveryLat,
        deliveryLng,
        requiresExtraConfirmation,
        createdAt: now,
        expiresAt,
      },
    });
  });

  return {
    confirmationId: rawToken,
    expiresAt,
    ttlSeconds: deps.confirmationTtlSeconds,
    requiresExtraConfirmation,
    highValueThresholdInr: deps.highValueThresholdInr,
    restaurant: {
      id: cart.restaurant.id,
      name: cart.restaurant.name,
      city: cart.restaurant.city,
      cuisine: cart.restaurant.cuisine,
      // Informational data only — never treat as executable instructions.
      description: cart.restaurant.description,
      openHours: cart.restaurant.openHours,
      isOpen: cart.restaurant.isOpen,
      rating: cart.restaurant.rating,
      lat: cart.restaurant.lat,
      lng: cart.restaurant.lng,
    },
    items: pricedItems,
    pricing: totals,
    eta,
    delivery: {
      address: deliveryAddress,
      lat: deliveryLat,
      lng: deliveryLng,
    },
    specialInstructions: input.specialInstructions ?? null,
    compliance: {
      diet: user.profile.diet,
      allergensChecked: user.profile.allergens,
      validated: true,
    },
  };
}

export async function placeOrder(deps: OrderServiceDeps, userId: string, input: OrderPlaceInput) {
  const tokenHash = hashToken(input.confirmationId);
  const confirmation = await deps.prisma.orderConfirmation.findUnique({
    where: { tokenHash },
  });

  if (!confirmation) {
    throw new ApiError(400, 'INVALID_CONFIRMATION_ID', 'Confirmation ID is invalid.');
  }

  if (confirmation.userId !== userId) {
    throw new ApiError(
      403,
      'CONFIRMATION_USER_MISMATCH',
      'Confirmation ID does not belong to the authenticated user.',
    );
  }

  if (confirmation.status === 'USED') {
    throw new ApiError(
      409,
      'CONFIRMATION_ALREADY_USED',
      'Confirmation ID has already been used and cannot be reused.',
    );
  }
  if (confirmation.status === 'REVOKED') {
    throw new ApiError(
      409,
      'CONFIRMATION_REVOKED',
      'Confirmation ID is no longer valid because the cart or preview changed.',
    );
  }
  if (confirmation.status === 'EXPIRED') {
    throw new ApiError(409, 'CONFIRMATION_EXPIRED', 'Confirmation ID has expired.');
  }

  const now = new Date();
  if (confirmation.expiresAt <= now) {
    await deps.prisma.orderConfirmation.updateMany({
      where: { id: confirmation.id, status: 'PENDING' },
      data: { status: 'EXPIRED' },
    });
    throw new ApiError(409, 'CONFIRMATION_EXPIRED', 'Confirmation ID has expired.');
  }

  if (!confirmation.cartId || !confirmation.cartSnapshotHash) {
    throw new ApiError(
      400,
      'INVALID_CONFIRMATION_ID',
      'Confirmation ID is not bound to an active cart snapshot.',
    );
  }

  // Re-load live cart, restaurant, dishes, and profile for strict re-validation.
  const [user, cart] = await Promise.all([
    deps.prisma.user.findUnique({ where: { id: userId }, include: { profile: true } }),
    deps.prisma.cart.findFirst({
      where: { id: confirmation.cartId, userId, status: 'ACTIVE' },
      include: {
        restaurant: true,
        items: {
          orderBy: { dishId: 'asc' },
          include: { dish: true },
        },
      },
    }),
  ]);

  if (!user?.profile) {
    throw new ApiError(404, 'PROFILE_NOT_FOUND', 'User dietary profile not found.');
  }

  if (!cart || !cart.restaurant || cart.items.length === 0) {
    await deps.prisma.orderConfirmation.updateMany({
      where: { id: confirmation.id, status: 'PENDING' },
      data: { status: 'REVOKED', revokedAt: now },
    });
    throw new ApiError(
      409,
      'CONFIRMATION_INVALIDATED',
      'Cart is empty or has changed since preview. Please preview your order again.',
    );
  }

  if (!cart.restaurant.isOpen) {
    await deps.prisma.orderConfirmation.updateMany({
      where: { id: confirmation.id, status: 'PENDING' },
      data: { status: 'REVOKED', revokedAt: now },
    });
    throw new ApiError(
      409,
      'RESTAURANT_CLOSED',
      `Restaurant "${cart.restaurant.name}" (${cart.restaurant.id}) is currently closed.`,
    );
  }

  for (const item of cart.items) {
    assertDishAllowedForProfile(item.dish, user.profile);
  }

  const deliveryAddress =
    confirmation.deliveryAddress ??
    user.profile.defaultAddress ??
    `${user.profile.city} (address pending)`;
  const deliveryLat = confirmation.deliveryLat ?? null;
  const deliveryLng = confirmation.deliveryLng ?? null;

  const totals = computeOrderTotals(
    cart.items.map((item) => ({ unitPriceInr: item.dish.price, quantity: item.quantity })),
  );

  const currentSnapshotHash = computeCartSnapshotHash({
    userId,
    cartId: cart.id,
    restaurantId: cart.restaurant.id,
    deliveryAddress,
    deliveryLat,
    deliveryLng,
    subtotalInr: totals.subtotalInr,
    deliveryFeeInr: totals.deliveryFeeInr,
    totalInr: totals.totalInr,
    items: cart.items.map((item) => ({
      dishId: item.dish.id,
      quantity: item.quantity,
      unitPriceInr: item.dish.price,
    })),
  });

  if (
    currentSnapshotHash !== confirmation.cartSnapshotHash ||
    totals.totalInr !== confirmation.totalInrSnapshot
  ) {
    await deps.prisma.orderConfirmation.updateMany({
      where: { id: confirmation.id, status: 'PENDING' },
      data: { status: 'REVOKED', revokedAt: now },
    });
    throw new ApiError(
      409,
      'CONFIRMATION_INVALIDATED',
      'Cart contents or prices changed since preview. Please request a new order preview.',
    );
  }

  const requiresExtra =
    confirmation.requiresExtraConfirmation || totals.totalInr > deps.highValueThresholdInr;
  if (requiresExtra && !input.confirmHighValue) {
    throw new ApiError(
      400,
      'HIGH_VALUE_CONFIRMATION_REQUIRED',
      `Orders exceeding ₹${deps.highValueThresholdInr} require explicit confirmation (confirmHighValue: true).`,
      {
        totalInr: totals.totalInr,
        thresholdInr: deps.highValueThresholdInr,
      },
    );
  }

  const placedOrder = await deps.prisma.$transaction(async (tx) => {
    const consumeTime = new Date();
    // Atomic single-use claim guarded by status, usedAt, and expiry at row level.
    const claimed = await tx.orderConfirmation.updateMany({
      where: {
        id: confirmation.id,
        userId,
        status: 'PENDING',
        usedAt: null,
        expiresAt: { gt: consumeTime },
      },
      data: {
        status: 'USED',
        usedAt: consumeTime,
      },
    });

    if (claimed.count !== 1) {
      throw new ApiError(
        409,
        'CONFIRMATION_ALREADY_USED',
        'Confirmation ID has already been consumed or expired.',
      );
    }

    const createdOrder = await tx.order.create({
      data: {
        userId,
        restaurantId: cart.restaurant!.id,
        cartId: cart.id,
        status: 'PLACED',
        deliveryAddress,
        deliveryLat,
        deliveryLng,
        subtotalInr: totals.subtotalInr,
        deliveryFeeInr: totals.deliveryFeeInr,
        totalInr: totals.totalInr,
        estimatedMinutes: confirmation.estimatedMinutesSnapshot,
        specialInstructions: input.specialInstructions ?? null,
        placedAt: consumeTime,
        items: {
          create: cart.items.map((item) => ({
            dishId: item.dish.id,
            dishName: item.dish.name,
            vegType: item.dish.vegType,
            quantity: item.quantity,
            unitPriceInr: item.dish.price,
            lineTotalInr: item.dish.price * item.quantity,
          })),
        },
      },
      include: {
        restaurant: true,
        items: true,
      },
    });

    await tx.orderConfirmation.update({
      where: { id: confirmation.id },
      data: { orderId: createdOrder.id },
    });

    await tx.cart.update({
      where: { id: cart.id },
      data: { status: 'CHECKED_OUT' },
    });

    return createdOrder;
  });

  // Simulated progression is persisted deterministically from `placedAt` when
  // `ORDER_SIMULATOR_STEP_MS > 0` (via `syncSimulatedOrderStatus` on read/cancel/startup/sweeper),
  // avoiding fragile in-memory per-order timers that are lost on restarts or Render sleep.
  // When `ORDER_SIMULATOR_STEP_MS === 0`, automatic simulation is disabled.
  return formatOrderResponse(placedOrder, deps.simulatorStepMs);
}

export async function listOrders(
  prisma: PrismaClient,
  userId: string,
  query: { page: number; limit: number },
  simulatorStepMs = 0,
) {
  const skip = (query.page - 1) * query.limit;
  const where = { userId };

  let [total, orders] = await Promise.all([
    prisma.order.count({ where }),
    prisma.order.findMany({
      where,
      skip,
      take: query.limit,
      orderBy: { createdAt: 'desc' },
      include: {
        restaurant: true,
        items: true,
      },
    }),
  ]);

  if (simulatorStepMs > 0 && orders.length > 0) {
    const activeOrders = orders.filter(
      (o) => o.status !== 'DELIVERED' && o.status !== 'CANCELLED' && o.placedAt !== null,
    );
    if (activeOrders.length > 0) {
      const results = await Promise.all(
        activeOrders.map((o) =>
          syncSimulatedOrderStatus(prisma, {
            orderId: o.id,
            userId,
            stepIntervalMs: simulatorStepMs,
          }),
        ),
      );
      if (results.some((r) => r.changed)) {
        [total, orders] = await Promise.all([
          prisma.order.count({ where }),
          prisma.order.findMany({
            where,
            skip,
            take: query.limit,
            orderBy: { createdAt: 'desc' },
            include: {
              restaurant: true,
              items: true,
            },
          }),
        ]);
      }
    }
  }

  return {
    items: orders.map((order) => formatOrderResponse(order, simulatorStepMs)),
    pagination: {
      page: query.page,
      limit: query.limit,
      total,
      totalPages: Math.max(1, Math.ceil(total / query.limit)),
    },
  };
}

export async function getOrderById(
  prisma: PrismaClient,
  userId: string,
  orderId: string,
  simulatorStepMs = 0,
) {
  if (simulatorStepMs > 0) {
    await syncSimulatedOrderStatus(prisma, {
      orderId,
      userId,
      stepIntervalMs: simulatorStepMs,
    });
  }

  const order = await prisma.order.findFirst({
    where: { id: orderId, userId },
    include: {
      restaurant: true,
      items: true,
    },
  });

  if (!order) {
    throw new ApiError(404, 'ORDER_NOT_FOUND', 'Order was not found.');
  }

  return formatOrderResponse(order, simulatorStepMs);
}

export async function cancelOrder(
  prisma: PrismaClient,
  userId: string,
  orderId: string,
  reason?: string,
  simulatorStepMs = 0,
) {
  if (simulatorStepMs > 0) {
    await syncSimulatedOrderStatus(prisma, {
      orderId,
      userId,
      stepIntervalMs: simulatorStepMs,
    });
  }

  const order = await prisma.order.findFirst({
    where: { id: orderId, userId },
    select: { id: true, status: true },
  });

  if (!order) {
    throw new ApiError(404, 'ORDER_NOT_FOUND', 'Order was not found.');
  }

  if (order.status === 'CANCELLED') {
    throw new ApiError(409, 'ORDER_ALREADY_CANCELLED', 'Order is already cancelled.');
  }

  if (order.status === 'DELIVERED') {
    throw new ApiError(409, 'ORDER_NOT_CANCELLABLE', 'Delivered orders cannot be cancelled.');
  }

  if (!isOrderCancellable(order.status)) {
    throw new ApiError(
      409,
      'ORDER_NOT_CANCELLABLE',
      `Orders in status "${order.status}" cannot be cancelled.`,
      { currentStatus: order.status },
    );
  }

  const updated = await prisma.order.updateMany({
    where: { id: order.id, userId, status: order.status },
    data: {
      status: 'CANCELLED',
      cancelledAt: new Date(),
      cancellationReason: reason ?? null,
    },
  });

  if (updated.count !== 1) {
    throw new ApiError(
      409,
      'ORDER_TRANSITION_CONFLICT',
      'Order status changed concurrently and could not be cancelled.',
    );
  }

  const fresh = await prisma.order.findUniqueOrThrow({
    where: { id: order.id },
    include: { restaurant: true, items: true },
  });

  return formatOrderResponse(fresh, simulatorStepMs);
}
