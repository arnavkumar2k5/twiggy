import { GenieWorkspace } from '@/components/genie-workspace';
import { requireServerSession } from '@/lib/server/session';

export const dynamic = 'force-dynamic';

export default async function HomePage() {
  const session = await requireServerSession();
  return <GenieWorkspace initialSession={session} />;
}
