'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { ArrowLeft, CheckCircle2, Clock, Loader2, RefreshCw, XCircle } from 'lucide-react';
import {
  formatInr,
  formatOrderStatusLabel,
  getOrderDeliveryDisplay,
  isCancellableOrderStatus,
  isTerminalOrderStatus,
} from '@/lib/order-status';
import type { OrderData } from '@/lib/types';
import { OrderStepper } from './order-stepper';

const POLL_INTERVAL_MS = 4000;
const COUNTDOWN_TICK_MS = 60_000;
const SIMULATED_COUNTDOWN_TICK_MS = 1000;

export function OrderDetailView({ orderId }: { orderId: string }) {
  const [order, setOrder] = useState<OrderData | null>(null);
  const [loading, setLoading] = useState(true);
  const [cancelling, setCancelling] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [nowMs, setNowMs] = useState<number>(() => Date.now());
  const requestSeqRef = useRef(0);

  const fetchOrder = useCallback(async () => {
    const seq = ++requestSeqRef.current;
    try {
      const res = await fetch(`/api/orders/${orderId}`, { cache: 'no-store' });
      const data = (await res.json()) as OrderData & { error?: { message: string } };
      // Discard stale responses if a newer poll or cancellation completed meanwhile.
      if (seq !== requestSeqRef.current) return;
      if (!res.ok) {
        setError(data.error?.message ?? 'Could not load order.');
        return;
      }
      setOrder(data);
      setNowMs(Date.now());
      setError(null);
    } catch {
      if (seq !== requestSeqRef.current) return;
      setError('Could not load order.');
    } finally {
      if (seq === requestSeqRef.current) {
        setLoading(false);
      }
    }
  }, [orderId]);

  useEffect(() => {
    void fetchOrder();
  }, [fetchOrder]);

  // Poll strictly while the order is active and simulation is enabled; stop at DELIVERED / CANCELLED.
  const orderStatus = order?.status;
  const simulationEnabled = order?.simulation?.enabled;
  useEffect(() => {
    if (!orderStatus || isTerminalOrderStatus(orderStatus) || simulationEnabled === false) {
      return;
    }
    const timer = setInterval(() => {
      void fetchOrder();
    }, POLL_INTERVAL_MS);
    return () => clearInterval(timer);
  }, [orderStatus, simulationEnabled, fetchOrder]);

  // Tick remaining ETA countdown smoothly (1s in simulated mode, 60s otherwise) while active.
  useEffect(() => {
    if (!orderStatus || isTerminalOrderStatus(orderStatus)) {
      return;
    }
    const tickMs = simulationEnabled ? SIMULATED_COUNTDOWN_TICK_MS : COUNTDOWN_TICK_MS;
    const countdownTimer = setInterval(() => {
      setNowMs(Date.now());
    }, tickMs);
    return () => clearInterval(countdownTimer);
  }, [orderStatus, simulationEnabled]);

  const deliveryDisplay = order ? getOrderDeliveryDisplay(order, nowMs) : null;

  const handleCancel = async () => {
    if (!order) return;
    setCancelling(true);
    setError(null);
    // Invalidate any in-flight poll so it cannot overwrite the cancelled state.
    requestSeqRef.current++;
    try {
      const res = await fetch(`/api/orders/${order.id}/cancel`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ reason: 'Cancelled by customer' }),
      });
      const data = (await res.json()) as OrderData & { error?: { message: string } };
      if (!res.ok) {
        setError(data.error?.message ?? 'Could not cancel order.');
        return;
      }
      setOrder(data);
    } catch {
      setError('Could not cancel order.');
    } finally {
      setCancelling(false);
    }
  };

  return (
    <div className="min-h-dvh bg-canvas px-4 py-8">
      <div className="mx-auto max-w-2xl">
        <div className="mb-4 flex items-center justify-between gap-2">
          <Link
            href="/orders"
            className="inline-flex items-center gap-1.5 text-xs font-medium text-muted hover:text-ink"
          >
            <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />
            All orders
          </Link>
          {order &&
            !isTerminalOrderStatus(order.status) &&
            (order.simulation?.enabled === false ? (
              <span className="inline-flex items-center gap-1.5 text-[11px] text-muted">
                Manual status mode
              </span>
            ) : (
              <span className="inline-flex items-center gap-1.5 text-[11px] text-muted">
                <RefreshCw className="h-3 w-3 animate-spin text-brand" aria-hidden="true" />
                Auto-updating status
              </span>
            ))}
        </div>

        {error && (
          <div
            role="alert"
            className="mb-4 rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-xs text-red-700"
          >
            {error}
          </div>
        )}

        {loading ? (
          <div className="flex justify-center py-16 text-muted">
            <Loader2 className="h-6 w-6 animate-spin" aria-hidden="true" />
          </div>
        ) : !order ? (
          <div className="rounded-2xl border border-line bg-surface p-8 text-center text-sm text-muted">
            Order not found.
          </div>
        ) : (
          <div className="space-y-5">
            <div className="rounded-2xl border border-line bg-surface p-6 shadow-card">
              <div className="flex flex-wrap items-start justify-between gap-3 border-b border-line pb-4">
                <div>
                  <h1 className="text-xl font-semibold text-ink">
                    {order.restaurant?.name ?? order.restaurantId}
                  </h1>
                  <p className="mt-0.5 text-xs text-muted">
                    Order ID: <span className="font-mono">{order.id}</span>
                  </p>
                </div>
                <span
                  className={`rounded-full px-3 py-1 text-xs font-semibold ${
                    order.status === 'DELIVERED'
                      ? 'bg-safe-soft text-safe'
                      : order.status === 'CANCELLED'
                        ? 'bg-red-50 text-red-700'
                        : 'bg-brand-soft text-brand'
                  }`}
                >
                  {formatOrderStatusLabel(order.status)}
                </span>
              </div>

              {deliveryDisplay && deliveryDisplay.kind !== 'unavailable' && (
                <div
                  className={`mt-4 inline-flex items-center gap-1.5 rounded-xl px-3 py-1.5 text-xs font-medium ${
                    deliveryDisplay.kind === 'delivered'
                      ? 'bg-safe-soft text-safe'
                      : deliveryDisplay.kind === 'cancelled'
                        ? 'bg-red-50 text-red-700'
                        : 'bg-canvas text-ink'
                  }`}
                >
                  {deliveryDisplay.kind === 'delivered' ? (
                    <CheckCircle2 className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                  ) : deliveryDisplay.kind === 'cancelled' ? (
                    <XCircle className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                  ) : (
                    <Clock className="h-3.5 w-3.5 shrink-0 text-brand" aria-hidden="true" />
                  )}
                  <span>{deliveryDisplay.label}</span>
                </div>
              )}

              <div className="mt-6">
                <OrderStepper status={order.status} cancellationReason={order.cancellationReason} />
              </div>

              {isCancellableOrderStatus(order.status) && (
                <div className="mt-6 border-t border-line pt-4">
                  <button
                    type="button"
                    onClick={() => void handleCancel()}
                    disabled={cancelling}
                    className="inline-flex items-center gap-2 rounded-xl border border-red-200 bg-red-50 px-4 py-2 text-xs font-semibold text-red-700 transition hover:bg-red-100 disabled:opacity-50"
                  >
                    {cancelling && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                    Cancel order
                  </button>
                </div>
              )}
            </div>

            <div className="rounded-2xl border border-line bg-surface p-6 shadow-card">
              <h2 className="text-sm font-semibold text-ink">Order summary</h2>
              <ul className="mt-3 divide-y divide-line text-sm">
                {(order.items ?? []).map((item) => (
                  <li key={item.id} className="flex justify-between py-2.5">
                    <span className="text-ink">
                      {item.quantity}× {item.dishName}
                    </span>
                    <span className="font-medium text-ink">{formatInr(item.lineTotalInr)}</span>
                  </li>
                ))}
              </ul>
              <div className="mt-3 space-y-1.5 border-t border-line pt-3 text-xs">
                <div className="flex justify-between text-muted">
                  <span>Delivery address</span>
                  <span className="text-right text-ink">{order.deliveryAddress}</span>
                </div>
                {deliveryDisplay?.estimatedTotalMinutes !== null &&
                  deliveryDisplay?.estimatedTotalMinutes !== undefined && (
                    <div className="flex justify-between text-muted">
                      <span>Original estimate</span>
                      <span className="text-ink">~{deliveryDisplay.estimatedTotalMinutes} min</span>
                    </div>
                  )}
                <div className="flex justify-between text-muted">
                  <span>Subtotal</span>
                  <span className="text-ink">{formatInr(order.subtotalInr)}</span>
                </div>
                <div className="flex justify-between text-muted">
                  <span>Delivery fee</span>
                  <span className="text-ink">
                    {order.deliveryFeeInr === 0 ? 'FREE' : formatInr(order.deliveryFeeInr)}
                  </span>
                </div>
                <div className="flex justify-between border-t border-line pt-2 text-sm font-semibold text-ink">
                  <span>Total</span>
                  <span>{formatInr(order.totalInr)}</span>
                </div>
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
