import { NextResponse } from 'next/server';
import {
  clearSessionCookie,
  getCommerceApiUrl,
  getServerSessionToken,
  safeBackendUnavailable,
  unauthorizedJson,
} from '@/lib/server/auth';

const ALLOWED_ROOT_SEGMENTS = new Set(['restaurants', 'cart', 'orders', 'agent']);

async function proxyRequest(
  request: Request,
  context: { params: Promise<{ path: string[] }> },
): Promise<NextResponse> {
  const { path } = await context.params;
  const rootSegment = path[0] ?? '';
  if (!ALLOWED_ROOT_SEGMENTS.has(rootSegment)) {
    return NextResponse.json(
      { error: { code: 'NOT_FOUND', message: 'API route not found.' } },
      { status: 404 },
    );
  }

  const isPublicCatalog = rootSegment === 'restaurants' && request.method === 'GET';
  const token = await getServerSessionToken();
  if (!isPublicCatalog && !token) {
    return unauthorizedJson();
  }

  const url = new URL(request.url);
  const targetPath = path.map(encodeURIComponent).join('/');
  const targetUrl = `${getCommerceApiUrl()}/api/${targetPath}${url.search}`;

  const headers: Record<string, string> = {};
  if (token) {
    headers.Authorization = `Bearer ${token}`;
  }

  let body: string | undefined;
  if (request.method !== 'GET' && request.method !== 'HEAD') {
    const rawBody = await request.text();
    if (rawBody.length > 0) {
      headers['Content-Type'] = 'application/json';
      body = rawBody;
    }
  }

  try {
    const upstream = await fetch(targetUrl, {
      method: request.method,
      headers,
      ...(body !== undefined ? { body } : {}),
      cache: 'no-store',
    });

    const text = await upstream.text();
    let payload: unknown;
    try {
      payload = text ? JSON.parse(text) : {};
    } catch {
      payload = { message: text };
    }

    const response = NextResponse.json(payload, { status: upstream.status });
    if (upstream.status === 401 && !isPublicCatalog) {
      clearSessionCookie(response);
    }
    return response;
  } catch (error) {
    return safeBackendUnavailable(error);
  }
}

export const GET = proxyRequest;
export const POST = proxyRequest;
export const PATCH = proxyRequest;
export const DELETE = proxyRequest;
