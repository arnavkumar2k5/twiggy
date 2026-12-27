'use client';

import { useState, type FormEvent } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { ALLERGENS, DIETARY_PREFERENCES, SUPPORTED_CITIES } from '@twiggy/shared';
import { Loader2, Sparkles } from 'lucide-react';
import { fetchWithBackendWakeUp } from '@/lib/cold-start';
import type { Allergen, DietaryPreference } from '@/lib/types';

export function SignupForm() {
  const router = useRouter();
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [city, setCity] = useState<string>(SUPPORTED_CITIES[0]);
  const [diet, setDiet] = useState<DietaryPreference>('veg');
  const [allergens, setAllergens] = useState<Allergen[]>([]);
  const [budget, setBudget] = useState('500');
  const [deliveryAddress, setDeliveryAddress] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [wakingMessage, setWakingMessage] = useState<string | null>(null);
  const [canRetry, setCanRetry] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const toggleAllergen = (item: Allergen) => {
    setAllergens((prev) =>
      prev.includes(item) ? prev.filter((a) => a !== item) : [...prev, item],
    );
  };

  const performSignup = async () => {
    setSubmitting(true);
    setError(null);
    setCanRetry(false);
    setWakingMessage(null);

    try {
      const parsedBudget = Number(budget);
      const res = await fetchWithBackendWakeUp(
        '/api/auth/signup',
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            name,
            email,
            password,
            city,
            diet,
            allergens,
            ...(Number.isInteger(parsedBudget) && parsedBudget > 0 ? { budget: parsedBudget } : {}),
            ...(deliveryAddress.trim() ? { deliveryAddress: deliveryAddress.trim() } : {}),
          }),
        },
        {
          onWakingUp: (msg) => setWakingMessage(msg),
          onAwake: () => setWakingMessage(null),
        },
      );
      const data = (await res.json()) as { error?: { message?: string } };
      if (!res.ok) {
        setError(data.error?.message ?? 'Could not create account.');
        setCanRetry(res.status >= 502 && res.status <= 504);
        return;
      }
      router.push('/');
      router.refresh();
    } catch (err) {
      setError(
        err instanceof Error && err.message
          ? err.message
          : 'Could not create account. Please try again.',
      );
      setCanRetry(true);
    } finally {
      setWakingMessage(null);
      setSubmitting(false);
    }
  };

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    await performSignup();
  };

  return (
    <div className="flex min-h-dvh items-center justify-center bg-canvas px-4 py-10">
      <div className="w-full max-w-lg rounded-2xl border border-line bg-surface p-8 shadow-card">
        <div className="mb-6 flex items-center gap-2.5">
          <span className="flex h-10 w-10 items-center justify-center rounded-xl bg-brand text-white">
            <Sparkles className="h-5 w-5" aria-hidden="true" />
          </span>
          <div>
            <h1 className="text-xl font-semibold text-ink">Create your account</h1>
            <p className="text-xs text-muted">
              Set your dietary profile so Genie keeps every order safe
            </p>
          </div>
        </div>

        <form onSubmit={(e) => void handleSubmit(e)} className="space-y-4">
          <div className="grid gap-4 sm:grid-cols-2">
            <div>
              <label htmlFor="name" className="mb-1.5 block text-xs font-semibold text-ink">
                Full name
              </label>
              <input
                id="name"
                required
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="Aarav Mehta"
                className="w-full rounded-xl border border-line bg-canvas px-3.5 py-2.5 text-sm text-ink placeholder:text-muted focus:border-brand focus:bg-surface"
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

          <div className="grid gap-4 sm:grid-cols-2">
            <div>
              <label htmlFor="email" className="mb-1.5 block text-xs font-semibold text-ink">
                Email
              </label>
              <input
                id="email"
                type="email"
                required
                autoComplete="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="you@example.com"
                className="w-full rounded-xl border border-line bg-canvas px-3.5 py-2.5 text-sm text-ink placeholder:text-muted focus:border-brand focus:bg-surface"
              />
            </div>

            <div>
              <label htmlFor="password" className="mb-1.5 block text-xs font-semibold text-ink">
                Password (min 8 chars)
              </label>
              <input
                id="password"
                type="password"
                required
                minLength={8}
                autoComplete="new-password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="••••••••"
                className="w-full rounded-xl border border-line bg-canvas px-3.5 py-2.5 text-sm text-ink placeholder:text-muted focus:border-brand focus:bg-surface"
              />
            </div>
          </div>

          <div>
            <span className="mb-1.5 block text-xs font-semibold text-ink">Dietary preference</span>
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
              Allergens to avoid (optional)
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

          <div className="grid gap-4 sm:grid-cols-3">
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
                className="w-full rounded-xl border border-line bg-canvas px-3.5 py-2.5 text-sm text-ink focus:border-brand focus:bg-surface"
              />
            </div>

            <div className="sm:col-span-2">
              <label htmlFor="address" className="mb-1.5 block text-xs font-semibold text-ink">
                Delivery address (optional)
              </label>
              <input
                id="address"
                value={deliveryAddress}
                onChange={(e) => setDeliveryAddress(e.target.value)}
                placeholder="House / street / landmark"
                className="w-full rounded-xl border border-line bg-canvas px-3.5 py-2.5 text-sm text-ink placeholder:text-muted focus:border-brand focus:bg-surface"
              />
            </div>
          </div>

          {wakingMessage && (
            <div
              role="status"
              aria-live="polite"
              className="flex items-center gap-2 rounded-xl border border-brand/30 bg-brand-soft/60 px-3.5 py-2.5 text-xs text-ink"
            >
              <Loader2
                className="h-3.5 w-3.5 shrink-0 animate-spin text-brand"
                aria-hidden="true"
              />
              <span>{wakingMessage}</span>
            </div>
          )}

          {error && (
            <div
              role="alert"
              className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-red-200 bg-red-50 px-3.5 py-2.5 text-xs text-red-700"
            >
              <span>{error}</span>
              {canRetry && (
                <button
                  type="button"
                  onClick={() => void performSignup()}
                  disabled={submitting}
                  className="rounded-lg bg-surface px-2.5 py-1 text-[11px] font-semibold text-red-700 ring-1 ring-red-200 hover:bg-red-100 disabled:opacity-50"
                >
                  Retry
                </button>
              )}
            </div>
          )}

          <button
            type="submit"
            disabled={submitting}
            className="flex w-full items-center justify-center gap-2 rounded-xl bg-brand px-4 py-2.5 text-sm font-semibold text-white transition hover:bg-brand-hover disabled:opacity-50"
          >
            {submitting && <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />}
            Create account &amp; start chatting
          </button>
        </form>

        <p className="mt-6 text-center text-xs text-muted">
          Already have an account?{' '}
          <Link href="/login" className="font-semibold text-brand hover:underline">
            Sign in
          </Link>
        </p>
      </div>
    </div>
  );
}
