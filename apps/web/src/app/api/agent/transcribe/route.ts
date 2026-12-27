import { NextResponse } from 'next/server';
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
    const upstream = await fetch(`${getCommerceApiUrl()}/api/agent/transcribe`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: await request.text(),
      signal: request.signal,
      cache: 'no-store',
    });
    return new NextResponse(await upstream.text(), {
      status: upstream.status,
      headers: { 'Content-Type': 'application/json' },
    });
  } catch (error) {
    return safeBackendUnavailable(error);
  }
}
