export const WAKING_UP_MESSAGE = 'Waking up the backend… This may take up to a minute.';
export const BACKEND_UNREACHABLE_MESSAGE =
  'Unable to reach the Twiggy Genie backend service. Please try again.';

export const DEFAULT_WAKE_MAX_WAIT_MS = 75_000;
export const DEFAULT_WAKE_PROBE_TIMEOUT_MS = 10_000;
export const DEFAULT_WAKE_BACKOFF_MS: readonly number[] = [2000, 3000, 5000, 5000];

export class ColdStartTimeoutError extends Error {
  public readonly code = 'BACKEND_UNAVAILABLE';

  constructor(message: string = BACKEND_UNREACHABLE_MESSAGE) {
    super(message);
    this.name = 'ColdStartTimeoutError';
  }
}

export function isTransientColdStartStatus(status: number, errorCode?: unknown): boolean {
  if (status === 503 || status === 504) {
    return true;
  }
  return status === 502 && errorCode === 'BACKEND_UNAVAILABLE';
}

async function readErrorCode(response: Response): Promise<unknown> {
  try {
    const payload = (await response.clone().json()) as { error?: { code?: unknown } } | null;
    return payload?.error?.code;
  } catch {
    return undefined;
  }
}

function createAbortError(): Error {
  const err = new Error('The operation was aborted.');
  err.name = 'AbortError';
  return err;
}

function sleepWithAbort(ms: number, signal?: AbortSignal): Promise<void> {
  if (signal?.aborted) {
    return Promise.reject(createAbortError());
  }
  return new Promise((resolve, reject) => {
    const onAbort = () => {
      clearTimeout(timer);
      reject(createAbortError());
    };
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    signal?.addEventListener('abort', onAbort, { once: true });
  });
}

function combineSignals(
  callerSignal: AbortSignal | undefined,
  timeoutMs: number,
): { signal: AbortSignal; cleanup: () => void } {
  const controller = new AbortController();
  const onCallerAbort = () => controller.abort();
  if (callerSignal?.aborted) {
    controller.abort();
  } else {
    callerSignal?.addEventListener('abort', onCallerAbort, { once: true });
  }
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  return {
    signal: controller.signal,
    cleanup: () => {
      clearTimeout(timer);
      callerSignal?.removeEventListener('abort', onCallerAbort);
    },
  };
}

export interface WaitForBackendOptions {
  healthUrl?: string;
  maxWaitMs?: number;
  probeTimeoutMs?: number;
  backoffMs?: readonly number[];
  signal?: AbortSignal;
  fetchImpl?: typeof fetch;
  now?: () => number;
  sleep?: (ms: number, signal?: AbortSignal) => Promise<void>;
}

/**
 * Polls the idempotent `/api/health` endpoint with bounded backoff until the
 * sleeping backend wakes up (200 OK) or `maxWaitMs` expires.
 */
export async function waitForBackendWakeUp(options: WaitForBackendOptions = {}): Promise<boolean> {
  const healthUrl = options.healthUrl ?? '/api/health';
  const maxWaitMs = options.maxWaitMs ?? DEFAULT_WAKE_MAX_WAIT_MS;
  const probeTimeoutMs = options.probeTimeoutMs ?? DEFAULT_WAKE_PROBE_TIMEOUT_MS;
  const backoffMs = options.backoffMs ?? DEFAULT_WAKE_BACKOFF_MS;
  const fetchFn = options.fetchImpl ?? fetch;
  const now = options.now ?? Date.now;
  const sleepFn = options.sleep ?? sleepWithAbort;

  const deadline = now() + maxWaitMs;
  let attempt = 0;

  while (now() < deadline) {
    if (options.signal?.aborted) {
      throw createAbortError();
    }

    const remaining = Math.max(1, deadline - now());
    const probeBudget = Math.min(probeTimeoutMs, remaining);
    const { signal, cleanup } = combineSignals(options.signal, probeBudget);

    try {
      const res = await fetchFn(healthUrl, {
        method: 'GET',
        cache: 'no-store',
        signal,
      });
      if (res.ok) {
        return true;
      }
    } catch {
      if (options.signal?.aborted) {
        throw createAbortError();
      }
    } finally {
      cleanup();
    }

    const timeLeft = deadline - now();
    if (timeLeft <= 0) {
      break;
    }

    const delay = backoffMs[Math.min(attempt, backoffMs.length - 1)] ?? 5000;
    attempt++;
    await sleepFn(Math.min(delay, timeLeft), options.signal);
  }

  return false;
}

export interface FetchWithWakeUpOptions extends WaitForBackendOptions {
  /**
   * When false, network errors thrown before receiving an HTTP status are NOT
   * automatically replayed (use for irreversible mutations like order placement).
   * Explicit `502 BACKEND_UNAVAILABLE` from the BFF is still safe to replay once
   * because the upstream server was unreachable before handling the request.
   */
  allowReplayOnNetworkError?: boolean;
  onWakingUp?: (message: string) => void;
  onAwake?: () => void;
}

/**
 * Sends a request once. If it fails with a transient cold-start error (`502 BACKEND_UNAVAILABLE`,
 * `503`, `504`, or network error when allowed), shows the waking-up message, polls `/api/health`
 * up to `maxWaitMs`, and replays the original request at most ONCE after the backend responds.
 *
 * Non-transient responses (400, 401, 403, 404, 409, 422, 429, 500, or application 502s) are
 * returned immediately without retrying.
 */
export async function fetchWithBackendWakeUp(
  url: string,
  init: RequestInit,
  options: FetchWithWakeUpOptions = {},
): Promise<Response> {
  const fetchFn = options.fetchImpl ?? fetch;
  const allowReplayOnNetworkError = options.allowReplayOnNetworkError ?? true;

  let shouldWakeAndRetry = false;
  let initialResponse: Response | null = null;

  try {
    initialResponse = await fetchFn(url, init);
    if (initialResponse.ok) {
      return initialResponse;
    }
    const errorCode =
      initialResponse.status === 502 ? await readErrorCode(initialResponse) : undefined;
    if (!isTransientColdStartStatus(initialResponse.status, errorCode)) {
      return initialResponse;
    }
    shouldWakeAndRetry = true;
  } catch (error) {
    if (options.signal?.aborted || (error as Error)?.name === 'AbortError') {
      throw error;
    }
    if (!allowReplayOnNetworkError) {
      throw error;
    }
    shouldWakeAndRetry = true;
  }

  if (!shouldWakeAndRetry) {
    return initialResponse!;
  }

  options.onWakingUp?.(WAKING_UP_MESSAGE);
  const awake = await waitForBackendWakeUp(options);
  if (!awake) {
    throw new ColdStartTimeoutError(BACKEND_UNREACHABLE_MESSAGE);
  }

  options.onAwake?.();
  // Replay the original request exactly ONCE after /api/health confirms the backend is awake.
  return fetchFn(url, init);
}
