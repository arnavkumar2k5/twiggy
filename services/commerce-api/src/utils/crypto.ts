import { createHash, randomBytes } from 'node:crypto';

export function generateConfirmationToken(): string {
  return randomBytes(32).toString('base64url');
}

export function hashToken(token: string): string {
  return createHash('sha256').update(token, 'utf8').digest('hex');
}

export interface CartSnapshotForHash {
  userId: string;
  cartId: string;
  restaurantId: string;
  deliveryAddress: string;
  deliveryLat: number | null;
  deliveryLng: number | null;
  subtotalInr: number;
  deliveryFeeInr: number;
  totalInr: number;
  items: readonly {
    dishId: string;
    quantity: number;
    unitPriceInr: number;
  }[];
}

export function computeCartSnapshotHash(snapshot: CartSnapshotForHash): string {
  const canonical = {
    userId: snapshot.userId,
    cartId: snapshot.cartId,
    restaurantId: snapshot.restaurantId,
    deliveryAddress: snapshot.deliveryAddress,
    deliveryLat: snapshot.deliveryLat,
    deliveryLng: snapshot.deliveryLng,
    subtotalInr: snapshot.subtotalInr,
    deliveryFeeInr: snapshot.deliveryFeeInr,
    totalInr: snapshot.totalInr,
    items: [...snapshot.items]
      .sort((a, b) => a.dishId.localeCompare(b.dishId))
      .map((item) => ({
        dishId: item.dishId,
        quantity: item.quantity,
        unitPriceInr: item.unitPriceInr,
      })),
  };

  return createHash('sha256').update(JSON.stringify(canonical), 'utf8').digest('hex');
}
