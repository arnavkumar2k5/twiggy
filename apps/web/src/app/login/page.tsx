import { redirect } from 'next/navigation';
import { LoginForm } from '@/components/login-form';
import { getOptionalServerSession } from '@/lib/server/session';

export const dynamic = 'force-dynamic';

export default async function LoginPage() {
  const session = await getOptionalServerSession();
  if (session) redirect('/');
  return <LoginForm />;
}
