'use client';

import { Check, XCircle } from 'lucide-react';
import { ORDER_LIFECYCLE_STEPS, getOrderStepIndex } from '@/lib/order-status';
import type { OrderStatus } from '@/lib/types';

export function OrderStepper({
  status,
  cancellationReason,
}: {
  status: OrderStatus;
  cancellationReason?: string | null;
}) {
  if (status === 'CANCELLED') {
    return (
      <div className="flex items-start gap-3 rounded-2xl border border-red-200 bg-red-50 p-4 text-red-800">
        <XCircle className="mt-0.5 h-5 w-5 shrink-0" aria-hidden="true" />
        <div>
          <p className="text-sm font-semibold">Order cancelled</p>
          <p className="mt-0.5 text-xs text-red-700">
            {cancellationReason ?? 'This order was cancelled before preparation started.'}
          </p>
        </div>
      </div>
    );
  }

  const activeIndex = Math.max(0, getOrderStepIndex(status));

  return (
    <ol className="space-y-4">
      {ORDER_LIFECYCLE_STEPS.map((step, index) => {
        const completed = index < activeIndex || status === 'DELIVERED';
        const current = index === activeIndex && status !== 'DELIVERED';
        return (
          <li key={step.status} className="relative flex items-start gap-3.5">
            {index < ORDER_LIFECYCLE_STEPS.length - 1 && (
              <span
                className={`absolute left-[13px] top-7 h-7 w-0.5 ${
                  index < activeIndex ? 'bg-safe' : 'bg-line'
                }`}
                aria-hidden="true"
              />
            )}
            <span
              className={`flex h-7 w-7 shrink-0 items-center justify-center rounded-full border-2 text-xs font-semibold ${
                completed
                  ? 'border-safe bg-safe text-white'
                  : current
                    ? 'border-brand bg-brand-soft text-brand'
                    : 'border-line bg-surface text-muted'
              }`}
            >
              {completed ? <Check className="h-3.5 w-3.5" aria-hidden="true" /> : index + 1}
            </span>
            <div className="pt-0.5">
              <p
                className={`text-sm font-semibold ${completed || current ? 'text-ink' : 'text-muted'}`}
              >
                {step.label}
              </p>
              <p className="text-xs text-muted">{step.description}</p>
            </div>
          </li>
        );
      })}
    </ol>
  );
}
