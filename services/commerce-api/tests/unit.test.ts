import { describe, expect, it, vi } from 'vitest';
import type { OrderStatus, PrismaClient } from '@twiggy/database';
import {
  agentChatBodySchema,
  commerceApiEnvSchema,
  DEFAULT_ORDER_SIMULATOR_STEP_MS,
  mcpServerEnvSchema,
  parseEnv,
} from '@twiggy/shared';
import {
  buildOrderSimulationInfo,
  getNextLinearStatus,
  isOrderCancellable,
  isValidOrderTransition,
  startOrderSimulatorSweeper,
  syncAllActiveSimulatedOrders,
  syncSimulatedOrderStatus,
} from '../src/services/order-simulator.service.js';
import {
  computeCartSnapshotHash,
  generateConfirmationToken,
  hashToken,
} from '../src/utils/crypto.js';
import { checkDishCompliance } from '../src/utils/dietary.js';
import { calculateDeliveryEta, haversineDistanceKm } from '../src/utils/eta.js';
import { computeOrderTotals } from '../src/utils/pricing.js';

describe('Dietary and allergen rules (unit)', () => {
  const jainDish = {
    id: 'D0005',
    name: 'Idli Sambar',
    vegType: 'veg' as const,
    jainFriendly: true,
    allergens: [],
  };
  const nonJainVegDish = {
    id: 'D0001',
    name: 'Mysore Masala Dosa',
    vegType: 'veg' as const,
    jainFriendly: false,
    allergens: [],
  };
  const eggDish = {
    id: 'D0100',
    name: 'Egg Curry',
    vegType: 'egg' as const,
    jainFriendly: false,
    allergens: ['egg' as const],
  };
  const nonVegDish = {
    id: 'D0002',
    name: 'Chettinad Chicken',
    vegType: 'nonveg' as const,
    jainFriendly: false,
    allergens: [],
  };
  const peanutDish = {
    id: 'D0010',
    name: 'Lemon Rice',
    vegType: 'veg' as const,
    jainFriendly: true,
    allergens: ['peanut' as const],
  };

  it('enforces jain, veg, eggetarian, and nonveg dietary preferences', () => {
    expect(checkDishCompliance(jainDish, { diet: 'jain', allergens: [] }).allowed).toBe(true);
    expect(checkDishCompliance(nonJainVegDish, { diet: 'jain', allergens: [] }).allowed).toBe(
      false,
    );
    expect(checkDishCompliance(eggDish, { diet: 'veg', allergens: [] }).allowed).toBe(false);
    expect(checkDishCompliance(nonVegDish, { diet: 'veg', allergens: [] }).allowed).toBe(false);
    expect(checkDishCompliance(eggDish, { diet: 'eggetarian', allergens: [] }).allowed).toBe(true);
    expect(checkDishCompliance(nonVegDish, { diet: 'eggetarian', allergens: [] }).allowed).toBe(
      false,
    );
    expect(checkDishCompliance(nonVegDish, { diet: 'nonveg', allergens: [] }).allowed).toBe(true);
  });

  it('enforces allergen restrictions including egg defense-in-depth', () => {
    const peanutRes = checkDishCompliance(peanutDish, { diet: 'jain', allergens: ['peanut'] });
    expect(peanutRes.allowed).toBe(false);
    expect(peanutRes.conflictingAllergens).toEqual(['peanut']);

    const eggNoArray = {
      id: 'D9999',
      name: 'Egg Toast',
      vegType: 'egg' as const,
      jainFriendly: false,
      allergens: [],
    };
    const eggRes = checkDishCompliance(eggNoArray, { diet: 'nonveg', allergens: ['egg'] });
    expect(eggRes.allowed).toBe(false);
    expect(eggRes.conflictingAllergens).toEqual(['egg']);
  });
});

describe('Server-side pricing (unit)', () => {
  it('applies flat ₹30 delivery fee below ₹500 and free delivery at/above ₹500', () => {
    expect(computeOrderTotals([])).toEqual({
      subtotalInr: 0,
      deliveryFeeInr: 0,
      totalInr: 0,
    });
    expect(computeOrderTotals([{ unitPriceInr: 200, quantity: 2 }])).toEqual({
      subtotalInr: 400,
      deliveryFeeInr: 30,
      totalInr: 430,
    });
    expect(computeOrderTotals([{ unitPriceInr: 250, quantity: 2 }])).toEqual({
      subtotalInr: 500,
      deliveryFeeInr: 0,
      totalInr: 500,
    });
  });
});

describe('Delivery ETA calculation (unit)', () => {
  it('uses documented fallback when coordinates are unavailable', () => {
    const eta = calculateDeliveryEta({
      prepMinutesList: [12, 20, 15],
      restaurantLat: 13.04221,
      restaurantLng: 77.61355,
    });
    expect(eta.prepMinutes).toBe(20);
    expect(eta.travelMinutes).toBe(20);
    expect(eta.estimatedMinutes).toBe(40);
    expect(eta.distanceKm).toBeNull();
    expect(eta.etaSource).toBe('fallback_no_coordinates');
    expect(eta.disclaimer).toContain('fallback');
  });

  it('uses deterministic Haversine estimate when coordinates are supplied', () => {
    const d = haversineDistanceKm(13.04221, 77.61355, 12.9716, 77.5946);
    expect(d).toBeGreaterThan(7);
    expect(d).toBeLessThan(9);

    const eta = calculateDeliveryEta({
      prepMinutesList: [18, 10],
      restaurantLat: 13.04221,
      restaurantLng: 77.61355,
      deliveryLat: 12.9716,
      deliveryLng: 77.5946,
    });
    expect(eta.prepMinutes).toBe(18);
    expect(eta.etaSource).toBe('haversine_estimated');
    expect(eta.distanceKm).not.toBeNull();
    expect(eta.estimatedMinutes).toBe(eta.prepMinutes + eta.travelMinutes);
  });
});

describe('Confirmation token & snapshot hash (unit)', () => {
  it('generates unique tokens and stable SHA-256 hashes insensitive to item order', () => {
    const t1 = generateConfirmationToken();
    const t2 = generateConfirmationToken();
    expect(t1).not.toBe(t2);
    expect(hashToken(t1)).toHaveLength(64);
    expect(hashToken(t1)).not.toBe(t1);

    const base = {
      userId: 'u1',
      cartId: 'c1',
      restaurantId: 'R001',
      deliveryAddress: '12 MG Road',
      deliveryLat: 12.97,
      deliveryLng: 77.59,
      subtotalInr: 600,
      deliveryFeeInr: 0,
      totalInr: 600,
    };
    const hA = computeCartSnapshotHash({
      ...base,
      items: [
        { dishId: 'D0001', quantity: 1, unitPriceInr: 300 },
        { dishId: 'D0005', quantity: 1, unitPriceInr: 300 },
      ],
    });
    const hB = computeCartSnapshotHash({
      ...base,
      items: [
        { dishId: 'D0005', quantity: 1, unitPriceInr: 300 },
        { dishId: 'D0001', quantity: 1, unitPriceInr: 300 },
      ],
    });
    const hChanged = computeCartSnapshotHash({
      ...base,
      items: [
        { dishId: 'D0001', quantity: 2, unitPriceInr: 300 },
        { dishId: 'D0005', quantity: 1, unitPriceInr: 300 },
      ],
    });

    expect(hA).toBe(hB);
    expect(hA).not.toBe(hChanged);
  });
});

describe('Order lifecycle state machine (unit)', () => {
  it('allows only valid linear transitions and cancellation rules', () => {
    expect(getNextLinearStatus('PLACED')).toBe('ACCEPTED');
    expect(getNextLinearStatus('ACCEPTED')).toBe('PREPARING');
    expect(getNextLinearStatus('PREPARING')).toBe('OUT_FOR_DELIVERY');
    expect(getNextLinearStatus('OUT_FOR_DELIVERY')).toBe('DELIVERED');
    expect(getNextLinearStatus('DELIVERED')).toBeNull();
    expect(getNextLinearStatus('CANCELLED')).toBeNull();

    expect(isValidOrderTransition('PLACED', 'ACCEPTED')).toBe(true);
    expect(isValidOrderTransition('PLACED', 'DELIVERED')).toBe(false);
    expect(isValidOrderTransition('DELIVERED', 'CANCELLED')).toBe(false);
    expect(isValidOrderTransition('CANCELLED', 'ACCEPTED')).toBe(false);

    expect(isOrderCancellable('PLACED')).toBe(true);
    expect(isOrderCancellable('ACCEPTED')).toBe(true);
    expect(isOrderCancellable('PREPARING')).toBe(false);
    expect(isOrderCancellable('OUT_FOR_DELIVERY')).toBe(false);
    expect(isOrderCancellable('DELIVERED')).toBe(false);
  });
});

describe('DB-backed elapsed-time order simulator (unit)', () => {
  interface MockOrderRow {
    id: string;
    userId: string;
    status: OrderStatus;
    placedAt: Date | null;
    acceptedAt: Date | null;
    preparingAt: Date | null;
    outForDeliveryAt: Date | null;
    deliveredAt: Date | null;
    cancelledAt: Date | null;
  }

  function createMockOrderPrisma(initialRows: MockOrderRow[]) {
    const rows = new Map(initialRows.map((r) => [r.id, { ...r }]));
    let updateAttempts = 0;

    const prisma = {
      order: {
        async findFirst(args: { where: { id: string; userId?: string } }) {
          const row = rows.get(args.where.id);
          if (!row) return null;
          if (args.where.userId && row.userId !== args.where.userId) return null;
          return { ...row };
        },
        async findMany(args: { where: { status?: { in: OrderStatus[] }; cancelledAt?: null } }) {
          return [...rows.values()]
            .filter((r) => {
              if (args.where.status && !args.where.status.in.includes(r.status)) return false;
              if (args.where.cancelledAt === null && r.cancelledAt !== null) return false;
              return r.placedAt !== null;
            })
            .map((r) => ({ id: r.id }));
        },
        async updateMany(args: {
          where: { id: string; status: OrderStatus; cancelledAt?: null };
          data: Partial<MockOrderRow>;
        }) {
          updateAttempts++;
          const row = rows.get(args.where.id);
          if (!row || row.status !== args.where.status) return { count: 0 };
          if (args.where.cancelledAt === null && row.cancelledAt !== null) return { count: 0 };
          Object.assign(row, args.data);
          return { count: 1 };
        },
      },
    } as unknown as PrismaClient;

    return {
      prisma,
      get: (id: string) => rows.get(id)!,
      attempts: () => updateAttempts,
    };
  }

  it('disables automatic progression when ORDER_SIMULATOR_STEP_MS is 0', async () => {
    const t0 = new Date('2026-12-27T07:00:00.000Z');
    const mock = createMockOrderPrisma([
      {
        id: 'ord-zero',
        userId: 'u1',
        status: 'PLACED',
        placedAt: t0,
        acceptedAt: null,
        preparingAt: null,
        outForDeliveryAt: null,
        deliveredAt: null,
        cancelledAt: null,
      },
    ]);

    const res = await syncSimulatedOrderStatus(mock.prisma, {
      orderId: 'ord-zero',
      stepIntervalMs: 0,
      now: new Date(t0.getTime() + 600_000),
    });
    expect(res).toEqual({ changed: false, status: null });
    expect(mock.get('ord-zero').status).toBe('PLACED');
    expect(mock.attempts()).toBe(0);
  });

  it('advances deterministically through PLACED -> ACCEPTED -> PREPARING -> OUT_FOR_DELIVERY -> DELIVERED exactly once', async () => {
    const t0 = new Date('2026-12-27T07:00:00.000Z');
    const stepMs = 15_000;
    const mock = createMockOrderPrisma([
      {
        id: 'ord-life',
        userId: 'u1',
        status: 'PLACED',
        placedAt: t0,
        acceptedAt: null,
        preparingAt: null,
        outForDeliveryAt: null,
        deliveredAt: null,
        cancelledAt: null,
      },
    ]);

    const expectStage = async (elapsedMs: number, expected: OrderStatus, shouldChange: boolean) => {
      const res = await syncSimulatedOrderStatus(mock.prisma, {
        orderId: 'ord-life',
        stepIntervalMs: stepMs,
        now: new Date(t0.getTime() + elapsedMs),
      });
      expect(res).toEqual({ changed: shouldChange, status: expected });
      expect(mock.get('ord-life').status).toBe(expected);
    };

    await expectStage(10_000, 'PLACED', false);
    await expectStage(15_000, 'ACCEPTED', true);
    await expectStage(15_000, 'ACCEPTED', false); // exactly once
    await expectStage(30_000, 'PREPARING', true);
    await expectStage(45_000, 'OUT_FOR_DELIVERY', true);
    await expectStage(60_000, 'DELIVERED', true);
    await expectStage(120_000, 'DELIVERED', false); // terminal

    const final = mock.get('ord-life');
    expect(final.acceptedAt?.getTime()).toBe(t0.getTime() + 15_000);
    expect(final.preparingAt?.getTime()).toBe(t0.getTime() + 30_000);
    expect(final.outForDeliveryAt?.getTime()).toBe(t0.getTime() + 45_000);
    expect(final.deliveredAt?.getTime()).toBe(t0.getTime() + 60_000);
  });

  it('prevents cancelled orders from ever progressing', async () => {
    const t0 = new Date('2026-12-27T07:00:00.000Z');
    const mock = createMockOrderPrisma([
      {
        id: 'ord-cancel',
        userId: 'u1',
        status: 'CANCELLED',
        placedAt: t0,
        acceptedAt: null,
        preparingAt: null,
        outForDeliveryAt: null,
        deliveredAt: null,
        cancelledAt: new Date(t0.getTime() + 5_000),
      },
    ]);

    const res = await syncSimulatedOrderStatus(mock.prisma, {
      orderId: 'ord-cancel',
      stepIntervalMs: 15_000,
      now: new Date(t0.getTime() + 300_000),
    });
    expect(res).toEqual({ changed: false, status: 'CANCELLED' });
    expect(mock.get('ord-cancel').status).toBe('CANCELLED');
    expect(mock.attempts()).toBe(0);
  });

  it('catches up active orders after restart/sleep and populates monotonic intermediate timestamps', async () => {
    const t0 = new Date('2026-12-27T07:00:00.000Z');
    const mock = createMockOrderPrisma([
      {
        id: 'ord-slept',
        userId: 'u1',
        status: 'PLACED',
        placedAt: t0,
        acceptedAt: null,
        preparingAt: null,
        outForDeliveryAt: null,
        deliveredAt: null,
        cancelledAt: null,
      },
      {
        id: 'ord-cancelled',
        userId: 'u1',
        status: 'CANCELLED',
        placedAt: t0,
        acceptedAt: null,
        preparingAt: null,
        outForDeliveryAt: null,
        deliveredAt: null,
        cancelledAt: new Date(t0.getTime() + 1_000),
      },
    ]);

    const caughtUp = await syncAllActiveSimulatedOrders(
      mock.prisma,
      15_000,
      new Date(t0.getTime() + 35_000),
    );
    expect(caughtUp).toEqual({ checked: 1, advanced: 1 });

    const slept = mock.get('ord-slept');
    expect(slept.status).toBe('PREPARING');
    expect(slept.acceptedAt?.getTime()).toBe(t0.getTime() + 15_000);
    expect(slept.preparingAt?.getTime()).toBe(t0.getTime() + 30_000);
    expect(slept.outForDeliveryAt).toBeNull();
    expect(slept.deliveredAt).toBeNull();
    expect(mock.get('ord-cancelled').status).toBe('CANCELLED');
  });

  it('defaults ORDER_SIMULATOR_STEP_MS to 15000ms and allows 0 to disable explicitly', () => {
    const baseEnv = {
      DATABASE_URL: 'postgresql://user:pass@localhost:5432/db',
      JWT_SECRET: '0123456789abcdef',
    };
    expect(DEFAULT_ORDER_SIMULATOR_STEP_MS).toBe(15_000);
    expect(parseEnv(commerceApiEnvSchema, baseEnv).ORDER_SIMULATOR_STEP_MS).toBe(15_000);
    expect(parseEnv(mcpServerEnvSchema, baseEnv).ORDER_SIMULATOR_STEP_MS).toBe(15_000);
    expect(
      parseEnv(commerceApiEnvSchema, { ...baseEnv, ORDER_SIMULATOR_STEP_MS: '0' })
        .ORDER_SIMULATOR_STEP_MS,
    ).toBe(0);
  });

  it('builds stage-accurate simulation metadata for active, terminal, cancelled, and disabled orders', () => {
    const placedAt = new Date('2026-12-27T10:00:00.000Z');
    const active = buildOrderSimulationInfo(
      { status: 'ACCEPTED', placedAt, cancelledAt: null },
      15_000,
    );
    expect(active).toEqual({
      enabled: true,
      stepIntervalMs: 15_000,
      nextStatus: 'PREPARING',
      nextStatusAt: new Date(placedAt.getTime() + 30_000).toISOString(),
      estimatedDeliveryAt: new Date(placedAt.getTime() + 60_000).toISOString(),
    });

    expect(
      buildOrderSimulationInfo({ status: 'DELIVERED', placedAt, cancelledAt: null }, 15_000),
    ).toEqual({
      enabled: true,
      stepIntervalMs: 15_000,
      nextStatus: null,
      nextStatusAt: null,
      estimatedDeliveryAt: null,
    });

    expect(
      buildOrderSimulationInfo({ status: 'CANCELLED', placedAt, cancelledAt: placedAt }, 15_000),
    ).toEqual({
      enabled: true,
      stepIntervalMs: 15_000,
      nextStatus: null,
      nextStatusAt: null,
      estimatedDeliveryAt: null,
    });

    expect(buildOrderSimulationInfo({ status: 'PLACED', placedAt, cancelledAt: null }, 0)).toEqual({
      enabled: false,
      stepIntervalMs: 0,
      nextStatus: null,
      nextStatusAt: null,
      estimatedDeliveryAt: null,
    });
  });

  it('runs a single background sweeper that advances active orders, skips cancelled ones, and stops cleanly', async () => {
    vi.useFakeTimers();
    try {
      const start = new Date('2026-12-27T10:00:00.000Z');
      vi.setSystemTime(start);
      const mock = createMockOrderPrisma([
        {
          id: 'ord-auto',
          userId: 'u1',
          status: 'PLACED',
          placedAt: start,
          acceptedAt: null,
          preparingAt: null,
          outForDeliveryAt: null,
          deliveredAt: null,
          cancelledAt: null,
        },
        {
          id: 'ord-cancel',
          userId: 'u1',
          status: 'CANCELLED',
          placedAt: start,
          acceptedAt: null,
          preparingAt: null,
          outForDeliveryAt: null,
          deliveredAt: null,
          cancelledAt: new Date(start.getTime() + 1000),
        },
      ]);

      const sweeper = startOrderSimulatorSweeper({
        prisma: mock.prisma,
        stepIntervalMs: 10_000,
        pollIntervalMs: 5_000,
      });

      await vi.advanceTimersByTimeAsync(10_000);
      expect(mock.get('ord-auto').status).toBe('ACCEPTED');
      expect(mock.get('ord-cancel').status).toBe('CANCELLED');

      // Duplicate sweep at same timestamp performs zero extra writes.
      const attemptsAfterFirst = mock.attempts();
      await vi.advanceTimersByTimeAsync(5_000);
      expect(mock.get('ord-auto').status).toBe('ACCEPTED');
      expect(mock.attempts()).toBe(attemptsAfterFirst);

      sweeper.stop();
      await vi.advanceTimersByTimeAsync(60_000);
      expect(mock.get('ord-auto').status).toBe('ACCEPTED');
    } finally {
      vi.useRealTimers();
    }
  });

  it('prevents duplicate transitions when concurrent sync calls race on the same order', async () => {
    const t0 = new Date('2026-12-27T10:00:00.000Z');
    const mock = createMockOrderPrisma([
      {
        id: 'ord-race',
        userId: 'u1',
        status: 'PLACED',
        placedAt: t0,
        acceptedAt: null,
        preparingAt: null,
        outForDeliveryAt: null,
        deliveredAt: null,
        cancelledAt: null,
      },
    ]);

    const now = new Date(t0.getTime() + 20_000);
    const [r1, r2, r3] = await Promise.all([
      syncSimulatedOrderStatus(mock.prisma, { orderId: 'ord-race', stepIntervalMs: 15_000, now }),
      syncSimulatedOrderStatus(mock.prisma, { orderId: 'ord-race', stepIntervalMs: 15_000, now }),
      syncSimulatedOrderStatus(mock.prisma, { orderId: 'ord-race', stepIntervalMs: 15_000, now }),
    ]);

    const changedCount = [r1, r2, r3].filter((r) => r.changed).length;
    expect(changedCount).toBe(1);
    expect(mock.get('ord-race').status).toBe('ACCEPTED');
  });
});

describe('Agent chat preferredLanguage schema (unit)', () => {
  it('accepts omitted preferredLanguage or en/hi/hinglish and rejects unsupported values', () => {
    expect(agentChatBodySchema.safeParse({ message: 'Hello' }).success).toBe(true);
    expect(
      agentChatBodySchema.safeParse({ message: 'Hello', preferredLanguage: 'en' }).success,
    ).toBe(true);
    expect(
      agentChatBodySchema.safeParse({ message: 'नमस्ते', preferredLanguage: 'hi' }).success,
    ).toBe(true);
    expect(
      agentChatBodySchema.safeParse({
        message: 'Mujhe pizza chahiye',
        preferredLanguage: 'hinglish',
      }).success,
    ).toBe(true);
    expect(
      agentChatBodySchema.safeParse({ message: 'Bonjour', preferredLanguage: 'fr' }).success,
    ).toBe(false);
  });
});
