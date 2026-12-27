import { cookies } from 'next/headers';
import { NextResponse } from 'next/server';

export const SESSION_COOKIE_NAME = 'twiggy_session';

const ONE_DAY_SECONDS = 60 * 60 * 24;

export function getCommerceApiUrl(): string {
  const raw =
    process.env.COMMERCE_API_URL ?? process.env.NEXT_PUBLIC_API_URL ?? 'http://127.0.0.1:4000';
  return raw.replace(/\/+$/, '');
}

export async function getServerSessionToken(): Promise<string | null> {
  const cookieStore = await cookies();
  const value = cookieStore.get(SESSION_COOKIE_NAME)?.value;
  return value && value.length > 0 ? value : null;
}

export function attachSessionCookie(response: NextResponse, token: string): void {
  response.cookies.set(SESSION_COOKIE_NAME, token, {
    httpOnly: true,
    sameSite: 'lax',
    secure: process.env.NODE_ENV === 'production',
    path: '/',
    maxAge: ONE_DAY_SECONDS,
  });
}

export function clearSessionCookie(response: NextResponse): void {
  response.cookies.set(SESSION_COOKIE_NAME, '', {
    httpOnly: true,
    sameSite: 'lax',
    secure: process.env.NODE_ENV === 'production',
    path: '/',
    maxAge: 0,
  });
}

export function unauthorizedJson(): NextResponse {
  return NextResponse.json(
    {
      error: {
        code: 'UNAUTHORIZED',
        message: 'Please sign in to continue.',
      },
    },
    { status: 401 },
  );
}

export function safeBackendUnavailable(error: unknown): NextResponse {
  console.error(
    'BFF proxy request failed:',
    error instanceof Error ? error.message : 'unknown error',
  );
  return NextResponse.json(
    {
      error: {
        code: 'BACKEND_UNAVAILABLE',
        message: 'Unable to reach the Twiggy Genie backend service. Please try again shortly.',
      },
    },
    { status: 502 },
  );
}
