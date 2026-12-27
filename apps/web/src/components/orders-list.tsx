'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { ArrowLeft, ChevronRight, Loader2, Package } from 'lucide-react';
import { formatInr, formatOrderStatusLabel } from '@/lib/order-status';
import type { OrderData } from '@/lib/types';

export function OrdersList() {
  const [orders, setOrders] = useState<OrderData[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    const load = async () => {
      try {
        const res = await fetch('/api/orders?limit=30', { cache: 'no-store' });
        const data = (await res.json()) as { items?: OrderData[]; error?: { message: string } };
        if (!res.ok) {
          if (active) setError(data.error?.message ?? 'Could not load orders.');
          return;
        }
        if (active) setOrders(data.items ?? []);
      } catch {
        if (active) setError('Could not load orders.');
      } finally {
        if (active) setLoading(false);
      }
    };
    void load();
    return () => {
      active = false;
    };
  }, []);

  return (
    <div className="min-h-dvh bg-canvas px-4 py-8">
      <div className="mx-auto max-w-3xl">
        <Link
          href="/"
          className="mb-4 inline-flex items-center gap-1.5 text-xs font-medium text-muted hover:text-ink"
        >
          <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />
          Back to Genie chat
        </Link>

        <div className="mb-6 flex items-center justify-between">
          <div>
            <h1 className="text-2xl font-semibold text-ink">Order history</h1>
            <p className="mt-1 text-xs text-muted">Track active and past Twiggy Genie orders.</p>
          </div>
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
        ) : orders.length === 0 ? (
          <div className="rounded-2xl border border-line bg-surface p-12 text-center shadow-card">
            <div className="mx-auto mb-3 flex h-12 w-12 items-center justify-center rounded-2xl bg-canvas text-muted">
              <Package className="h-6 w-6" aria-hidden="true" />
            </div>
            <p className="text-sm font-semibold text-ink">No orders yet</p>
            <p className="mt-1 text-xs text-muted">
              Ask Genie to find something delicious and confirm your first order.
            </p>
            <Link
              href="/"
              className="mt-4 inline-flex rounded-xl bg-brand px-4 py-2 text-xs font-semibold text-white hover:bg-brand-hover"
            >
              Start chatting
            </Link>
          </div>
        ) : (
          <ul className="space-y-3">
            {orders.map((order) => (
              <li key={order.id}>
                <Link
                  href={`/orders/${order.id}`}
                  className="flex items-center justify-between gap-4 rounded-2xl border border-line bg-surface p-5 shadow-card transition hover:border-brand/40"
                >
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <p className="font-semibold text-ink">
                        {order.restaurant?.name ?? order.restaurantId}
                      </p>
                      <span
                        className={`rounded-full px-2.5 py-0.5 text-[11px] font-semibold ${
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
                    <p className="mt-1 truncate text-xs text-muted">
                      {order.items?.map((i) => `${i.quantity}× ${i.dishName}`).join(', ') ??
                        'Order items'}
                    </p>
                    <p className="mt-1 text-[11px] text-muted">
                      {new Date(order.timestamps.createdAt).toLocaleString()}
                    </p>
                  </div>

                  <div className="flex shrink-0 items-center gap-3">
                    <span className="text-sm font-semibold text-ink">
                      {formatInr(order.totalInr)}
                    </span>
                    <ChevronRight className="h-4 w-4 text-muted" aria-hidden="true" />
                  </div>
                </Link>
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  );
}
