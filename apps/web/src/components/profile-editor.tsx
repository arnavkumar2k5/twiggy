'use client';

import { useState, type FormEvent } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { ALLERGENS, DIETARY_PREFERENCES, SUPPORTED_CITIES } from '@twiggy/shared';
import { ArrowLeft, CheckCircle2, Loader2 } from 'lucide-react';
import type { Allergen, DietaryPreference, SessionData } from '@/lib/types';
import { AllergenBadge, DietBadge } from './diet-badge';

export function ProfileEditor({ initialSession }: { initialSession: SessionData }) {
  const router = useRouter();
  const [name, setName] = useState(initialSession.user.name);
  const [city, setCity] = useState(initialSession.profile.city);
  const [diet, setDiet] = useState<DietaryPreference>(initialSession.profile.diet);
  const [allergens, setAllergens] = useState<Allergen[]>(initialSession.profile.allergens);
  const [budget, setBudget] = useState(
    initialSession.profile.budgetInr ? String(initialSession.profile.budgetInr) : '',
  );
  const [deliveryAddress, setDeliveryAddress] = useState(
    initialSession.profile.deliveryAddress ?? '',
  );
  const [maxSpiceLevel, setMaxSpiceLevel] = useState(
    initialSession.profile.maxSpiceLevel !== null
      ? String(initialSession.profile.maxSpiceLevel)
      : '',
  );

  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const toggleAllergen = (item: Allergen) => {
    setAllergens((prev) =>
      prev.includes(item) ? prev.filter((a) => a !== item) : [...prev, item],
    );
  };

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setSaved(false);
    setError(null);

    const parsedBudget = budget.trim() ? Number(budget) : null;
    const parsedSpice = maxSpiceLevel.trim() ? Number(maxSpiceLevel) : null;

    try {
      const res = await fetch('/api/auth/me', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: name.trim(),
          city,
          diet,
          allergens,
          budgetInr: parsedBudget,
          deliveryAddress: deliveryAddress.trim() || null,
          maxSpiceLevel: parsedSpice,
        }),
      });
      const data = (await res.json()) as { error?: { message?: string } };
      if (!res.ok) {
        setError(data.error?.message ?? 'Could not save preferences.');
        return;
      }
      setSaved(true);
      router.refresh();
    } catch {
      setError('Could not save preferences. Please try again.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="min-h-dvh bg-canvas px-4 py-8">
      <div className="mx-auto max-w-2xl">
        <Link
          href="/"
          className="mb-4 inline-flex items-center gap-1.5 text-xs font-medium text-muted hover:text-ink"
        >
          <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />
          Back to Genie chat
        </Link>

        <div className="rounded-2xl border border-line bg-surface p-6 shadow-card sm:p-8">
          <div className="flex flex-wrap items-start justify-between gap-3 border-b border-line pb-5">
            <div>
              <h1 className="text-xl font-semibold text-ink">Profile &amp; food preferences</h1>
              <p className="mt-1 text-xs text-muted">{initialSession.user.email}</p>
            </div>
            <div className="flex flex-wrap gap-1.5">
              <DietBadge diet={diet} />
              {allergens.map((a) => (
                <AllergenBadge key={a} allergen={a} />
              ))}
            </div>
          </div>

          <form onSubmit={(e) => void handleSubmit(e)} className="mt-6 space-y-5">
            <div className="grid gap-4 sm:grid-cols-2">
              <div>
                <label htmlFor="name" className="mb-1.5 block text-xs font-semibold text-ink">
                  Name
                </label>
                <input
                  id="name"
                  required
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  className="w-full rounded-xl border border-line bg-canvas px-3.5 py-2.5 text-sm text-ink focus:border-brand focus:bg-surface"
                />
              </div>

              <div>
                <label htmlFor="city" className="mb-1.5 block text-xs font-semibold text-ink">
                  City
                </label>
                <select
                  id="city"
                  value={city}
                  onChange={(e) => setCity(e.target.value)}
                  className="w-full rounded-xl border border-line bg-canvas px-3.5 py-2.5 text-sm text-ink focus:border-brand focus:bg-surface"
                >
                  {SUPPORTED_CITIES.map((c) => (
                    <option key={c} value={c}>
                      {c}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            <div>
              <span className="mb-1.5 block text-xs font-semibold text-ink">
                Dietary preference
              </span>
              <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
                {DIETARY_PREFERENCES.map((option) => (
                  <button
                    key={option}
                    type="button"
                    onClick={() => setDiet(option)}
                    className={`rounded-xl border px-3 py-2 text-xs font-semibold capitalize transition ${
                      diet === option
                        ? 'border-brand bg-brand-soft text-brand'
                        : 'border-line bg-canvas text-ink/80 hover:bg-surface'
                    }`}
                  >
                    {option}
                  </button>
                ))}
              </div>
            </div>

            <div>
              <span className="mb-1.5 block text-xs font-semibold text-ink">
                Allergens to avoid
              </span>
              <div className="flex flex-wrap gap-1.5">
                {ALLERGENS.map((item) => {
                  const selected = allergens.includes(item);
                  return (
                    <button
                      key={item}
                      type="button"
                      onClick={() => toggleAllergen(item)}
                      className={`rounded-full border px-3 py-1 text-xs font-medium capitalize transition ${
                        selected
                          ? 'border-warn/40 bg-warn-soft text-warn'
                          : 'border-line bg-canvas text-muted hover:text-ink'
                      }`}
                    >
                      {selected ? '✓ ' : ''}
                      {item.replace(/_/g, ' ')}
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="grid gap-4 sm:grid-cols-2">
              <div>
                <label htmlFor="budget" className="mb-1.5 block text-xs font-semibold text-ink">
                  Default budget (₹)
                </label>
                <input
                  id="budget"
                  type="number"
                  min={50}
                  step={50}
                  value={budget}
                  onChange={(e) => setBudget(e.target.value)}
                  placeholder="Optional"
                  className="w-full rounded-xl border border-line bg-canvas px-3.5 py-2.5 text-sm text-ink placeholder:text-muted focus:border-brand focus:bg-surface"
                />
              </div>

              <div>
                <label htmlFor="spice" className="mb-1.5 block text-xs font-semibold text-ink">
                  Max spice level (0–5)
                </label>
                <input
                  id="spice"
                  type="number"
                  min={0}
                  max={5}
                  value={maxSpiceLevel}
                  onChange={(e) => setMaxSpiceLevel(e.target.value)}
                  placeholder="Optional"
                  className="w-full rounded-xl border border-line bg-canvas px-3.5 py-2.5 text-sm text-ink placeholder:text-muted focus:border-brand focus:bg-surface"
                />
              </div>
            </div>

            <div>
              <label htmlFor="address" className="mb-1.5 block text-xs font-semibold text-ink">
                Delivery address
              </label>
              <textarea
                id="address"
                rows={2}
                value={deliveryAddress}
                onChange={(e) => setDeliveryAddress(e.target.value)}
                placeholder="House / street / apartment / landmark"
                className="w-full rounded-xl border border-line bg-canvas px-3.5 py-2.5 text-sm text-ink placeholder:text-muted focus:border-brand focus:bg-surface"
              />
            </div>

            {error && (
              <div
                role="alert"
                className="rounded-xl border border-red-200 bg-red-50 px-3.5 py-2.5 text-xs text-red-700"
              >
                {error}
              </div>
            )}

            {saved && (
              <div className="flex items-center gap-2 rounded-xl border border-safe/20 bg-safe-soft px-3.5 py-2.5 text-xs font-medium text-safe">
                <CheckCircle2 className="h-4 w-4" aria-hidden="true" />
                Preferences saved. Genie and the backend will enforce them immediately.
              </div>
            )}

            <div className="flex justify-end">
              <button
                type="submit"
                disabled={saving}
                className="inline-flex items-center gap-2 rounded-xl bg-brand px-5 py-2.5 text-sm font-semibold text-white transition hover:bg-brand-hover disabled:opacity-50"
              >
                {saving && <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />}
                Save preferences
              </button>
            </div>
          </form>
        </div>
      </div>
    </div>
  );
}
