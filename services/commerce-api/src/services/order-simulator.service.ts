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

export interface SyncSimulatedOrderResult {
  changed: boolean;
  status: OrderStatus | null;
}

export interface OrderSimulationInfo {
  enabled: boolean;
  stepIntervalMs: number;
  nextStatus: OrderStatus | null;
  nextStatusAt: string | null;
  estimatedDeliveryAt: string | null;
}

/**
 * Derives the persisted simulated delivery schedule for an order response so the
 * frontend can show a stage-accurate countdown instead of a misleading fixed route ETA.
 */
export function buildOrderSimulationInfo(
  order: {
    status: OrderStatus | string;
    placedAt: Date | null;
    cancelledAt: Date | null;
  },
  stepIntervalMs: number,
): OrderSimulationInfo {
  if (stepIntervalMs <= 0) {
    return {
      enabled: false,
      stepIntervalMs: 0,
      nextStatus: null,
      nextStatusAt: null,
      estimatedDeliveryAt: null,
    };
  }

  const currentIdx = (ORDER_LIFECYCLE_STATUSES as readonly string[]).indexOf(order.status);
  const isTerminal =
    order.status === 'DELIVERED' ||
    order.status === 'CANCELLED' ||
    order.cancelledAt !== null ||
    currentIdx === -1 ||
    currentIdx >= ORDER_LIFECYCLE_STATUSES.length - 1;

  if (isTerminal || !order.placedAt) {
    return {
      enabled: true,
      stepIntervalMs,
      nextStatus: null,
      nextStatusAt: null,
      estimatedDeliveryAt: null,
    };
  }

  const nextStatus = ORDER_LIFECYCLE_STATUSES[currentIdx + 1] ?? null;
  const nextStatusAt = nextStatus
    ? new Date(order.placedAt.getTime() + (currentIdx + 1) * stepIntervalMs).toISOString()
    : null;
  const totalSteps = ORDER_LIFECYCLE_STATUSES.length - 1;
  const estimatedDeliveryAt = new Date(
    order.placedAt.getTime() + totalSteps * stepIntervalMs,
  ).toISOString();

  return {
    enabled: true,
    stepIntervalMs,
    nextStatus,
    nextStatusAt,
    estimatedDeliveryAt,
  };
}

const ACTIVE_SIMULATION_STATUSES: readonly OrderStatus[] = [
  'PLACED',
  'ACCEPTED',
  'PREPARING',
  'OUT_FOR_DELIVERY',
];

/**
 * Advances an active order deterministically based on elapsed time since `placedAt`.
 *
 * Configuration contract for `stepIntervalMs` (`ORDER_SIMULATOR_STEP_MS`):
 * - `0` (or negative): Automatic simulation is DISABLED. Orders stay at `PLACED`
 *   until manually advanced via `POST /api/orders/:id/advance` or cancelled.
 * - `> 0`: Each lifecycle step advances once every `stepIntervalMs` milliseconds:
 *   PLACED (0) -> ACCEPTED (1x) -> PREPARING (2x) -> OUT_FOR_DELIVERY (3x) -> DELIVERED (4x).
 *
 * Safe across restarts, sleeps, and concurrent requests:
 * - Persists missing intermediate timestamps monotonically (`<= now`).
 * - Uses conditional `updateMany` guarded by exact `status` and `cancelledAt: null`
 *   so each transition happens exactly once and cancelled orders never progress.
 */
export async function syncSimulatedOrderStatus(
  prisma: PrismaClient,
  options: {
    orderId: string;
    userId?: string;
    stepIntervalMs: number;
    now?: Date;
  },
): Promise<SyncSimulatedOrderResult> {
  if (options.stepIntervalMs <= 0) {
    return { changed: false, status: null };
  }

  const order = await prisma.order.findFirst({
    where: {
      id: options.orderId,
      ...(options.userId ? { userId: options.userId } : {}),
    },
    select: {
      id: true,
      status: true,
      placedAt: true,
      acceptedAt: true,
      preparingAt: true,
      outForDeliveryAt: true,
      deliveredAt: true,
      cancelledAt: true,
    },
  });

  if (!order) {
    return { changed: false, status: null };
  }

  if (
    order.status === 'CANCELLED' ||
    order.status === 'DELIVERED' ||
    order.cancelledAt !== null ||
    !order.placedAt
  ) {
    return { changed: false, status: order.status };
  }

  const currentIdx = (ORDER_LIFECYCLE_STATUSES as readonly string[]).indexOf(order.status);
  if (currentIdx === -1 || currentIdx >= ORDER_LIFECYCLE_STATUSES.length - 1) {
    return { changed: false, status: order.status };
  }

  const now = options.now ?? new Date();
  const elapsedMs = Math.max(0, now.getTime() - order.placedAt.getTime());
  const targetIdx = Math.min(
    ORDER_LIFECYCLE_STATUSES.length - 1,
    Math.floor(elapsedMs / options.stepIntervalMs),
  );

  if (targetIdx <= currentIdx) {
    return { changed: false, status: order.status };
  }

  const targetStatus = ORDER_LIFECYCLE_STATUSES[targetIdx]!;
  const updateData: Record<string, unknown> = { status: targetStatus };

  for (let idx = currentIdx + 1; idx <= targetIdx; idx++) {
    const stageStatus = ORDER_LIFECYCLE_STATUSES[idx]!;
    const tsField = TIMESTAMP_FIELD_BY_STATUS[stageStatus] as keyof typeof order | undefined;
    if (!tsField || order[tsField] !== null) {
      continue;
    }
    const scheduledTime = Math.min(
      now.getTime(),
      order.placedAt.getTime() + idx * options.stepIntervalMs,
    );
    updateData[tsField] = new Date(scheduledTime);
  }

  const updated = await prisma.order.updateMany({
    where: {
      id: order.id,
      status: order.status,
      cancelledAt: null,
    },
    data: updateData,
  });

  return {
    changed: updated.count === 1,
    status: updated.count === 1 ? targetStatus : order.status,
  };
}

/**
 * Catches up all currently active (non-cancelled, non-delivered) orders on process startup
 * so orders placed before a restart or Render sleep immediately persist due transitions.
 */
export async function syncAllActiveSimulatedOrders(
  prisma: PrismaClient,
  stepIntervalMs: number,
  now: Date = new Date(),
): Promise<{ checked: number; advanced: number }> {
  if (stepIntervalMs <= 0) {
    return { checked: 0, advanced: 0 };
  }

  const activeOrders = await prisma.order.findMany({
    where: {
      status: { in: [...ACTIVE_SIMULATION_STATUSES] },
      cancelledAt: null,
      placedAt: { not: null },
    },
    select: { id: true },
  });

  let advanced = 0;
  for (const order of activeOrders) {
    const result = await syncSimulatedOrderStatus(prisma, {
      orderId: order.id,
      stepIntervalMs,
      now,
    });
    if (result.changed) {
      advanced++;
    }
  }

  return { checked: activeOrders.length, advanced };
}

/**
 * Runs a single process-wide background sweeper that persists due order status
 * transitions in PostgreSQL even when no client is actively polling.
 * Uses an in-flight guard so ticks never overlap and never creates per-order timers.
 */
export function startOrderSimulatorSweeper(options: {
  prisma: PrismaClient;
  stepIntervalMs: number;
  pollIntervalMs?: number;
  onError?: (error: unknown) => void;
}): SimulatorHandle {
  if (options.stepIntervalMs <= 0) {
    return { stop: () => undefined };
  }

  const intervalMs = Math.max(
    100,
    options.pollIntervalMs ?? Math.min(options.stepIntervalMs, 5_000),
  );
  let stopped = false;
  let inFlight = false;

  const tick = () => {
    if (stopped || inFlight) return;
    inFlight = true;
    void syncAllActiveSimulatedOrders(options.prisma, options.stepIntervalMs)
      .catch((error) => {
        options.onError?.(error);
      })
      .finally(() => {
        inFlight = false;
      });
  };

  const timer = setInterval(tick, intervalMs);
  timer.unref();

  return {
    stop: () => {
      stopped = true;
      clearInterval(timer);
    },
  };
}

/**
 * Optional in-process timer-based simulator helper retained for compatibility.
 * Production deployments should rely on `syncSimulatedOrderStatus` + `syncAllActiveSimulatedOrders`
 * driven by `placedAt` in PostgreSQL so progress survives restarts and Render sleep.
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
    void syncSimulatedOrderStatus(options.prisma, {
      orderId: options.orderId,
      stepIntervalMs: options.stepIntervalMs,
    })
      .then((result) => {
        if (result.status === 'DELIVERED' || result.status === 'CANCELLED' || !result.status) {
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
