import { OrdersList } from '@/components/orders-list';
import { requireServerSession } from '@/lib/server/session';

export const dynamic = 'force-dynamic';

export default async function OrdersPage() {
  await requireServerSession();
  return <OrdersList />;
}
