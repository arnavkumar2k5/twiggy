import { OrderDetailView } from '@/components/order-detail-view';
import { requireServerSession } from '@/lib/server/session';

export const dynamic = 'force-dynamic';

export default async function OrderDetailPage({ params }: { params: Promise<{ id: string }> }) {
  await requireServerSession();
  const { id } = await params;
  return <OrderDetailView orderId={id} />;
}
