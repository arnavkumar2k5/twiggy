'use client';

import { useState } from 'react';
import { AlertTriangle, Clock, Loader2, ShieldCheck, X } from 'lucide-react';
import { formatInr } from '@/lib/order-status';
import type { OrderPreviewData } from '@/lib/types';
import { AllergenBadge, DietBadge } from './diet-badge';

interface OrderPreviewModalProps {
  preview: OrderPreviewData;
  submitting: boolean;
  error: string | null;
  onClose: () => void;
  onConfirm: (confirmHighValue: boolean) => Promise<void>;
}

export function OrderPreviewModal({
  preview,
  submitting,
  error,
  onClose,
  onConfirm,
}: OrderPreviewModalProps) {
  const [highValueChecked, setHighValueChecked] = useState(false);
  const canConfirm = !preview.requiresExtraConfirmation || highValueChecked;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-ink/40 p-4 backdrop-blur-xs"
      role="dialog"
      aria-modal="true"
      aria-labelledby="order-preview-title"
    >
      <div className="flex max-h-[90vh] w-full max-w-lg flex-col overflow-hidden rounded-2xl border border-line bg-surface shadow-2xl">
        <div className="flex items-center justify-between border-b border-line px-5 py-4">
          <div>
            <h2 id="order-preview-title" className="text-lg font-semibold text-ink">
              Confirm your order
            </h2>
            <p className="text-xs text-muted">
              Review all items and totals before placing your order.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            disabled={submitting}
            className="rounded-lg p-1.5 text-muted hover:bg-canvas hover:text-ink"
            aria-label="Close order preview"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <div className="flex-1 space-y-4 overflow-y-auto px-5 py-4">
          <div className="rounded-xl border border-line bg-canvas p-3.5">
            <div className="flex items-center justify-between gap-2">
              <div>
                <p className="font-semibold text-ink">{preview.restaurant.name}</p>
                <p className="text-xs text-muted">
                  {preview.restaurant.cuisine} · {preview.restaurant.city}
                </p>
              </div>
              <span className="inline-flex items-center gap-1 rounded-full bg-safe-soft px-2.5 py-0.5 text-xs font-medium text-safe">
                <Clock className="h-3.5 w-3.5" aria-hidden="true" />~{preview.eta.estimatedMinutes}{' '}
                min
              </span>
            </div>
            <p className="mt-2 text-xs text-muted">{preview.eta.disclaimer}</p>
          </div>

          <div className="space-y-2">
            <h3 className="text-xs font-semibold uppercase tracking-wide text-muted">Items</h3>
            <ul className="divide-y divide-line rounded-xl border border-line bg-surface">
              {preview.items.map((item) => (
                <li
                  key={item.dishId}
                  className="flex items-center justify-between gap-3 px-3.5 py-2.5 text-sm"
                >
                  <div className="min-w-0">
                    <p className="truncate font-medium text-ink">
                      {item.quantity}× {item.name}
                    </p>
                    <p className="text-xs text-muted">
                      {formatInr(item.unitPriceInr)} each · {item.vegType}
                      {item.jainFriendly ? ' (Jain)' : ''}
                    </p>
                  </div>
                  <span className="shrink-0 font-medium text-ink">
                    {formatInr(item.lineTotalInr)}
                  </span>
                </li>
              ))}
            </ul>
          </div>

          <div className="flex flex-wrap items-center gap-1.5 rounded-xl border border-safe/20 bg-safe-soft/70 px-3.5 py-2.5 text-xs text-safe">
            <ShieldCheck className="h-4 w-4 shrink-0" aria-hidden="true" />
            <span className="font-medium">Dietary &amp; allergen check passed:</span>
            <DietBadge diet={preview.compliance.diet} />
            {preview.compliance.allergensChecked.map((a) => (
              <AllergenBadge key={a} allergen={a} />
            ))}
          </div>

          <div className="space-y-1.5 rounded-xl border border-line bg-canvas px-4 py-3 text-sm">
            <div className="flex justify-between text-muted">
              <span>Delivery to</span>
              <span className="max-w-[60%] truncate text-right text-ink">
                {preview.delivery.address}
              </span>
            </div>
            <div className="flex justify-between text-muted">
              <span>Subtotal</span>
              <span className="text-ink">{formatInr(preview.pricing.subtotalInr)}</span>
            </div>
            <div className="flex justify-between text-muted">
              <span>Delivery fee</span>
              <span className="text-ink">
                {preview.pricing.deliveryFeeInr === 0
                  ? 'FREE'
                  : formatInr(preview.pricing.deliveryFeeInr)}
              </span>
            </div>
            <div className="flex justify-between border-t border-line pt-2 text-base font-semibold text-ink">
              <span>Total</span>
              <span>{formatInr(preview.pricing.totalInr)}</span>
            </div>
          </div>

          {preview.requiresExtraConfirmation && (
            <div className="rounded-xl border border-warn/30 bg-warn-soft p-3.5 text-sm text-warn">
              <div className="flex items-start gap-2">
                <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
                <div>
                  <p className="font-semibold">
                    High-value order above {formatInr(preview.highValueThresholdInr)}
                  </p>
                  <p className="mt-0.5 text-xs">
                    This order totals {formatInr(preview.pricing.totalInr)}. Please confirm that you
                    want to proceed with this amount.
                  </p>
                </div>
              </div>
              <label className="mt-3 flex cursor-pointer items-center gap-2 text-xs font-medium text-ink">
                <input
                  type="checkbox"
                  checked={highValueChecked}
                  onChange={(e) => setHighValueChecked(e.target.checked)}
                  className="h-4 w-4 rounded border-line text-brand focus:ring-brand"
                />
                I confirm placing this {formatInr(preview.pricing.totalInr)} order.
              </label>
            </div>
          )}

          {error && (
            <div
              role="alert"
              className="rounded-xl border border-red-200 bg-red-50 px-3.5 py-2.5 text-xs text-red-700"
            >
              {error}
            </div>
          )}
        </div>

        <div className="flex items-center justify-end gap-2.5 border-t border-line bg-canvas/50 px-5 py-3.5">
          <button
            type="button"
            onClick={onClose}
            disabled={submitting}
            className="rounded-xl border border-line bg-surface px-4 py-2 text-sm font-medium text-ink hover:bg-canvas disabled:opacity-50"
          >
            Cancel
          </button>
          <button
            type="button"
            disabled={!canConfirm || submitting}
            onClick={() => void onConfirm(highValueChecked)}
            className="inline-flex items-center gap-2 rounded-xl bg-brand px-4 py-2 text-sm font-semibold text-white shadow-xs transition hover:bg-brand-hover disabled:cursor-not-allowed disabled:opacity-50"
          >
            {submitting && <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />}
            Place order · {formatInr(preview.pricing.totalInr)}
          </button>
        </div>
      </div>
    </div>
  );
}
