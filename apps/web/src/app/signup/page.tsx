import { redirect } from 'next/navigation';
import { SignupForm } from '@/components/signup-form';
import { getOptionalServerSession } from '@/lib/server/session';

export const dynamic = 'force-dynamic';

export default async function SignupPage() {
  const session = await getOptionalServerSession();
  if (session) redirect('/');
  return <SignupForm />;
}
