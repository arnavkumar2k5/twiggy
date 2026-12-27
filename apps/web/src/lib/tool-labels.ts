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

export type ToolWorkflowState = 'empty' | 'running' | 'completed' | 'recovered' | 'attention';

export interface ToolTraceStatusSummary {
  state: ToolWorkflowState;
  totalSteps: number;
  errorCount: number;
  recoveredCount: number;
  unrecoveredErrorCount: number;
  headerText: string;
}

/**
 * Computes the overall workflow status from a sequence of tool trace entries.
 * An error is treated as recovered when a subsequent execution of the same tool succeeds;
 * failed attempts remain in the trace list so users can inspect them when expanded.
 */
export function summarizeToolTraceStatus(
  traces: ReadonlyArray<{ toolName: string; status: 'running' | 'success' | 'error' }>,
): ToolTraceStatusSummary {
  const totalSteps = traces.length;
  if (totalSteps === 0) {
    return {
      state: 'empty',
      totalSteps: 0,
      errorCount: 0,
      recoveredCount: 0,
      unrecoveredErrorCount: 0,
      headerText: '',
    };
  }

  const activeTrace = traces.find((t) => t.status === 'running');
  let errorCount = 0;
  let unrecoveredErrorCount = 0;

  for (let i = 0; i < traces.length; i++) {
    const trace = traces[i]!;
    if (trace.status !== 'error') continue;
    errorCount++;
    const recoveredLater = traces
      .slice(i + 1)
      .some((later) => later.toolName === trace.toolName && later.status === 'success');
    if (!recoveredLater) {
      unrecoveredErrorCount++;
    }
  }

  const recoveredCount = errorCount - unrecoveredErrorCount;
  const stepWord = totalSteps === 1 ? 'step' : 'steps';

  if (activeTrace) {
    return {
      state: 'running',
      totalSteps,
      errorCount,
      recoveredCount,
      unrecoveredErrorCount,
      headerText: getToolDisplayMeta(activeTrace.toolName).runningLabel,
    };
  }

  if (unrecoveredErrorCount > 0) {
    return {
      state: 'attention',
      totalSteps,
      errorCount,
      recoveredCount,
      unrecoveredErrorCount,
      headerText: `${totalSteps} ${stepWord} · attention needed`,
    };
  }

  if (recoveredCount > 0) {
    return {
      state: 'recovered',
      totalSteps,
      errorCount,
      recoveredCount,
      unrecoveredErrorCount: 0,
      headerText: `${totalSteps} ${stepWord} completed · ${recoveredCount} recovered`,
    };
  }

  return {
    state: 'completed',
    totalSteps,
    errorCount: 0,
    recoveredCount: 0,
    unrecoveredErrorCount: 0,
    headerText: `${totalSteps} ${stepWord} completed`,
  };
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
