import { describe, expect, it } from 'vitest';
import { parseMarkdownBlocks, parseMarkdownInlines } from '@/lib/markdown';
import {
  formatInr,
  formatLocalTimestamp,
  formatOrderStatusLabel,
  getOrderDeliveryDisplay,
  getOrderStepIndex,
  isCancellableOrderStatus,
  isTerminalOrderStatus,
  ORDER_LIFECYCLE_STEPS,
} from '@/lib/order-status';
import { consumeSseStream } from '@/lib/sse';
import {
  appendUniqueOrderId,
  CART_MUTATING_TOOLS,
  extractCancelledOrderId,
  extractPlacedOrderId,
  getToolDisplayMeta,
  normalizeActivePendingConfirmation,
  removeOrderId,
  summarizeToolTraceStatus,
  TOOL_DISPLAY_MAP,
} from '@/lib/tool-labels';
import type { StreamEvent } from '@/lib/types';

function makeChunkedStream(chunks: string[]): ReadableStream<Uint8Array> {
  const encoder = new TextEncoder();
  return new ReadableStream({
    start(controller) {
      for (const chunk of chunks) {
        controller.enqueue(encoder.encode(chunk));
      }
      controller.close();
    },
  });
}

describe('SSE incremental stream parser', () => {
  it('parses split UTF-8 chunks across start, tool_start, tool_end, text_delta, and done events', async () => {
    const rawEvents = [
      'event: start\ndata: {"type":"start","conversationId":"c1"}\n\n',
      'event: tool_start\ndata: {"type":"tool_start","id":"tool-1","toolName":"search_restaurants","inputSummary":{"city":"Delhi"},"order":1}\n\n',
      'event: tool_end\ndata: {"type":"tool_end","id":"tool-1","toolName":"search_restaurants","status":"success","resultSummary":"Found 20 restaurants.","durationMs":120,"order":1}\n\n',
      'event: text_delta\ndata: {"type":"text_delta","delta":"Hello "}\n\n',
      'event: text_delta\ndata: {"type":"text_delta","delta":"foodie!"}\n\n',
      'event: done\ndata: {"type":"done","conversationId":"c1","message":"Hello foodie!","toolTraces":[],"pendingConfirmation":null}\n\n',
    ].join('');

    // Split arbitrarily mid-line and mid-JSON to simulate real network framing.
    const chunks = [
      rawEvents.slice(0, 23),
      rawEvents.slice(23, 95),
      rawEvents.slice(95, 220),
      rawEvents.slice(220, 410),
      rawEvents.slice(410),
    ];

    const received: StreamEvent[] = [];
    await consumeSseStream(makeChunkedStream(chunks), (event) => received.push(event));

    expect(received.map((e) => e.type)).toEqual([
      'start',
      'tool_start',
      'tool_end',
      'text_delta',
      'text_delta',
      'done',
    ]);
    const deltas = received
      .filter((e): e is Extract<StreamEvent, { type: 'text_delta' }> => e.type === 'text_delta')
      .map((e) => e.delta)
      .join('');
    expect(deltas).toBe('Hello foodie!');
  });
});

describe('MCP tool display labels & cart sync triggers', () => {
  it('defines user-friendly labels for all 8 MCP tools', () => {
    const required = [
      'search_restaurants',
      'get_menu',
      'add_to_cart',
      'view_cart',
      'preview_order',
      'place_order',
      'track_order',
      'cancel_order',
    ];
    for (const tool of required) {
      expect(TOOL_DISPLAY_MAP[tool]).toBeDefined();
      const meta = getToolDisplayMeta(tool);
      expect(meta.runningLabel.length).toBeGreaterThan(3);
      expect(meta.doneLabel.length).toBeGreaterThan(3);
    }
  });

  it('refreshes cart after add_to_cart and place_order tool executions', () => {
    expect(CART_MUTATING_TOOLS.has('add_to_cart')).toBe(true);
    expect(CART_MUTATING_TOOLS.has('place_order')).toBe(true);
    expect(CART_MUTATING_TOOLS.has('search_restaurants')).toBe(false);
  });
});

describe('Order lifecycle helpers & INR formatting', () => {
  it('covers PLACED -> ACCEPTED -> PREPARING -> OUT_FOR_DELIVERY -> DELIVERED in order', () => {
    expect(ORDER_LIFECYCLE_STEPS.map((s) => s.status)).toEqual([
      'PLACED',
      'ACCEPTED',
      'PREPARING',
      'OUT_FOR_DELIVERY',
      'DELIVERED',
    ]);
    expect(getOrderStepIndex('PLACED')).toBe(0);
    expect(getOrderStepIndex('DELIVERED')).toBe(4);
    expect(formatOrderStatusLabel('OUT_FOR_DELIVERY')).toBe('Out for delivery');
  });

  it('stops polling only at terminal statuses and restricts cancellation properly', () => {
    expect(isTerminalOrderStatus('PLACED')).toBe(false);
    expect(isTerminalOrderStatus('PREPARING')).toBe(false);
    expect(isTerminalOrderStatus('OUT_FOR_DELIVERY')).toBe(false);
    expect(isTerminalOrderStatus('DELIVERED')).toBe(true);
    expect(isTerminalOrderStatus('CANCELLED')).toBe(true);

    expect(isCancellableOrderStatus('PLACED')).toBe(true);
    expect(isCancellableOrderStatus('ACCEPTED')).toBe(true);
    expect(isCancellableOrderStatus('PREPARING')).toBe(false);
    expect(isCancellableOrderStatus('DELIVERED')).toBe(false);
    expect(isCancellableOrderStatus('CANCELLED')).toBe(false);
  });

  it('formats Indian Rupee totals cleanly', () => {
    expect(formatInr(439)).toBe('₹439');
    expect(formatInr(2401)).toBe('₹2,401');
  });
});

describe('Placed order ID extraction & deduplication helpers', () => {
  it('extracts valid order IDs from successful place_order events', () => {
    expect(
      extractPlacedOrderId({
        toolName: 'place_order',
        status: 'success',
        resultSummary: 'Order cm4abc123def status: PLACED (₹439).',
      }),
    ).toBe('cm4abc123def');

    expect(
      extractPlacedOrderId({
        toolName: 'place_order',
        status: 'success',
        resultSummary: 'Order ord-reuse_1 status: PLACED (₹2401).',
      }),
    ).toBe('ord-reuse_1');

    expect(
      extractPlacedOrderId({
        toolName: 'place_order',
        status: 'success',
        resultSummary: 'Order ord42 status: ACCEPTED.',
      }),
    ).toBe('ord42');
  });

  it('returns null for failed, cancelled, unknown, non-place_order, or malformed events', () => {
    expect(extractPlacedOrderId(null)).toBeNull();
    expect(extractPlacedOrderId(undefined)).toBeNull();
    expect(extractPlacedOrderId({})).toBeNull();
    expect(
      extractPlacedOrderId({
        toolName: 'place_order',
        status: 'error',
        resultSummary: 'Order cm4abc123def status: PLACED (₹439).',
      }),
    ).toBeNull();
    expect(
      extractPlacedOrderId({
        toolName: 'place_order',
        status: 'success',
        resultSummary: 'Order cm4abc123def status: CANCELLED (₹439).',
      }),
    ).toBeNull();
    expect(
      extractPlacedOrderId({
        toolName: 'place_order',
        status: 'success',
        resultSummary: 'Order cm4abc123def status: UNKNOWN.',
      }),
    ).toBeNull();
    expect(
      extractPlacedOrderId({
        toolName: 'place_order',
        status: 'success',
        resultSummary: 'Order  status: PLACED.',
      }),
    ).toBeNull();
    expect(
      extractPlacedOrderId({
        toolName: 'place_order',
        status: 'success',
        resultSummary: 'Order placed with no structured status',
      }),
    ).toBeNull();
    expect(
      extractPlacedOrderId({
        toolName: 'place_order',
        status: 'success',
        resultSummary: 12345,
      }),
    ).toBeNull();
    expect(
      extractPlacedOrderId({
        toolName: 'track_order',
        status: 'success',
        resultSummary: 'Order cm4abc123def status: PLACED (₹439).',
      }),
    ).toBeNull();
  });

  it('extracts cancelled order IDs only from successful cancel_order events with CANCELLED status', () => {
    expect(
      extractCancelledOrderId({
        toolName: 'cancel_order',
        status: 'success',
        resultSummary: 'Order cm4abc123def status: CANCELLED (₹439).',
      }),
    ).toBe('cm4abc123def');
    expect(
      extractCancelledOrderId({
        toolName: 'cancel_order',
        status: 'error',
        resultSummary: 'Order cm4abc123def status: CANCELLED.',
      }),
    ).toBeNull();
    expect(
      extractCancelledOrderId({
        toolName: 'cancel_order',
        status: 'success',
        resultSummary: 'Order cm4abc123def status: PREPARING.',
      }),
    ).toBeNull();
    expect(
      extractCancelledOrderId({
        toolName: 'place_order',
        status: 'success',
        resultSummary: 'Order cm4abc123def status: CANCELLED.',
      }),
    ).toBeNull();
  });

  it('deduplicates replayed tool events, removes cancelled orders, and handles empty resets', () => {
    let ids: string[] = [];
    ids = appendUniqueOrderId(ids, 'ord-1');
    ids = appendUniqueOrderId(ids, 'ord-1'); // duplicate tool_end / done replay
    ids = appendUniqueOrderId(ids, null);
    expect(ids).toEqual(['ord-1']);

    ids = appendUniqueOrderId(ids, 'ord-2');
    expect(ids).toEqual(['ord-1', 'ord-2']);

    ids = removeOrderId(ids, 'ord-1');
    ids = removeOrderId(ids, 'ord-missing');
    expect(ids).toEqual(['ord-2']);

    // Switching or starting a new conversation resets state to [].
    ids = [];
    expect(ids).toEqual([]);
  });
});

describe('Pending confirmation hydration helper', () => {
  it('returns only required, unexpired pending-confirmation summaries', () => {
    const now = Date.parse('2026-12-27T04:00:00.000Z');
    const valid = {
      required: true,
      requiresHighValue: false,
      totalInr: 450,
      expiresAt: '2026-12-27T04:05:00.000Z',
    };
    expect(normalizeActivePendingConfirmation(valid, now)).toEqual(valid);
    expect(normalizeActivePendingConfirmation(null, now)).toBeNull();
    expect(normalizeActivePendingConfirmation(undefined, now)).toBeNull();
    expect(normalizeActivePendingConfirmation({ ...valid, required: false }, now)).toBeNull();
    expect(
      normalizeActivePendingConfirmation({ ...valid, expiresAt: '2026-12-27T03:59:59.000Z' }, now),
    ).toBeNull();
    expect(
      normalizeActivePendingConfirmation({ ...valid, expiresAt: 'invalid-date' }, now),
    ).toBeNull();
  });
});

describe('Tool execution trace workflow status', () => {
  it('shows completed with warning when an earlier tool error is recovered by a later retry', () => {
    const recovered = summarizeToolTraceStatus([
      { toolName: 'get_menu', status: 'error' },
      { toolName: 'search_restaurants', status: 'success' },
      { toolName: 'get_menu', status: 'success' },
      { toolName: 'add_to_cart', status: 'success' },
      { toolName: 'preview_order', status: 'success' },
    ]);
    expect(recovered).toEqual({
      state: 'recovered',
      totalSteps: 5,
      errorCount: 1,
      recoveredCount: 1,
      unrecoveredErrorCount: 0,
      headerText: '5 steps completed · 1 recovered',
    });
  });

  it('shows attention needed when a failed workflow is not recovered', () => {
    const failedOrder = summarizeToolTraceStatus([
      { toolName: 'preview_order', status: 'success' },
      { toolName: 'place_order', status: 'error' },
    ]);
    expect(failedOrder.state).toBe('attention');
    expect(failedOrder.headerText).toBe('2 steps · attention needed');
    expect(failedOrder.unrecoveredErrorCount).toBe(1);

    // Different succeeding tool does not mark an add_to_cart failure as recovered.
    const unrecoveredCart = summarizeToolTraceStatus([
      { toolName: 'add_to_cart', status: 'error' },
      { toolName: 'search_restaurants', status: 'success' },
    ]);
    expect(unrecoveredCart.state).toBe('attention');
    expect(unrecoveredCart.unrecoveredErrorCount).toBe(1);

    // Recovered once, then failed again at the end -> still attention needed.
    const failedAgain = summarizeToolTraceStatus([
      { toolName: 'get_menu', status: 'error' },
      { toolName: 'get_menu', status: 'success' },
      { toolName: 'get_menu', status: 'error' },
    ]);
    expect(failedAgain.state).toBe('attention');
    expect(failedAgain.recoveredCount).toBe(1);
    expect(failedAgain.unrecoveredErrorCount).toBe(1);
  });

  it('handles empty, running, and clean completed traces accurately', () => {
    expect(summarizeToolTraceStatus([]).state).toBe('empty');
    expect(
      summarizeToolTraceStatus([{ toolName: 'search_restaurants', status: 'running' }]).state,
    ).toBe('running');
    expect(
      summarizeToolTraceStatus([
        { toolName: 'search_restaurants', status: 'success' },
        { toolName: 'get_menu', status: 'success' },
      ]),
    ).toMatchObject({
      state: 'completed',
      headerText: '2 steps completed',
    });
  });
});

describe('Assistant Markdown parser (complete & streaming)', () => {
  it('parses bold, italic, inline code, paragraphs, line breaks, and lists', () => {
    const sample = [
      'Try **Chaat Hub 1** (`R001`) for *mild* dishes.\nAvailable now.',
      '',
      '- **Pani Puri** — ₹120',
      '- *Aloo Tikki* — ₹150',
      '',
      '1. Confirm cart',
      '2. Call `preview_order`',
    ].join('\n');

    const blocks = parseMarkdownBlocks(sample);
    expect(blocks).toHaveLength(3);
    expect(blocks[0]?.type).toBe('paragraph');
    if (blocks[0]?.type === 'paragraph') {
      expect(blocks[0].inlines).toEqual([
        { type: 'text', value: 'Try ' },
        { type: 'strong', children: [{ type: 'text', value: 'Chaat Hub 1' }] },
        { type: 'text', value: ' (' },
        { type: 'code', value: 'R001' },
        { type: 'text', value: ') for ' },
        { type: 'em', children: [{ type: 'text', value: 'mild' }] },
        { type: 'text', value: ' dishes.' },
        { type: 'break' },
        { type: 'text', value: 'Available now.' },
      ]);
    }
    expect(blocks[1]?.type).toBe('unordered_list');
    if (blocks[1]?.type === 'unordered_list') {
      expect(blocks[1].items).toHaveLength(2);
    }
    expect(blocks[2]?.type).toBe('ordered_list');
    if (blocks[2]?.type === 'ordered_list') {
      expect(blocks[2].start).toBe(1);
      expect(blocks[2].items).toHaveLength(2);
    }
  });

  it('preserves snake_case identifiers and keeps raw HTML as plain text', () => {
    expect(parseMarkdownInlines('Use search_restaurants and get_menu')).toEqual([
      { type: 'text', value: 'Use search_restaurants and get_menu' },
    ]);
    expect(parseMarkdownInlines('<script>alert(1)</script> **safe**')).toEqual([
      { type: 'text', value: '<script>alert(1)</script> ' },
      { type: 'strong', children: [{ type: 'text', value: 'safe' }] },
    ]);
  });

  it('handles partial unclosed Markdown gracefully while streaming chunks', () => {
    expect(parseMarkdownBlocks('I found **Chaat Hub')).toEqual([
      {
        type: 'paragraph',
        inlines: [{ type: 'text', value: 'I found **Chaat Hub' }],
      },
    ]);
    expect(parseMarkdownBlocks('I found **Chaat Hub 1**')).toEqual([
      {
        type: 'paragraph',
        inlines: [
          { type: 'text', value: 'I found ' },
          { type: 'strong', children: [{ type: 'text', value: 'Chaat Hub 1' }] },
        ],
      },
    ]);
  });
});

describe('Order delivery ETA countdown & terminal state display', () => {
  const placedAt = '2026-12-27T07:00:00.000Z';
  const baseMs = Date.parse(placedAt);

  it('shows initial estimated duration for a newly placed order', () => {
    const display = getOrderDeliveryDisplay(
      {
        status: 'PLACED',
        estimatedMinutes: 35,
        timestamps: { createdAt: placedAt, placedAt },
      },
      baseMs,
    );
    expect(display).toEqual({
      kind: 'countdown',
      label: 'Estimated delivery: ~35 min',
      remainingMinutes: 35,
      estimatedTotalMinutes: 35,
      completedAtIso: null,
    });
  });

  it('counts down accurately across Accepted, Preparing, and Out for delivery (and survives refresh)', () => {
    const accepted = getOrderDeliveryDisplay(
      {
        status: 'ACCEPTED',
        estimatedMinutes: 35,
        timestamps: { createdAt: placedAt, placedAt },
      },
      baseMs + 5 * 60_000,
    );
    expect(accepted.remainingMinutes).toBe(30);
    expect(accepted.label).toBe('Estimated delivery: ~30 min remaining');

    const preparing = getOrderDeliveryDisplay(
      {
        status: 'PREPARING',
        estimatedMinutes: 35,
        timestamps: { createdAt: placedAt, placedAt },
      },
      baseMs + 15 * 60_000 + 10_000,
    );
    expect(preparing.remainingMinutes).toBe(20);
    expect(preparing.label).toBe('Estimated delivery: ~20 min remaining');

    // Simulates reopening/refreshing the page later from the same persisted placedAt.
    const outForDelivery = getOrderDeliveryDisplay(
      {
        status: 'OUT_FOR_DELIVERY',
        estimatedMinutes: 35,
        timestamps: { createdAt: placedAt, placedAt },
      },
      baseMs + 34 * 60_000 + 30_000,
    );
    expect(outForDelivery.remainingMinutes).toBe(1);
    expect(outForDelivery.label).toBe('Estimated delivery: ~1 min remaining');
    expect(outForDelivery.estimatedTotalMinutes).toBe(35);
  });

  it('clamps remaining time to zero and never shows negative minutes', () => {
    const atZero = getOrderDeliveryDisplay(
      {
        status: 'OUT_FOR_DELIVERY',
        estimatedMinutes: 35,
        timestamps: { createdAt: placedAt, placedAt },
      },
      baseMs + 35 * 60_000,
    );
    expect(atZero.remainingMinutes).toBe(0);
    expect(atZero.label).toBe('Arriving soon');

    const pastDue = getOrderDeliveryDisplay(
      {
        status: 'OUT_FOR_DELIVERY',
        estimatedMinutes: 35,
        timestamps: { createdAt: placedAt, placedAt },
      },
      baseMs + 50 * 60_000,
    );
    expect(pastDue.remainingMinutes).toBe(0);
    expect(pastDue.label).toBe('Arriving soon');
    expect(pastDue.label).not.toContain('-');
  });

  it('shows Delivered successfully with local completion time when delivered', () => {
    const deliveredAt = '2026-12-27T07:01:00.000Z';
    const expectedTime = formatLocalTimestamp(deliveredAt);
    const display = getOrderDeliveryDisplay(
      {
        status: 'DELIVERED',
        estimatedMinutes: 35,
        timestamps: { createdAt: placedAt, placedAt, deliveredAt },
      },
      baseMs + 60 * 60_000,
    );
    expect(display.kind).toBe('delivered');
    expect(display.label).toBe(`Delivered successfully · ${expectedTime}`);
    expect(display.estimatedTotalMinutes).toBe(35);
    expect(display.completedAtIso).toBe(deliveredAt);

    // Without deliveredAt timestamp, falls back cleanly.
    const noTs = getOrderDeliveryDisplay(
      {
        status: 'DELIVERED',
        estimatedMinutes: 35,
        timestamps: { createdAt: placedAt, placedAt, deliveredAt: null },
      },
      baseMs + 60 * 60_000,
    );
    expect(noTs.label).toBe('Delivered successfully');
  });

  it('shows Order cancelled with local cancellation time when cancelled', () => {
    const cancelledAt = '2026-12-27T07:02:00.000Z';
    const expectedTime = formatLocalTimestamp(cancelledAt);
    const display = getOrderDeliveryDisplay(
      {
        status: 'CANCELLED',
        estimatedMinutes: 35,
        timestamps: { createdAt: placedAt, placedAt, cancelledAt },
      },
      baseMs + 10 * 60_000,
    );
    expect(display.kind).toBe('cancelled');
    expect(display.label).toBe(`Order cancelled · ${expectedTime}`);
    expect(display.remainingMinutes).toBeNull();
    expect(display.estimatedTotalMinutes).toBe(35);
  });

  it('uses simulated delivery schedule when simulation is enabled without showing a misleading fixed ETA', () => {
    const simDeliveryAt = new Date(baseMs + 60_000).toISOString();
    const simBase = {
      enabled: true,
      stepIntervalMs: 15_000,
      nextStatus: 'PREPARING' as const,
      nextStatusAt: new Date(baseMs + 30_000).toISOString(),
      estimatedDeliveryAt: simDeliveryAt,
    };

    const atAccepted = getOrderDeliveryDisplay(
      {
        status: 'ACCEPTED',
        estimatedMinutes: 35,
        simulation: simBase,
        timestamps: { createdAt: placedAt, placedAt },
      },
      baseMs + 15_000,
    );
    expect(atAccepted.isSimulated).toBe(true);
    expect(atAccepted.label).toBe('Simulated delivery: ~45s remaining');
    expect(atAccepted.estimatedTotalMinutes).toBe(35);

    const atOut = getOrderDeliveryDisplay(
      {
        status: 'OUT_FOR_DELIVERY',
        estimatedMinutes: 35,
        simulation: { ...simBase, nextStatus: 'DELIVERED' },
        timestamps: { createdAt: placedAt, placedAt },
      },
      baseMs + 45_000,
    );
    expect(atOut.label).toBe('Simulated delivery: ~15s remaining');

    const atZero = getOrderDeliveryDisplay(
      {
        status: 'OUT_FOR_DELIVERY',
        estimatedMinutes: 35,
        simulation: { ...simBase, nextStatus: 'DELIVERED' },
        timestamps: { createdAt: placedAt, placedAt },
      },
      baseMs + 65_000,
    );
    expect(atZero.remainingMinutes).toBe(0);
    expect(atZero.label).toBe('Arriving shortly (simulated delivery)');

    // Multi-minute simulated step interval displays rounded minutes.
    const longSim = getOrderDeliveryDisplay(
      {
        status: 'PLACED',
        estimatedMinutes: 35,
        simulation: {
          enabled: true,
          stepIntervalMs: 60_000,
          nextStatus: 'ACCEPTED',
          nextStatusAt: new Date(baseMs + 60_000).toISOString(),
          estimatedDeliveryAt: new Date(baseMs + 240_000).toISOString(),
        },
        timestamps: { createdAt: placedAt, placedAt },
      },
      baseMs + 100_000,
    );
    expect(longSim.label).toBe('Simulated delivery: ~3 min remaining');

    // Disabled simulation falls back to original route ETA display.
    const disabled = getOrderDeliveryDisplay(
      {
        status: 'PLACED',
        estimatedMinutes: 35,
        simulation: {
          enabled: false,
          stepIntervalMs: 0,
          nextStatus: null,
          nextStatusAt: null,
          estimatedDeliveryAt: null,
        },
        timestamps: { createdAt: placedAt, placedAt },
      },
      baseMs,
    );
    expect(disabled.isSimulated).toBeUndefined();
    expect(disabled.label).toBe('Estimated delivery: ~35 min');
  });
});
