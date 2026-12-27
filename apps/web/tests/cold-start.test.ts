import { describe, expect, it, vi } from 'vitest';
import {
  BACKEND_UNREACHABLE_MESSAGE,
  ColdStartTimeoutError,
  DEFAULT_WAKE_MAX_WAIT_MS,
  fetchWithBackendWakeUp,
  isTransientColdStartStatus,
  waitForBackendWakeUp,
  WAKING_UP_MESSAGE,
} from '@/lib/cold-start';

function jsonResponse(body: unknown, status: number): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

describe('Render cold-start retry & wake-up helper', () => {
  it('uses a bounded wake-up window between 60 and 90 seconds and exact waking message', () => {
    expect(DEFAULT_WAKE_MAX_WAIT_MS).toBeGreaterThanOrEqual(60_000);
    expect(DEFAULT_WAKE_MAX_WAIT_MS).toBeLessThanOrEqual(90_000);
    expect(WAKING_UP_MESSAGE).toBe('Waking up the backend… This may take up to a minute.');
  });

  it('classifies only transient cold-start statuses as retryable', () => {
    expect(isTransientColdStartStatus(502, 'BACKEND_UNAVAILABLE')).toBe(true);
    expect(isTransientColdStartStatus(503)).toBe(true);
    expect(isTransientColdStartStatus(504)).toBe(true);

    expect(isTransientColdStartStatus(400, 'VALIDATION_ERROR')).toBe(false);
    expect(isTransientColdStartStatus(401, 'UNAUTHORIZED')).toBe(false);
    expect(isTransientColdStartStatus(403, 'FORBIDDEN')).toBe(false);
    expect(isTransientColdStartStatus(404, 'NOT_FOUND')).toBe(false);
    expect(isTransientColdStartStatus(409, 'RESTAURANT_CLOSED')).toBe(false);
    expect(isTransientColdStartStatus(422, 'VALIDATION_ERROR')).toBe(false);
    expect(isTransientColdStartStatus(429, 'RATE_LIMIT_EXCEEDED')).toBe(false);
    expect(isTransientColdStartStatus(500, 'INTERNAL_SERVER_ERROR')).toBe(false);
    expect(isTransientColdStartStatus(502, 'GEMINI_API_FAILED')).toBe(false);
    expect(isTransientColdStartStatus(502, 'MCP_CONNECTION_FAILED')).toBe(false);
  });

  it('recovers after a cold start by polling /api/health and replaying the original request exactly once', async () => {
    const calls: string[] = [];
    let healthAttempts = 0;
    const onWakingUp = vi.fn();
    const onAwake = vi.fn();
    let fakeTime = 0;

    const fetchImpl = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      calls.push(url);
      if (url === '/api/health') {
        healthAttempts++;
        if (healthAttempts < 3) {
          return jsonResponse({ error: { code: 'BACKEND_UNAVAILABLE' } }, 502);
        }
        return jsonResponse({ status: 'ok' }, 200);
      }
      // First call fails with cold-start 502; replay succeeds.
      const primaryCount = calls.filter((c) => c === '/api/auth/login').length;
      if (primaryCount === 1) {
        return jsonResponse({ error: { code: 'BACKEND_UNAVAILABLE', message: 'down' } }, 502);
      }
      return jsonResponse({ user: { id: 'u1' } }, 200);
    }) as unknown as typeof fetch;

    const res = await fetchWithBackendWakeUp(
      '/api/auth/login',
      { method: 'POST', body: '{}' },
      {
        fetchImpl,
        maxWaitMs: 60_000,
        backoffMs: [1000, 2000],
        now: () => fakeTime,
        sleep: async (ms) => {
          fakeTime += ms;
        },
        onWakingUp,
        onAwake,
      },
    );

    expect(res.status).toBe(200);
    expect(onWakingUp).toHaveBeenCalledTimes(1);
    expect(onWakingUp).toHaveBeenCalledWith(WAKING_UP_MESSAGE);
    expect(onAwake).toHaveBeenCalledTimes(1);
    expect(healthAttempts).toBe(3);
    expect(calls.filter((c) => c === '/api/auth/login')).toHaveLength(2);
  });

  it('never retries non-transient errors (400, 401, 403, 422, 500, or application 502)', async () => {
    const cases: Array<{ status: number; code: string }> = [
      { status: 400, code: 'VALIDATION_ERROR' },
      { status: 401, code: 'INVALID_CREDENTIALS' },
      { status: 403, code: 'FORBIDDEN' },
      { status: 422, code: 'VALIDATION_ERROR' },
      { status: 500, code: 'INTERNAL_SERVER_ERROR' },
      { status: 502, code: 'GEMINI_API_FAILED' },
      { status: 502, code: 'MCP_CONNECTION_FAILED' },
    ];

    for (const c of cases) {
      const fetchImpl = vi.fn(async () =>
        jsonResponse({ error: { code: c.code, message: 'err' } }, c.status),
      ) as unknown as typeof fetch;
      const onWakingUp = vi.fn();

      const res = await fetchWithBackendWakeUp(
        '/api/agent/chat/stream',
        { method: 'POST' },
        { fetchImpl, onWakingUp },
      );

      expect(res.status).toBe(c.status);
      expect(fetchImpl).toHaveBeenCalledTimes(1);
      expect(onWakingUp).not.toHaveBeenCalled();
    }
  });

  it('replays a failed request at most once even if the backend fails again after waking', async () => {
    const calls: string[] = [];
    const fetchImpl = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      calls.push(url);
      if (url === '/api/health') {
        return jsonResponse({ status: 'ok' }, 200);
      }
      return jsonResponse({ error: { code: 'BACKEND_UNAVAILABLE' } }, 502);
    }) as unknown as typeof fetch;

    const res = await fetchWithBackendWakeUp(
      '/api/agent/chat/stream',
      { method: 'POST' },
      { fetchImpl, now: () => 0, sleep: async () => undefined },
    );

    expect(res.status).toBe(502);
    expect(calls.filter((c) => c === '/api/agent/chat/stream')).toHaveLength(2);
    expect(calls.filter((c) => c === '/api/health')).toHaveLength(1);
  });

  it('respects allowReplayOnNetworkError=false for irreversible mutations', async () => {
    const fetchImpl = vi.fn(async () => {
      throw new TypeError('Failed to fetch');
    }) as unknown as typeof fetch;
    const onWakingUp = vi.fn();

    await expect(
      fetchWithBackendWakeUp(
        '/api/orders/place',
        { method: 'POST' },
        { fetchImpl, allowReplayOnNetworkError: false, onWakingUp },
      ),
    ).rejects.toThrow('Failed to fetch');
    expect(fetchImpl).toHaveBeenCalledTimes(1);
    expect(onWakingUp).not.toHaveBeenCalled();
  });

  it('stops polling when maxWaitMs expires and throws ColdStartTimeoutError', async () => {
    let fakeTime = 0;
    const fetchImpl = vi.fn(async () => {
      fakeTime += 5000;
      return jsonResponse({ error: { code: 'BACKEND_UNAVAILABLE' } }, 502);
    }) as unknown as typeof fetch;

    await expect(
      fetchWithBackendWakeUp(
        '/api/auth/login',
        { method: 'POST' },
        {
          fetchImpl,
          maxWaitMs: 15_000,
          backoffMs: [2000, 3000],
          now: () => fakeTime,
          sleep: async (ms) => {
            fakeTime += ms;
          },
        },
      ),
    ).rejects.toMatchObject({
      name: ColdStartTimeoutError.name,
      message: BACKEND_UNREACHABLE_MESSAGE,
    });
  });

  it('aborts wake-up polling immediately when caller AbortSignal fires and handles probe timeouts', async () => {
    const controller = new AbortController();
    let probeCount = 0;
    let fakeTime = 0;

    const fetchImpl = vi.fn((_url: RequestInfo | URL, init?: RequestInit) => {
      probeCount++;
      if (probeCount === 1) {
        // Simulate hung probe that waits for abort timeout.
        return new Promise<Response>((_resolve, reject) => {
          init?.signal?.addEventListener('abort', () => {
            const err = new Error('timeout');
            err.name = 'AbortError';
            reject(err);
          });
        });
      }
      controller.abort();
      return Promise.resolve(jsonResponse({ error: { code: 'BACKEND_UNAVAILABLE' } }, 502));
    }) as unknown as typeof fetch;

    await expect(
      waitForBackendWakeUp({
        fetchImpl,
        maxWaitMs: 30_000,
        probeTimeoutMs: 20,
        backoffMs: [10],
        signal: controller.signal,
        now: () => fakeTime,
        sleep: async (ms) => {
          fakeTime += ms;
        },
      }),
    ).rejects.toMatchObject({ name: 'AbortError' });
    expect(probeCount).toBe(2);
  });
});
