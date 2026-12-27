import { NextResponse } from 'next/server';
import { getCommerceApiUrl, safeBackendUnavailable } from '@/lib/server/auth';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

const HEALTH_PROBE_TIMEOUT_MS = 10_000;

export async function GET() {
  try {
    const upstream = await fetch(`${getCommerceApiUrl()}/health`, {
      method: 'GET',
      cache: 'no-store',
      signal: AbortSignal.timeout(HEALTH_PROBE_TIMEOUT_MS),
    });

    if (!upstream.ok) {
      return NextResponse.json(
        {
          error: {
            code: 'BACKEND_UNAVAILABLE',
            message: 'Backend service is still starting up.',
          },
        },
        { status: upstream.status >= 500 ? upstream.status : 503 },
      );
    }

    return NextResponse.json({ status: 'ok' }, { status: 200 });
  } catch (error) {
    return safeBackendUnavailable(error);
  }
}
