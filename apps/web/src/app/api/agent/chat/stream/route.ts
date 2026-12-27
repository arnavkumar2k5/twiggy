import {
  getCommerceApiUrl,
  getServerSessionToken,
  safeBackendUnavailable,
  unauthorizedJson,
} from '@/lib/server/auth';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

export async function POST(request: Request) {
  const token = await getServerSessionToken();
  if (!token) return unauthorizedJson();

  try {
    const body = await request.text();
    const upstream = await fetch(`${getCommerceApiUrl()}/api/agent/chat/stream`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json',
        Accept: 'text/event-stream',
      },
      body,
      signal: request.signal,
      cache: 'no-store',
    });

    if (!upstream.ok || !upstream.body) {
      const errorText = await upstream.text();
      return new Response(errorText, {
        status: upstream.status,
        headers: { 'Content-Type': 'application/json' },
      });
    }

    return new Response(upstream.body, {
      status: 200,
      headers: {
        'Content-Type': 'text/event-stream; charset=utf-8',
        'Cache-Control': 'no-cache, no-transform',
        Connection: 'keep-alive',
        'X-Accel-Buffering': 'no',
      },
    });
  } catch (error) {
    return safeBackendUnavailable(error);
  }
}
