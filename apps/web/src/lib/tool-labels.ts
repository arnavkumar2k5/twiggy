export interface ToolDisplayMeta {
  label: string;
  runningLabel: string;
  doneLabel: string;
}

export const TOOL_DISPLAY_MAP: Record<string, ToolDisplayMeta> = {
  search_restaurants: {
    label: 'Search restaurants',
    runningLabel: 'Searching restaurants...',
    doneLabel: 'Found matching restaurants',
  },
  get_menu: {
    label: 'Load menu',
    runningLabel: 'Loading menu...',
    doneLabel: 'Menu loaded',
  },
  add_to_cart: {
    label: 'Add to cart',
    runningLabel: 'Adding item to cart...',
    doneLabel: 'Item added to cart',
  },
  view_cart: {
    label: 'View cart',
    runningLabel: 'Checking your cart...',
    doneLabel: 'Cart loaded',
  },
  preview_order: {
    label: 'Preview order',
    runningLabel: 'Preparing order preview...',
    doneLabel: 'Order preview ready',
  },
  place_order: {
    label: 'Place order',
    runningLabel: 'Placing your order...',
    doneLabel: 'Order placed',
  },
  track_order: {
    label: 'Track order',
    runningLabel: 'Fetching order status...',
    doneLabel: 'Order status updated',
  },
  cancel_order: {
    label: 'Cancel order',
    runningLabel: 'Cancelling order...',
    doneLabel: 'Order cancelled',
  },
};

export const CART_MUTATING_TOOLS = new Set(['add_to_cart', 'place_order']);
export const ORDER_MUTATING_TOOLS = new Set(['place_order', 'cancel_order']);

export interface ToolOrderEventLike {
  toolName?: unknown;
  status?: unknown;
  resultSummary?: unknown;
}

const ORDER_SUMMARY_PATTERN = /^Order\s+([a-z0-9][a-z0-9_-]*)\s+status:\s*([A-Z_]+)\b/i;

function parseOrderSummary(
  event: ToolOrderEventLike | null | undefined,
): { orderId: string; status: string } | null {
  if (!event || typeof event !== 'object') return null;
  if (typeof event.resultSummary !== 'string') return null;

  const match = ORDER_SUMMARY_PATTERN.exec(event.resultSummary.trim());
  if (!match?.[1] || !match[2]) return null;

  const orderId = match[1].trim();
  const status = match[2].toUpperCase();
  if (!orderId || !status) return null;

  return { orderId, status };
}

/**
 * Extracts a successfully placed order ID from a place_order tool_end event or trace.
 * Returns null for other tools, failed runs, malformed summaries, or cancelled/unknown statuses.
 */
export function extractPlacedOrderId(event: ToolOrderEventLike | null | undefined): string | null {
  if (!event || typeof event !== 'object') return null;
  if (event.toolName !== 'place_order' || event.status !== 'success') return null;

  const parsed = parseOrderSummary(event);
  if (!parsed) return null;
  if (parsed.status === 'CANCELLED' || parsed.status === 'UNKNOWN' || parsed.status === 'FAILED') {
    return null;
  }

  return parsed.orderId;
}

/**
 * Extracts an order ID cancelled by a successful cancel_order tool_end event or trace.
 */
export function extractCancelledOrderId(
  event: ToolOrderEventLike | null | undefined,
): string | null {
  if (!event || typeof event !== 'object') return null;
  if (event.toolName !== 'cancel_order' || event.status !== 'success') return null;

  const parsed = parseOrderSummary(event);
  if (!parsed || parsed.status !== 'CANCELLED') return null;

  return parsed.orderId;
}

/**
 * Appends a placed order ID without introducing duplicate cards on replayed events.
 */
export function appendUniqueOrderId(existing: readonly string[], orderId: string | null): string[] {
  if (!orderId || existing.includes(orderId)) {
    return existing as string[];
  }
  return [...existing, orderId];
}

/**
 * Removes an order ID from the placed-order list (e.g. after cancellation).
 */
export function removeOrderId(existing: readonly string[], orderId: string | null): string[] {
  if (!orderId || !existing.includes(orderId)) {
    return existing as string[];
  }
  return existing.filter((id) => id !== orderId);
}

/**
 * Returns a pending-confirmation summary only if it is marked required and unexpired.
 */
export function normalizeActivePendingConfirmation<
  T extends { required?: boolean; expiresAt?: string | null },
>(summary: T | null | undefined, nowMs: number = Date.now()): T | null {
  if (!summary || summary.required !== true) return null;
  if (summary.expiresAt) {
    const expiresMs = Date.parse(summary.expiresAt);
    if (Number.isNaN(expiresMs) || expiresMs <= nowMs) {
      return null;
    }
  }
  return summary;
}

export function getToolDisplayMeta(toolName: string): ToolDisplayMeta {
  return (
    TOOL_DISPLAY_MAP[toolName] ?? {
      label: toolName.replace(/_/g, ' '),
      runningLabel: `Running ${toolName.replace(/_/g, ' ')}...`,
      doneLabel: `${toolName.replace(/_/g, ' ')} completed`,
    }
  );
}
