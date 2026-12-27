import { DELIVERY_FEE_FLAT_INR, FREE_DELIVERY_THRESHOLD_INR } from '@twiggy/shared';

export interface PricedLineInput {
  unitPriceInr: number;
  quantity: number;
}

export interface OrderTotals {
  subtotalInr: number;
  deliveryFeeInr: number;
  totalInr: number;
}

/**
 * Computes authoritative server-side order totals in whole Indian rupees (INR).
 * Free delivery applies when subtotal >= ₹500; otherwise flat ₹30.
 */
export function computeOrderTotals(items: readonly PricedLineInput[]): OrderTotals {
  const subtotalInr = items.reduce((sum, item) => sum + item.unitPriceInr * item.quantity, 0);
  const deliveryFeeInr =
    subtotalInr === 0 || subtotalInr >= FREE_DELIVERY_THRESHOLD_INR ? 0 : DELIVERY_FEE_FLAT_INR;
  return {
    subtotalInr,
    deliveryFeeInr,
    totalInr: subtotalInr + deliveryFeeInr,
  };
}
