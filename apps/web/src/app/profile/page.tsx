import { ProfileEditor } from '@/components/profile-editor';
import { requireServerSession } from '@/lib/server/session';

export const dynamic = 'force-dynamic';

export default async function ProfilePage() {
  const session = await requireServerSession();
  return <ProfileEditor initialSession={session} />;
}
