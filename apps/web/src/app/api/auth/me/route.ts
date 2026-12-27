import { NextResponse } from 'next/server';
import {
  clearSessionCookie,
  getCommerceApiUrl,
  getServerSessionToken,
  safeBackendUnavailable,
  unauthorizedJson,
} from '@/lib/server/auth';

export async function GET() {
  const token = await getServerSessionToken();
  if (!token) return unauthorizedJson();

  try {
    const upstream = await fetch(`${getCommerceApiUrl()}/api/auth/me`, {
      method: 'GET',
      headers: { Authorization: `Bearer ${token}` },
      cache: 'no-store',
    });
    const data = await upstream.json();
    const response = NextResponse.json(data, { status: upstream.status });
    if (upstream.status === 401) {
      clearSessionCookie(response);
    }
    return response;
  } catch (error) {
    return safeBackendUnavailable(error);
  }
}

export async function PATCH(request: Request) {
  const token = await getServerSessionToken();
  if (!token) return unauthorizedJson();

  try {
    const body = await request.text();
    const upstream = await fetch(`${getCommerceApiUrl()}/api/auth/me`, {
      method: 'PATCH',
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json',
      },
      body,
      cache: 'no-store',
    });
    const data = await upstream.json();
    return NextResponse.json(data, { status: upstream.status });
  } catch (error) {
    return safeBackendUnavailable(error);
  }
}
