import { describe, expect, it } from 'vitest';
import {
  formatInr,
  formatOrderStatusLabel,
  getOrderStepIndex,
  isCancellableOrderStatus,
  isTerminalOrderStatus,
  ORDER_LIFECYCLE_STEPS,
} from '@/lib/order-status';
import { consumeSseStream } from '@/lib/sse';
import { CART_MUTATING_TOOLS, getToolDisplayMeta, TOOL_DISPLAY_MAP } from '@/lib/tool-labels';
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
