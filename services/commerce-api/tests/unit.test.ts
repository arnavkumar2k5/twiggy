import { describe, expect, it } from 'vitest';
import {
  getNextLinearStatus,
  isOrderCancellable,
  isValidOrderTransition,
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
