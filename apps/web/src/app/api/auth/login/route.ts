import { NextResponse } from 'next/server';
import { attachSessionCookie, getCommerceApiUrl, safeBackendUnavailable } from '@/lib/server/auth';

export async function POST(request: Request) {
  try {
    const body = await request.json();
    const upstream = await fetch(`${getCommerceApiUrl()}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
      cache: 'no-store',
    });

    const data = (await upstream.json()) as {
      token?: string;
      user?: unknown;
      profile?: unknown;
      error?: unknown;
    };

    if (!upstream.ok || !data.token) {
      return NextResponse.json(data, { status: upstream.status });
    }

    // Never expose the raw JWT to browser JavaScript; store strictly in HttpOnly cookie.
    const response = NextResponse.json(
      { user: data.user, profile: data.profile },
      { status: upstream.status },
    );
    attachSessionCookie(response, data.token);
    return response;
  } catch (error) {
    return safeBackendUnavailable(error);
  }
}
