import type { OrderStatus } from './types';

export const ORDER_LIFECYCLE_STEPS: ReadonlyArray<{
  status: OrderStatus;
  label: string;
  description: string;
}> = [
  { status: 'PLACED', label: 'Placed', description: 'Order received by Twiggy Genie' },
  { status: 'ACCEPTED', label: 'Accepted', description: 'Restaurant confirmed your order' },
  { status: 'PREPARING', label: 'Preparing', description: 'Freshly cooking in the kitchen' },
  {
    status: 'OUT_FOR_DELIVERY',
    label: 'Out for delivery',
    description: 'On the way to your address',
  },
  { status: 'DELIVERED', label: 'Delivered', description: 'Order delivered — enjoy your meal!' },
];

export function isTerminalOrderStatus(status: OrderStatus): boolean {
  return status === 'DELIVERED' || status === 'CANCELLED';
}

export function isCancellableOrderStatus(status: OrderStatus): boolean {
  return status === 'PLACED' || status === 'ACCEPTED';
}

export function getOrderStepIndex(status: OrderStatus): number {
  return ORDER_LIFECYCLE_STEPS.findIndex((step) => step.status === status);
}

export function formatOrderStatusLabel(status: OrderStatus): string {
  switch (status) {
    case 'PLACED':
      return 'Placed';
    case 'ACCEPTED':
      return 'Accepted';
    case 'PREPARING':
      return 'Preparing';
    case 'OUT_FOR_DELIVERY':
      return 'Out for delivery';
    case 'DELIVERED':
      return 'Delivered';
    case 'CANCELLED':
      return 'Cancelled';
    case 'CONFIRMED':
      return 'Confirmed';
    case 'PENDING_CONFIRMATION':
      return 'Pending';
  }
}

export function formatInr(amount: number): string {
  return `₹${amount.toLocaleString('en-IN')}`;
}
