'use client';

import type { Allergen, DietaryPreference } from '@/lib/types';

const DIET_STYLES: Record<DietaryPreference, { label: string; className: string; dot: string }> = {
  veg: {
    label: 'Veg',
    className: 'bg-safe-soft text-safe border-safe/20',
    dot: 'bg-safe',
  },
  jain: {
    label: 'Jain',
    className: 'bg-emerald-50 text-emerald-800 border-emerald-200',
    dot: 'bg-emerald-600',
  },
  eggetarian: {
    label: 'Eggetarian',
    className: 'bg-amber-50 text-amber-800 border-amber-200',
    dot: 'bg-amber-500',
  },
  nonveg: {
    label: 'Non-Veg',
    className: 'bg-red-50 text-red-700 border-red-200',
    dot: 'bg-red-600',
  },
};

export function DietBadge({ diet }: { diet: DietaryPreference }) {
  const style = DIET_STYLES[diet];
  return (
    <span
      className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-xs font-medium ${style.className}`}
    >
      <span className={`h-1.5 w-1.5 rounded-full ${style.dot}`} aria-hidden="true" />
      {style.label}
    </span>
  );
}

export function AllergenBadge({ allergen }: { allergen: Allergen | string }) {
  return (
    <span className="inline-flex items-center rounded-full border border-warn/20 bg-warn-soft px-2 py-0.5 text-[11px] font-medium text-warn">
      No {allergen.replace(/_/g, ' ')}
    </span>
  );
}
