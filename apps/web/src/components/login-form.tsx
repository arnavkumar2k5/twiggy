'use client';

import { useState, type FormEvent } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { Loader2, Sparkles } from 'lucide-react';
import { fetchWithBackendWakeUp } from '@/lib/cold-start';

export function LoginForm() {
  const router = useRouter();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [wakingMessage, setWakingMessage] = useState<string | null>(null);
  const [canRetry, setCanRetry] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const performLogin = async () => {
    setSubmitting(true);
    setError(null);
    setCanRetry(false);
    setWakingMessage(null);

    try {
      const res = await fetchWithBackendWakeUp(
        '/api/auth/login',
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ email, password }),
        },
        {
          onWakingUp: (msg) => setWakingMessage(msg),
          onAwake: () => setWakingMessage(null),
        },
      );
      const data = (await res.json()) as { error?: { code?: string; message?: string } };
      if (!res.ok) {
        setError(data.error?.message ?? 'Invalid email or password.');
        setCanRetry(res.status >= 502 && res.status <= 504);
        return;
      }
      router.push('/');
      router.refresh();
    } catch (err) {
      setError(
        err instanceof Error && err.message ? err.message : 'Could not sign in. Please try again.',
      );
      setCanRetry(true);
    } finally {
      setWakingMessage(null);
      setSubmitting(false);
    }
  };

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    await performLogin();
  };

  return (
    <div className="flex min-h-dvh items-center justify-center bg-canvas px-4 py-12">
      <div className="w-full max-w-md rounded-2xl border border-line bg-surface p-8 shadow-card">
        <div className="mb-6 flex items-center gap-2.5">
          <span className="flex h-10 w-10 items-center justify-center rounded-xl bg-brand text-white">
            <Sparkles className="h-5 w-5" aria-hidden="true" />
          </span>
          <div>
            <h1 className="text-xl font-semibold text-ink">Twiggy Genie</h1>
            <p className="text-xs text-muted">Sign in to your food assistant</p>
          </div>
        </div>

        <form onSubmit={(e) => void handleSubmit(e)} className="space-y-4">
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
              Password
            </label>
            <input
              id="password"
              type="password"
              required
              autoComplete="current-password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder="••••••••"
              className="w-full rounded-xl border border-line bg-canvas px-3.5 py-2.5 text-sm text-ink placeholder:text-muted focus:border-brand focus:bg-surface"
            />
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
                  onClick={() => void performLogin()}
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
            Sign in
          </button>
        </form>

        <p className="mt-6 text-center text-xs text-muted">
          New to Twiggy Genie?{' '}
          <Link href="/signup" className="font-semibold text-brand hover:underline">
            Create an account
          </Link>
        </p>
      </div>
    </div>
  );
}
