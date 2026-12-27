import type { OrderStatus, PrismaClient } from '@twiggy/database';
import {
  CANCELLABLE_ORDER_STATUSES,
  ORDER_ALLOWED_TRANSITIONS,
  ORDER_LIFECYCLE_STATUSES,
} from '@twiggy/shared';
import { ApiError } from '../errors.js';

export type ManagedOrderStatus = keyof typeof ORDER_ALLOWED_TRANSITIONS;

const TIMESTAMP_FIELD_BY_STATUS: Partial<Record<OrderStatus, string>> = {
  PLACED: 'placedAt',
  ACCEPTED: 'acceptedAt',
  PREPARING: 'preparingAt',
  OUT_FOR_DELIVERY: 'outForDeliveryAt',
  DELIVERED: 'deliveredAt',
  CANCELLED: 'cancelledAt',
};

export function getAllowedNextStatuses(current: OrderStatus): readonly OrderStatus[] {
  return ORDER_ALLOWED_TRANSITIONS[current] ?? [];
}

export function isValidOrderTransition(from: OrderStatus, to: OrderStatus): boolean {
  const allowed = getAllowedNextStatuses(from);
  return allowed.includes(to);
}

export function getNextLinearStatus(current: OrderStatus): OrderStatus | null {
  const idx = (ORDER_LIFECYCLE_STATUSES as readonly string[]).indexOf(current);
  if (idx === -1 || idx >= ORDER_LIFECYCLE_STATUSES.length - 1) {
    return null;
  }
  return ORDER_LIFECYCLE_STATUSES[idx + 1] ?? null;
}

export function isOrderCancellable(status: OrderStatus): boolean {
  return (CANCELLABLE_ORDER_STATUSES as readonly string[]).includes(status);
}

export async function advanceOrderStatus(
  prisma: PrismaClient,
  options: {
    orderId: string;
    userId?: string;
    targetStatus?: OrderStatus;
  },
) {
  const order = await prisma.order.findFirst({
    where: {
      id: options.orderId,
      ...(options.userId ? { userId: options.userId } : {}),
    },
    include: {
      restaurant: true,
      items: true,
    },
  });

  if (!order) {
    throw new ApiError(404, 'ORDER_NOT_FOUND', 'Order was not found.');
  }

  const nextStatus = options.targetStatus ?? getNextLinearStatus(order.status);
  if (!nextStatus) {
    throw new ApiError(
      409,
      'ORDER_ALREADY_TERMINAL',
      `Order is already in terminal status "${order.status}" and cannot be advanced.`,
      { currentStatus: order.status },
    );
  }

  if (!isValidOrderTransition(order.status, nextStatus)) {
    throw new ApiError(
      409,
      'INVALID_ORDER_TRANSITION',
      `Invalid order transition from "${order.status}" to "${nextStatus}".`,
      {
        currentStatus: order.status,
        targetStatus: nextStatus,
        allowedTransitions: getAllowedNextStatuses(order.status),
      },
    );
  }

  const now = new Date();
  const timestampField = TIMESTAMP_FIELD_BY_STATUS[nextStatus];

  const updateData: Record<string, unknown> = { status: nextStatus };
  if (timestampField) {
    updateData[timestampField] = now;
  }

  const updated = await prisma.order.updateMany({
    where: {
      id: order.id,
      status: order.status,
    },
    data: updateData,
  });

  if (updated.count !== 1) {
    throw new ApiError(
      409,
      'ORDER_TRANSITION_CONFLICT',
      'Order status changed concurrently. Please retry.',
    );
  }

  return prisma.order.findUniqueOrThrow({
    where: { id: order.id },
    include: {
      restaurant: true,
      items: true,
    },
  });
}

export interface SimulatorHandle {
  stop: () => void;
}

/**
 * Configurable timer-based order status simulator.
 * Advances an order through PLACED -> ACCEPTED -> PREPARING -> OUT_FOR_DELIVERY -> DELIVERED
 * and stops automatically upon reaching a terminal state or cancellation.
 */
export function startOrderSimulator(options: {
  prisma: PrismaClient;
  orderId: string;
  stepIntervalMs: number;
}): SimulatorHandle {
  if (options.stepIntervalMs <= 0) {
    return { stop: () => undefined };
  }

  let stopped = false;
  const timer = setInterval(() => {
    if (stopped) return;
    void advanceOrderStatus(options.prisma, { orderId: options.orderId })
      .then((order) => {
        if (order.status === 'DELIVERED' || order.status === 'CANCELLED') {
          stopped = true;
          clearInterval(timer);
        }
      })
      .catch(() => {
        stopped = true;
        clearInterval(timer);
      });
  }, options.stepIntervalMs);

  timer.unref();

  return {
    stop: () => {
      stopped = true;
      clearInterval(timer);
    },
  };
}
