import { redirect } from 'next/navigation';
import type { SessionData } from '@/lib/types';
import { getCommerceApiUrl, getServerSessionToken } from './auth';

export async function getOptionalServerSession(): Promise<SessionData | null> {
  const token = await getServerSessionToken();
  if (!token) return null;

  try {
    const res = await fetch(`${getCommerceApiUrl()}/api/auth/me`, {
      method: 'GET',
      headers: { Authorization: `Bearer ${token}` },
      cache: 'no-store',
    });
    if (!res.ok) return null;
    const data = (await res.json()) as SessionData;
    if (!data?.user || !data?.profile) return null;
    return data;
  } catch {
    return null;
  }
}

export async function requireServerSession(): Promise<SessionData> {
  const session = await getOptionalServerSession();
  if (!session) {
    redirect('/login');
  }
  return session;
}
