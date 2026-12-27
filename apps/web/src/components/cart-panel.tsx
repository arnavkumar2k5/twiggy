'use client';

import { Loader2, Minus, Plus, ShoppingBag, Trash2 } from 'lucide-react';
import { formatInr } from '@/lib/order-status';
import type { CartData } from '@/lib/types';

interface CartPanelProps {
  cart: CartData | null;
  loading: boolean;
  mutatingItemId: string | null;
  previewLoading: boolean;
  error: string | null;
  onUpdateQuantity: (itemId: string, quantity: number) => Promise<void>;
  onRemoveItem: (itemId: string) => Promise<void>;
  onClearCart: () => Promise<void>;
  onPreviewOrder: () => Promise<void>;
}

export function CartPanel({
  cart,
  loading,
  mutatingItemId,
  previewLoading,
  error,
  onUpdateQuantity,
  onRemoveItem,
  onClearCart,
  onPreviewOrder,
}: CartPanelProps) {
  const isEmpty = !cart || cart.items.length === 0;

  return (
    <aside className="flex h-full flex-col bg-surface">
      <div className="flex items-center justify-between border-b border-line px-4 py-3.5">
        <div className="flex items-center gap-2">
          <ShoppingBag className="h-4 w-4 text-brand" aria-hidden="true" />
          <h2 className="text-sm font-semibold text-ink">Your cart</h2>
          {!isEmpty && (
            <span className="rounded-full bg-brand-soft px-2 py-0.5 text-xs font-semibold text-brand">
              {cart.itemCount}
            </span>
          )}
        </div>
        {!isEmpty && (
          <button
            type="button"
            onClick={() => void onClearCart()}
            disabled={mutatingItemId !== null}
            className="text-xs font-medium text-muted hover:text-red-600 disabled:opacity-50"
          >
            Clear
          </button>
        )}
      </div>

      <div className="flex-1 overflow-y-auto px-4 py-4">
        {error && (
          <div
            role="alert"
            className="mb-3 rounded-xl border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700"
          >
            {error}
          </div>
        )}

        {loading && !cart ? (
          <div className="flex items-center justify-center py-12 text-muted">
            <Loader2 className="h-5 w-5 animate-spin" aria-hidden="true" />
          </div>
        ) : isEmpty ? (
          <div className="flex flex-col items-center justify-center py-12 text-center">
            <div className="mb-3 flex h-12 w-12 items-center justify-center rounded-2xl bg-canvas text-muted">
              <ShoppingBag className="h-5 w-5" aria-hidden="true" />
            </div>
            <p className="text-sm font-medium text-ink">Your cart is empty</p>
            <p className="mt-1 max-w-[200px] text-xs text-muted">
              Ask Genie to discover restaurants and add dishes that match your diet.
            </p>
          </div>
        ) : (
          <div className="space-y-4">
            {cart.restaurant && (
              <div className="rounded-xl border border-line bg-canvas px-3.5 py-2.5">
                <div className="flex items-center justify-between gap-2">
                  <p className="truncate text-sm font-semibold text-ink">{cart.restaurant.name}</p>
                  <span
                    className={`rounded-full px-2 py-0.5 text-[10px] font-semibold ${
                      cart.restaurant.isOpen ? 'bg-safe-soft text-safe' : 'bg-red-50 text-red-700'
                    }`}
                  >
                    {cart.restaurant.isOpen ? 'OPEN' : 'CLOSED'}
                  </span>
                </div>
                <p className="text-xs text-muted">
                  {cart.restaurant.cuisine} · {cart.restaurant.city}
                </p>
              </div>
            )}

            <ul className="space-y-2.5">
              {cart.items.map((item) => {
                const busy = mutatingItemId === item.id;
                return (
                  <li
                    key={item.id}
                    className="rounded-xl border border-line bg-surface p-3 shadow-2xs"
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <p className="text-sm font-medium leading-snug text-ink">{item.name}</p>
                        <p className="mt-0.5 text-[11px] text-muted">
                          {formatInr(item.unitPriceInr)} · {item.vegType}
                          {item.jainFriendly ? ' (Jain)' : ''} · Spice {item.spiceLevel}/5
                        </p>
                      </div>
                      <button
                        type="button"
                        onClick={() => void onRemoveItem(item.id)}
                        disabled={busy}
                        aria-label={`Remove ${item.name}`}
                        className="rounded-md p-1 text-muted hover:bg-red-50 hover:text-red-600 disabled:opacity-40"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </div>

                    <div className="mt-2.5 flex items-center justify-between">
                      <div className="inline-flex items-center rounded-lg border border-line bg-canvas">
                        <button
                          type="button"
                          onClick={() =>
                            item.quantity > 1
                              ? void onUpdateQuantity(item.id, item.quantity - 1)
                              : void onRemoveItem(item.id)
                          }
                          disabled={busy}
                          aria-label={`Decrease quantity of ${item.name}`}
                          className="p-1.5 text-ink hover:text-brand disabled:opacity-40"
                        >
                          <Minus className="h-3 w-3" />
                        </button>
                        <span className="min-w-[26px] text-center text-xs font-semibold text-ink">
                          {busy ? '…' : item.quantity}
                        </span>
                        <button
                          type="button"
                          onClick={() => void onUpdateQuantity(item.id, item.quantity + 1)}
                          disabled={busy}
                          aria-label={`Increase quantity of ${item.name}`}
                          className="p-1.5 text-ink hover:text-brand disabled:opacity-40"
                        >
                          <Plus className="h-3 w-3" />
                        </button>
                      </div>
                      <span className="text-sm font-semibold text-ink">
                        {formatInr(item.lineTotalInr)}
                      </span>
                    </div>
                  </li>
                );
              })}
            </ul>
          </div>
        )}
      </div>

      {!isEmpty && (
        <div className="border-t border-line bg-canvas/50 px-4 py-4">
          <div className="space-y-1.5 text-xs">
            <div className="flex justify-between text-muted">
              <span>Subtotal</span>
              <span className="font-medium text-ink">{formatInr(cart.subtotalInr)}</span>
            </div>
            <div className="flex justify-between text-muted">
              <span>Delivery fee</span>
              <span className="font-medium text-ink">
                {cart.deliveryFeeInr === 0 ? 'FREE' : formatInr(cart.deliveryFeeInr)}
              </span>
            </div>
            {cart.subtotalInr > 0 && cart.subtotalInr < 500 && (
              <p className="text-[11px] text-muted">
                Add {formatInr(500 - cart.subtotalInr)} more for free delivery.
              </p>
            )}
            <div className="flex justify-between border-t border-line pt-2 text-sm font-semibold text-ink">
              <span>Total</span>
              <span>{formatInr(cart.totalInr)}</span>
            </div>
          </div>

          <button
            type="button"
            onClick={() => void onPreviewOrder()}
            disabled={previewLoading || (cart.restaurant ? !cart.restaurant.isOpen : false)}
            className="mt-3 flex w-full items-center justify-center gap-2 rounded-xl bg-brand px-4 py-2.5 text-sm font-semibold text-white transition hover:bg-brand-hover disabled:cursor-not-allowed disabled:opacity-50"
          >
            {previewLoading && <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />}
            Preview &amp; confirm order
          </button>
        </div>
      )}
    </aside>
  );
}
