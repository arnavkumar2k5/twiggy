-- Phase 2 additive migration for Twiggy Genie Commerce API.
-- Preserves all Phase 1 tables, seeded data, GIN indexes, and CHECK constraints.

-- Extend OrderStatus enum with Phase 2 lifecycle states.
ALTER TYPE "OrderStatus" ADD VALUE IF NOT EXISTS 'PLACED';
ALTER TYPE "OrderStatus" ADD VALUE IF NOT EXISTS 'ACCEPTED';

-- Add lifecycle timestamps for PLACED and ACCEPTED states.
ALTER TABLE "orders"
  ADD COLUMN IF NOT EXISTS "placed_at" TIMESTAMP(3),
  ADD COLUMN IF NOT EXISTS "accepted_at" TIMESTAMP(3);

-- Allow OrderConfirmation to be issued during order preview (before Order creation)
-- and bind it strictly to a cart snapshot, delivery details, and locked totals.
ALTER TABLE "order_confirmations"
  ALTER COLUMN "order_id" DROP NOT NULL,
  ADD COLUMN IF NOT EXISTS "cart_id" TEXT,
  ADD COLUMN IF NOT EXISTS "cart_snapshot_hash" TEXT,
  ADD COLUMN IF NOT EXISTS "subtotal_inr_snapshot" INTEGER,
  ADD COLUMN IF NOT EXISTS "delivery_fee_inr_snapshot" INTEGER,
  ADD COLUMN IF NOT EXISTS "estimated_minutes_snapshot" INTEGER,
  ADD COLUMN IF NOT EXISTS "delivery_address" TEXT,
  ADD COLUMN IF NOT EXISTS "delivery_lat" DOUBLE PRECISION,
  ADD COLUMN IF NOT EXISTS "delivery_lng" DOUBLE PRECISION;

CREATE INDEX IF NOT EXISTS "order_confirmations_cart_id_idx" ON "order_confirmations"("cart_id");

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'order_confirmations_cart_id_fkey'
  ) THEN
    ALTER TABLE "order_confirmations"
      ADD CONSTRAINT "order_confirmations_cart_id_fkey"
      FOREIGN KEY ("cart_id") REFERENCES "carts"("id")
      ON DELETE SET NULL ON UPDATE CASCADE;
  END IF;
END $$;
