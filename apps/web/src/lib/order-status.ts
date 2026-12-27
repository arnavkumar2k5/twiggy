import type { OrderSimulationInfo, OrderStatus } from './types';

export const ORDER_LIFECYCLE_STEPS: ReadonlyArray<{
  status: OrderStatus;
  label: string;
  description: string;
}> = [
  { status: 'PLACED', label: 'Placed', description: 'Order received by Twiggy Genie' },
  { status: 'ACCEPTED', label: 'Accepted', description: 'Restaurant confirmed your order' },
  { status: 'PREPARING', label: 'Preparing', description: 'Freshly cooking in the kitchen' },
  {
    status: 'OUT_FOR_DELIVERY',
    label: 'Out for delivery',
    description: 'On the way to your address',
  },
  { status: 'DELIVERED', label: 'Delivered', description: 'Order delivered — enjoy your meal!' },
];

export function isTerminalOrderStatus(status: OrderStatus): boolean {
  return status === 'DELIVERED' || status === 'CANCELLED';
}

export function isCancellableOrderStatus(status: OrderStatus): boolean {
  return status === 'PLACED' || status === 'ACCEPTED';
}

export function getOrderStepIndex(status: OrderStatus): number {
  return ORDER_LIFECYCLE_STEPS.findIndex((step) => step.status === status);
}

export function formatOrderStatusLabel(status: OrderStatus): string {
  switch (status) {
    case 'PLACED':
      return 'Placed';
    case 'ACCEPTED':
      return 'Accepted';
    case 'PREPARING':
      return 'Preparing';
    case 'OUT_FOR_DELIVERY':
      return 'Out for delivery';
    case 'DELIVERED':
      return 'Delivered';
    case 'CANCELLED':
      return 'Cancelled';
    case 'CONFIRMED':
      return 'Confirmed';
    case 'PENDING_CONFIRMATION':
      return 'Pending';
  }
}

export function formatInr(amount: number): string {
  return `₹${amount.toLocaleString('en-IN')}`;
}

export interface OrderDeliveryDisplay {
  kind: 'countdown' | 'delivered' | 'cancelled' | 'unavailable';
  label: string;
  remainingMinutes: number | null;
  estimatedTotalMinutes: number | null;
  completedAtIso: string | null;
  isSimulated?: boolean;
}

/**
 * Formats an ISO timestamp in the user's local timezone.
 */
export function formatLocalTimestamp(isoString: string | null | undefined): string | null {
  if (!isoString) return null;
  const parsed = new Date(isoString);
  if (Number.isNaN(parsed.getTime())) return null;
  return parsed.toLocaleString(undefined, {
    hour: 'numeric',
    minute: '2-digit',
    day: 'numeric',
    month: 'short',
  });
}

/**
 * Computes the live estimated-delivery display from persisted order timestamps.
 * Never returns negative remaining minutes and stays accurate across page refreshes.
 */
export function getOrderDeliveryDisplay(
  order: {
    status: OrderStatus;
    estimatedMinutes: number | null;
    simulation?: OrderSimulationInfo;
    timestamps: {
      createdAt: string;
      placedAt?: string | null;
      deliveredAt?: string | null;
      cancelledAt?: string | null;
    };
  },
  nowMs: number = Date.now(),
): OrderDeliveryDisplay {
  const estimatedTotal =
    typeof order.estimatedMinutes === 'number' &&
    Number.isFinite(order.estimatedMinutes) &&
    order.estimatedMinutes >= 0
      ? Math.round(order.estimatedMinutes)
      : null;

  if (order.status === 'DELIVERED') {
    const completedAtIso = order.timestamps.deliveredAt ?? null;
    const formatted = formatLocalTimestamp(completedAtIso);
    return {
      kind: 'delivered',
      label: formatted ? `Delivered successfully · ${formatted}` : 'Delivered successfully',
      remainingMinutes: 0,
      estimatedTotalMinutes: estimatedTotal,
      completedAtIso,
    };
  }

  if (order.status === 'CANCELLED') {
    const completedAtIso = order.timestamps.cancelledAt ?? null;
    const formatted = formatLocalTimestamp(completedAtIso);
    return {
      kind: 'cancelled',
      label: formatted ? `Order cancelled · ${formatted}` : 'Order cancelled',
      remainingMinutes: null,
      estimatedTotalMinutes: estimatedTotal,
      completedAtIso,
    };
  }

  if (order.simulation?.enabled && order.simulation.estimatedDeliveryAt) {
    const simDeliveryMs = Date.parse(order.simulation.estimatedDeliveryAt);
    if (!Number.isNaN(simDeliveryMs)) {
      const remainingMs = Math.max(0, simDeliveryMs - nowMs);
      const remainingMinutes = remainingMs === 0 ? 0 : Math.ceil(remainingMs / 60_000);
      if (remainingMs === 0) {
        return {
          kind: 'countdown',
          label: 'Arriving shortly (simulated delivery)',
          remainingMinutes: 0,
          estimatedTotalMinutes: estimatedTotal,
          completedAtIso: null,
          isSimulated: true,
        };
      }
      if (remainingMs < 60_000) {
        const remainingSeconds = Math.max(1, Math.ceil(remainingMs / 1000));
        return {
          kind: 'countdown',
          label: `Simulated delivery: ~${remainingSeconds}s remaining`,
          remainingMinutes,
          estimatedTotalMinutes: estimatedTotal,
          completedAtIso: null,
          isSimulated: true,
        };
      }
      return {
        kind: 'countdown',
        label: `Simulated delivery: ~${remainingMinutes} min remaining`,
        remainingMinutes,
        estimatedTotalMinutes: estimatedTotal,
        completedAtIso: null,
        isSimulated: true,
      };
    }
  }

  if (estimatedTotal === null) {
    return {
      kind: 'unavailable',
      label: 'Estimated delivery unavailable',
      remainingMinutes: null,
      estimatedTotalMinutes: null,
      completedAtIso: null,
    };
  }

  const anchorIso = order.timestamps.placedAt ?? order.timestamps.createdAt;
  const anchorMs = Date.parse(anchorIso);
  if (Number.isNaN(anchorMs)) {
    return {
      kind: 'countdown',
      label: `Estimated delivery: ~${estimatedTotal} min`,
      remainingMinutes: estimatedTotal,
      estimatedTotalMinutes: estimatedTotal,
      completedAtIso: null,
    };
  }

  const diffMs = anchorMs + estimatedTotal * 60_000 - nowMs;
  const remainingMinutes = diffMs <= 0 ? 0 : Math.ceil(diffMs / 60_000);

  if (remainingMinutes === 0) {
    return {
      kind: 'countdown',
      label: 'Arriving soon',
      remainingMinutes: 0,
      estimatedTotalMinutes: estimatedTotal,
      completedAtIso: null,
    };
  }

  if (order.status === 'PLACED' && remainingMinutes >= estimatedTotal) {
    return {
      kind: 'countdown',
      label: `Estimated delivery: ~${estimatedTotal} min`,
      remainingMinutes: estimatedTotal,
      estimatedTotalMinutes: estimatedTotal,
      completedAtIso: null,
    };
  }

  return {
    kind: 'countdown',
    label: `Estimated delivery: ~${remainingMinutes} min remaining`,
    remainingMinutes,
    estimatedTotalMinutes: estimatedTotal,
    completedAtIso: null,
  };
}
