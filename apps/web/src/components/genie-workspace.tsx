'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import {
  AlertTriangle,
  Loader2,
  LogOut,
  Menu,
  MessageSquare,
  Package,
  Plus,
  Send,
  ShoppingBag,
  Sparkles,
  Square,
  Trash2,
  User,
  X,
} from 'lucide-react';
import { formatInr } from '@/lib/order-status';
import { consumeSseStream } from '@/lib/sse';
import {
  appendUniqueOrderId,
  CART_MUTATING_TOOLS,
  extractCancelledOrderId,
  extractPlacedOrderId,
  normalizeActivePendingConfirmation,
  removeOrderId,
} from '@/lib/tool-labels';
import type {
  CartData,
  ChatMessage,
  ConversationSummary,
  OrderPreviewData,
  PendingConfirmationSummary,
  SessionData,
  ToolTraceItem,
} from '@/lib/types';
import { CartPanel } from './cart-panel';
import { AllergenBadge, DietBadge } from './diet-badge';
import { MarkdownMessage } from './markdown-message';
import { OrderPreviewModal } from './order-preview-modal';
import { ToolActivityPanel } from './tool-activity-panel';

const STARTER_PROMPTS = [
  'Find top-rated restaurants matching my diet',
  'Show me something spicy under ₹350',
  'What is in my cart right now?',
  'Suggest a light lunch nearby',
];

export function GenieWorkspace({ initialSession }: { initialSession: SessionData }) {
  const router = useRouter();
  const [session] = useState<SessionData>(initialSession);
  const [conversations, setConversations] = useState<ConversationSummary[]>([]);
  const [activeConvId, setActiveConvId] = useState<string | null>(null);
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [input, setInput] = useState('');
  const [streaming, setStreaming] = useState(false);
  const [chatError, setChatError] = useState<string | null>(null);
  const [pendingConfirmation, setPendingConfirmation] = useState<PendingConfirmationSummary | null>(
    null,
  );
  const [placedOrderIds, setPlacedOrderIds] = useState<string[]>([]);

  const [cart, setCart] = useState<CartData | null>(null);
  const [cartLoading, setCartLoading] = useState(true);
  const [cartMutatingId, setCartMutatingId] = useState<string | null>(null);
  const [cartError, setCartError] = useState<string | null>(null);

  const [previewData, setPreviewData] = useState<OrderPreviewData | null>(null);
  const [previewLoading, setPreviewLoading] = useState(false);
  const [placingOrder, setPlacingOrder] = useState(false);
  const [previewError, setPreviewError] = useState<string | null>(null);

  const [leftDrawerOpen, setLeftDrawerOpen] = useState(false);
  const [rightDrawerOpen, setRightDrawerOpen] = useState(false);

  const abortRef = useRef<AbortController | null>(null);
  const messagesEndRef = useRef<HTMLDivElement | null>(null);

  const scrollToBottom = useCallback(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, []);

  useEffect(() => {
    scrollToBottom();
  }, [messages, streaming, scrollToBottom]);

  const fetchCart = useCallback(async () => {
    setCartError(null);
    try {
      const res = await fetch('/api/cart', { cache: 'no-store' });
      if (res.status === 401) {
        router.push('/login');
        return;
      }
      const data = (await res.json()) as CartData & { error?: { message: string } };
      if (!res.ok) {
        setCartError(data.error?.message ?? 'Could not load cart.');
        return;
      }
      setCart(data);
    } catch {
      setCartError('Could not load cart.');
    } finally {
      setCartLoading(false);
    }
  }, [router]);

  const fetchConversations = useCallback(async () => {
    try {
      const res = await fetch('/api/agent/conversations?limit=30', { cache: 'no-store' });
      if (!res.ok) return;
      const data = (await res.json()) as { items?: ConversationSummary[] };
      setConversations(data.items ?? []);
    } catch {
      // Ignore sidebar refresh errors.
    }
  }, []);

  useEffect(() => {
    void fetchCart();
    void fetchConversations();
  }, [fetchCart, fetchConversations]);

  useEffect(() => {
    if (!pendingConfirmation?.required || !pendingConfirmation.expiresAt) {
      return;
    }
    const expiresMs = Date.parse(pendingConfirmation.expiresAt);
    if (Number.isNaN(expiresMs) || expiresMs <= Date.now()) {
      setPendingConfirmation(null);
      return;
    }
    const timeoutId = window.setTimeout(
      () => {
        setPendingConfirmation(null);
      },
      Math.max(0, expiresMs - Date.now()),
    );
    return () => window.clearTimeout(timeoutId);
  }, [pendingConfirmation]);

  const loadConversation = async (id: string) => {
    setChatError(null);
    setPendingConfirmation(null);
    setPlacedOrderIds([]);
    try {
      const res = await fetch(`/api/agent/conversations/${id}`, { cache: 'no-store' });
      if (!res.ok) {
        setChatError('Could not load conversation.');
        return;
      }
      const data = (await res.json()) as {
        id: string;
        messages: ChatMessage[];
        pendingConfirmation?: PendingConfirmationSummary | null;
      };
      setActiveConvId(data.id);
      setMessages(data.messages);
      setPendingConfirmation(normalizeActivePendingConfirmation(data.pendingConfirmation));
      setPlacedOrderIds([]);
      setLeftDrawerOpen(false);
    } catch {
      setChatError('Could not load conversation.');
    }
  };

  const startNewChat = () => {
    abortRef.current?.abort();
    setActiveConvId(null);
    setMessages([]);
    setPendingConfirmation(null);
    setPlacedOrderIds([]);
    setChatError(null);
    setLeftDrawerOpen(false);
  };

  const deleteConversation = async (id: string) => {
    try {
      const res = await fetch(`/api/agent/conversations/${id}`, { method: 'DELETE' });
      if (!res.ok) return;
      setConversations((prev) => prev.filter((c) => c.id !== id));
      if (activeConvId === id) {
        startNewChat();
      }
    } catch {
      // Ignore delete error silently.
    }
  };

  const handleLogout = async () => {
    await fetch('/api/auth/logout', { method: 'POST' });
    router.push('/login');
    router.refresh();
  };

  const sendMessage = async (rawText: string) => {
    const trimmed = rawText.trim();
    if (!trimmed || streaming) return;

    setChatError(null);
    setInput('');

    const userMsg: ChatMessage = {
      id: `user-${Date.now()}`,
      role: 'user',
      content: trimmed,
      createdAt: new Date().toISOString(),
    };
    const assistantMsgId = `assistant-${Date.now()}`;
    const placeholderAssistant: ChatMessage = {
      id: assistantMsgId,
      role: 'assistant',
      content: '',
      toolTraces: [],
      createdAt: new Date().toISOString(),
    };

    setMessages((prev) => [...prev, userMsg, placeholderAssistant]);
    setStreaming(true);

    const controller = new AbortController();
    abortRef.current = controller;
    let shouldRefreshCart = false;
    let placedOrderId: string | null = null;

    try {
      const res = await fetch('/api/agent/chat/stream', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(
          activeConvId ? { message: trimmed, conversationId: activeConvId } : { message: trimmed },
        ),
        signal: controller.signal,
      });

      if (res.status === 401) {
        router.push('/login');
        return;
      }

      if (!res.ok || !res.body) {
        const errPayload = (await res.json().catch(() => null)) as {
          error?: { message?: string };
        } | null;
        throw new Error(errPayload?.error?.message ?? 'Failed to reach Twiggy Genie.');
      }

      await consumeSseStream(res.body, (event) => {
        if (event.type === 'start') {
          setActiveConvId(event.conversationId);
        } else if (event.type === 'tool_start') {
          setMessages((prev) =>
            prev.map((m) =>
              m.id === assistantMsgId
                ? {
                    ...m,
                    toolTraces: [
                      ...(m.toolTraces ?? []),
                      {
                        id: event.id,
                        toolName: event.toolName,
                        inputSummary: event.inputSummary,
                        status: 'running',
                        order: event.order,
                      },
                    ],
                  }
                : m,
            ),
          );
        } else if (event.type === 'tool_end') {
          if (event.status === 'success' && CART_MUTATING_TOOLS.has(event.toolName)) {
            shouldRefreshCart = true;
          }
          const extractedOrderId = extractPlacedOrderId(event);
          if (extractedOrderId) {
            placedOrderId = extractedOrderId;
            setPlacedOrderIds((prev) => appendUniqueOrderId(prev, extractedOrderId));
          }
          const cancelledOrderId = extractCancelledOrderId(event);
          if (cancelledOrderId) {
            if (placedOrderId === cancelledOrderId) placedOrderId = null;
            setPlacedOrderIds((prev) => removeOrderId(prev, cancelledOrderId));
          }
          setMessages((prev) =>
            prev.map((m) =>
              m.id === assistantMsgId
                ? {
                    ...m,
                    toolTraces: (m.toolTraces ?? []).map((t) =>
                      t.id === event.id
                        ? {
                            ...t,
                            status: event.status,
                            resultSummary: event.resultSummary,
                            durationMs: event.durationMs,
                            errorCode: event.errorCode,
                          }
                        : t,
                    ),
                  }
                : m,
            ),
          );
        } else if (event.type === 'text_delta') {
          setMessages((prev) =>
            prev.map((m) =>
              m.id === assistantMsgId ? { ...m, content: `${m.content}${event.delta}` } : m,
            ),
          );
        } else if (event.type === 'done') {
          setActiveConvId(event.conversationId);
          setPendingConfirmation(normalizeActivePendingConfirmation(event.pendingConfirmation));
          const traceUpdates: Array<{ type: 'place' | 'cancel'; orderId: string }> = [];
          for (const trace of event.toolTraces ?? []) {
            const placed = extractPlacedOrderId(trace);
            if (placed) {
              placedOrderId = placed;
              traceUpdates.push({ type: 'place', orderId: placed });
            }
            const cancelled = extractCancelledOrderId(trace);
            if (cancelled) {
              if (placedOrderId === cancelled) placedOrderId = null;
              traceUpdates.push({ type: 'cancel', orderId: cancelled });
            }
          }
          if (traceUpdates.length > 0) {
            setPlacedOrderIds((prev) => {
              let next = prev;
              for (const update of traceUpdates) {
                next =
                  update.type === 'place'
                    ? appendUniqueOrderId(next, update.orderId)
                    : removeOrderId(next, update.orderId);
              }
              return next;
            });
          }
          setMessages((prev) =>
            prev.map((m) =>
              m.id === assistantMsgId
                ? {
                    ...m,
                    content: event.message,
                    toolTraces: event.toolTraces as ToolTraceItem[],
                  }
                : m,
            ),
          );
        } else if (event.type === 'error') {
          setChatError(event.message);
        }
      });

      if (shouldRefreshCart) {
        await fetchCart();
      }
      await fetchConversations();

      if (placedOrderId) {
        setPendingConfirmation(null);
      }
    } catch (error) {
      if ((error as Error).name === 'AbortError') {
        setMessages((prev) =>
          prev.map((m) =>
            m.id === assistantMsgId && !m.content ? { ...m, content: 'Response stopped.' } : m,
          ),
        );
      } else {
        const message = error instanceof Error ? error.message : 'Something went wrong.';
        setChatError(message);
        setMessages((prev) =>
          prev.filter((m) => !(m.id === assistantMsgId && !m.content && !m.toolTraces?.length)),
        );
      }
    } finally {
      abortRef.current = null;
      setStreaming(false);
    }
  };

  const handleUpdateQuantity = async (itemId: string, quantity: number) => {
    setCartMutatingId(itemId);
    setCartError(null);
    try {
      const res = await fetch(`/api/cart/items/${itemId}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ quantity }),
      });
      const data = (await res.json()) as CartData & { error?: { message: string } };
      if (!res.ok) {
        setCartError(data.error?.message ?? 'Could not update quantity.');
        return;
      }
      setCart(data);
      setPendingConfirmation(null);
    } catch {
      setCartError('Could not update quantity.');
    } finally {
      setCartMutatingId(null);
    }
  };

  const handleRemoveItem = async (itemId: string) => {
    setCartMutatingId(itemId);
    setCartError(null);
    try {
      const res = await fetch(`/api/cart/items/${itemId}`, { method: 'DELETE' });
      const data = (await res.json()) as CartData & { error?: { message: string } };
      if (!res.ok) {
        setCartError(data.error?.message ?? 'Could not remove item.');
        return;
      }
      setCart(data);
      setPendingConfirmation(null);
    } catch {
      setCartError('Could not remove item.');
    } finally {
      setCartMutatingId(null);
    }
  };

  const handleClearCart = async () => {
    setCartMutatingId('all');
    setCartError(null);
    try {
      const res = await fetch('/api/cart', { method: 'DELETE' });
      const data = (await res.json()) as CartData & { error?: { message: string } };
      if (!res.ok) {
        setCartError(data.error?.message ?? 'Could not clear cart.');
        return;
      }
      setCart(data);
      setPendingConfirmation(null);
    } catch {
      setCartError('Could not clear cart.');
    } finally {
      setCartMutatingId(null);
    }
  };

  const handleOpenPreview = async () => {
    setPreviewLoading(true);
    setPreviewError(null);
    setCartError(null);
    try {
      const res = await fetch('/api/orders/preview', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({}),
      });
      const data = (await res.json()) as OrderPreviewData & { error?: { message: string } };
      if (!res.ok) {
        setCartError(data.error?.message ?? 'Could not preview order.');
        return;
      }
      setPreviewData(data);
    } catch {
      setCartError('Could not preview order.');
    } finally {
      setPreviewLoading(false);
    }
  };

  const handleConfirmPlaceOrder = async (confirmHighValue: boolean) => {
    if (!previewData) return;
    setPlacingOrder(true);
    setPreviewError(null);
    try {
      const res = await fetch('/api/orders/place', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          confirmationId: previewData.confirmationId,
          confirmHighValue,
        }),
      });
      const data = (await res.json()) as { id?: string; error?: { message: string } };
      if (!res.ok || !data.id) {
        setPreviewError(data.error?.message ?? 'Could not place order.');
        return;
      }
      setPreviewData(null);
      setPendingConfirmation(null);
      await fetchCart();
      router.push(`/orders/${data.id}`);
    } catch {
      setPreviewError('Could not place order.');
    } finally {
      setPlacingOrder(false);
    }
  };

  const sidebarContent = (
    <div className="flex h-full flex-col bg-surface">
      <div className="flex items-center justify-between border-b border-line px-4 py-3.5">
        <Link href="/" className="flex items-center gap-2 font-semibold text-ink">
          <span className="flex h-8 w-8 items-center justify-center rounded-xl bg-brand text-white">
            <Sparkles className="h-4 w-4" aria-hidden="true" />
          </span>
          <span>Twiggy Genie</span>
        </Link>
        <button
          type="button"
          onClick={() => setLeftDrawerOpen(false)}
          className="rounded-lg p-1 text-muted hover:bg-canvas lg:hidden"
          aria-label="Close sidebar"
        >
          <X className="h-4 w-4" />
        </button>
      </div>

      <div className="border-b border-line p-3">
        <button
          type="button"
          onClick={startNewChat}
          className="flex w-full items-center justify-center gap-2 rounded-xl bg-brand px-3.5 py-2.5 text-sm font-semibold text-white transition hover:bg-brand-hover"
        >
          <Plus className="h-4 w-4" aria-hidden="true" />
          New chat
        </button>
      </div>

      <div className="flex-1 overflow-y-auto px-3 py-3">
        <p className="px-2 pb-1.5 text-[11px] font-semibold uppercase tracking-wide text-muted">
          Recent chats
        </p>
        {conversations.length === 0 ? (
          <p className="px-2 py-3 text-xs text-muted">Your conversations will appear here.</p>
        ) : (
          <ul className="space-y-1">
            {conversations.map((conv) => (
              <li key={conv.id} className="group flex items-center gap-1">
                <button
                  type="button"
                  onClick={() => void loadConversation(conv.id)}
                  className={`flex min-w-0 flex-1 items-center gap-2 rounded-lg px-2.5 py-2 text-left text-xs transition ${
                    activeConvId === conv.id
                      ? 'bg-brand-soft font-semibold text-brand'
                      : 'text-ink/80 hover:bg-canvas'
                  }`}
                >
                  <MessageSquare className="h-3.5 w-3.5 shrink-0 opacity-70" aria-hidden="true" />
                  <span className="truncate">{conv.title ?? 'Food chat'}</span>
                </button>
                <button
                  type="button"
                  onClick={() => void deleteConversation(conv.id)}
                  aria-label="Delete conversation"
                  className="rounded-md p-1.5 text-muted opacity-0 transition hover:bg-red-50 hover:text-red-600 group-hover:opacity-100 focus:opacity-100"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                </button>
              </li>
            ))}
          </ul>
        )}
      </div>

      <nav className="space-y-1 border-t border-line p-3" aria-label="Account navigation">
        <div className="mb-2 rounded-xl border border-line bg-canvas px-3 py-2.5">
          <p className="truncate text-xs font-semibold text-ink">{session.user.name}</p>
          <p className="truncate text-[11px] text-muted">{session.profile.city}</p>
          <div className="mt-1.5 flex flex-wrap gap-1">
            <DietBadge diet={session.profile.diet} />
            {session.profile.allergens.slice(0, 2).map((a) => (
              <AllergenBadge key={a} allergen={a} />
            ))}
            {session.profile.allergens.length > 2 && (
              <span className="text-[10px] text-muted">
                +{session.profile.allergens.length - 2}
              </span>
            )}
          </div>
        </div>
        <Link
          href="/orders"
          className="flex items-center gap-2.5 rounded-lg px-2.5 py-2 text-xs font-medium text-ink/80 hover:bg-canvas"
        >
          <Package className="h-4 w-4 text-muted" aria-hidden="true" />
          Order history
        </Link>
        <Link
          href="/profile"
          className="flex items-center gap-2.5 rounded-lg px-2.5 py-2 text-xs font-medium text-ink/80 hover:bg-canvas"
        >
          <User className="h-4 w-4 text-muted" aria-hidden="true" />
          Profile &amp; preferences
        </Link>
        <button
          type="button"
          onClick={() => void handleLogout()}
          className="flex w-full items-center gap-2.5 rounded-lg px-2.5 py-2 text-xs font-medium text-muted hover:bg-red-50 hover:text-red-700"
        >
          <LogOut className="h-4 w-4" aria-hidden="true" />
          Log out
        </button>
      </nav>
    </div>
  );

  return (
    <div className="flex h-dvh overflow-hidden bg-canvas">
      {/* Desktop left sidebar */}
      <div className="hidden w-64 shrink-0 border-r border-line lg:block">{sidebarContent}</div>

      {/* Mobile left drawer */}
      {leftDrawerOpen && (
        <div className="fixed inset-0 z-40 flex lg:hidden">
          <div className="w-72 border-r border-line bg-surface shadow-xl">{sidebarContent}</div>
          <button
            type="button"
            className="flex-1 bg-ink/30"
            onClick={() => setLeftDrawerOpen(false)}
            aria-label="Close navigation overlay"
          />
        </div>
      )}

      {/* Center chat area */}
      <main className="flex min-w-0 flex-1 flex-col">
        <header className="flex items-center justify-between gap-2 border-b border-line bg-surface px-4 py-3">
          <div className="flex items-center gap-2.5">
            <button
              type="button"
              onClick={() => setLeftDrawerOpen(true)}
              className="rounded-lg p-1.5 text-ink hover:bg-canvas lg:hidden"
              aria-label="Open menu"
            >
              <Menu className="h-5 w-5" />
            </button>
            <div>
              <h1 className="text-sm font-semibold text-ink">Genie Food Assistant</h1>
              <p className="text-[11px] text-muted">
                Ordering in {session.profile.city} ·{' '}
                {session.profile.allergens.length > 0
                  ? `Avoiding ${session.profile.allergens.join(', ')}`
                  : 'No allergens set'}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2">
            <DietBadge diet={session.profile.diet} />
            <button
              type="button"
              onClick={() => setRightDrawerOpen(true)}
              className="relative inline-flex items-center gap-1.5 rounded-xl border border-line bg-surface px-3 py-1.5 text-xs font-medium text-ink hover:bg-canvas xl:hidden"
              aria-label="Open cart"
            >
              <ShoppingBag className="h-4 w-4 text-brand" aria-hidden="true" />
              <span>{cart?.itemCount ?? 0}</span>
            </button>
          </div>
        </header>

        <div className="flex-1 overflow-y-auto px-4 py-6 sm:px-6">
          <div className="mx-auto max-w-2xl space-y-5">
            {messages.length === 0 ? (
              <div className="py-10 text-center">
                <div className="mx-auto mb-4 flex h-14 w-14 items-center justify-center rounded-2xl bg-brand-soft text-brand">
                  <Sparkles className="h-7 w-7" aria-hidden="true" />
                </div>
                <h2 className="text-xl font-semibold text-ink">
                  What are you craving, {session.user.name.split(' ')[0]}?
                </h2>
                <p className="mx-auto mt-1.5 max-w-md text-sm text-muted">
                  Genie automatically respects your <strong>{session.profile.diet}</strong>{' '}
                  preference
                  {session.profile.allergens.length > 0
                    ? ` and avoids ${session.profile.allergens.join(', ')}`
                    : ''}
                  , and never places an order without your explicit confirmation.
                </p>
                <div className="mt-6 grid gap-2 sm:grid-cols-2">
                  {STARTER_PROMPTS.map((prompt) => (
                    <button
                      key={prompt}
                      type="button"
                      onClick={() => void sendMessage(prompt)}
                      className="rounded-xl border border-line bg-surface px-4 py-3 text-left text-sm text-ink shadow-card transition hover:border-brand/40 hover:bg-brand-soft/40"
                    >
                      {prompt}
                    </button>
                  ))}
                </div>
              </div>
            ) : (
              messages.map((msg) => (
                <div
                  key={msg.id}
                  className={`flex ${msg.role === 'user' ? 'justify-end' : 'justify-start'}`}
                >
                  <div
                    className={`max-w-[90%] sm:max-w-[85%] ${
                      msg.role === 'user'
                        ? 'rounded-2xl rounded-br-md bg-brand px-4 py-2.5 text-sm text-white shadow-xs'
                        : 'w-full rounded-2xl rounded-bl-md border border-line bg-surface px-4 py-3 text-sm text-ink shadow-card'
                    }`}
                  >
                    {msg.role === 'assistant' && msg.toolTraces && msg.toolTraces.length > 0 && (
                      <ToolActivityPanel traces={msg.toolTraces} />
                    )}
                    {msg.content ? (
                      msg.role === 'assistant' ? (
                        <MarkdownMessage content={msg.content} />
                      ) : (
                        <p className="whitespace-pre-wrap leading-relaxed">{msg.content}</p>
                      )
                    ) : msg.role === 'assistant' && streaming ? (
                      <span className="inline-flex items-center gap-1.5 text-xs text-muted">
                        <Loader2 className="h-3.5 w-3.5 animate-spin text-brand" />
                        Thinking...
                      </span>
                    ) : null}
                  </div>
                </div>
              ))
            )}

            {pendingConfirmation?.required && !streaming && (
              <div className="rounded-2xl border border-brand/30 bg-brand-soft/60 p-4">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <p className="text-sm font-semibold text-ink">Ready to place your order?</p>
                    <p className="mt-0.5 text-xs text-muted">
                      {pendingConfirmation.totalInr !== null
                        ? `Total ${formatInr(pendingConfirmation.totalInr)}. `
                        : ''}
                      Nothing is placed until you explicitly confirm.
                    </p>
                    {pendingConfirmation.requiresHighValue && (
                      <p className="mt-1 inline-flex items-center gap-1 text-xs font-medium text-warn">
                        <AlertTriangle className="h-3.5 w-3.5" aria-hidden="true" />
                        High-value order above ₹2,000 requires additional confirmation.
                      </p>
                    )}
                  </div>
                  <button
                    type="button"
                    onClick={() => void handleOpenPreview()}
                    className="rounded-xl bg-brand px-4 py-2 text-xs font-semibold text-white hover:bg-brand-hover"
                  >
                    Review &amp; confirm
                  </button>
                </div>
              </div>
            )}

            {placedOrderIds.map((orderId) => (
              <div
                key={orderId}
                className="rounded-2xl border border-safe/30 bg-safe-soft p-4"
                data-testid="placed-order-card"
              >
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div className="flex items-center gap-2.5">
                    <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-safe text-white">
                      <Package className="h-4 w-4" aria-hidden="true" />
                    </span>
                    <div>
                      <p className="text-sm font-semibold text-ink">Order placed successfully</p>
                      <p className="mt-0.5 text-xs text-muted">Order ID: {orderId}</p>
                    </div>
                  </div>
                  <Link
                    href={`/orders/${encodeURIComponent(orderId)}`}
                    className="inline-flex items-center gap-1.5 rounded-xl bg-safe px-4 py-2 text-xs font-semibold text-white transition hover:opacity-90"
                  >
                    Order placed — Track order
                  </Link>
                </div>
              </div>
            ))}

            {chatError && (
              <div
                role="alert"
                className="rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-xs text-red-700"
              >
                {chatError}
              </div>
            )}

            <div ref={messagesEndRef} />
          </div>
        </div>

        <div className="border-t border-line bg-surface px-4 py-3 sm:px-6">
          <form
            onSubmit={(e) => {
              e.preventDefault();
              void sendMessage(input);
            }}
            className="mx-auto flex max-w-2xl items-end gap-2"
          >
            <textarea
              value={input}
              onChange={(e) => setInput(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && !e.shiftKey) {
                  e.preventDefault();
                  void sendMessage(input);
                }
              }}
              placeholder="Ask Genie for restaurants, menus, or dishes..."
              rows={1}
              className="max-h-32 min-h-[44px] flex-1 resize-none rounded-xl border border-line bg-canvas px-3.5 py-2.5 text-sm text-ink placeholder:text-muted focus:border-brand focus:bg-surface"
            />
            {streaming ? (
              <button
                type="button"
                onClick={() => abortRef.current?.abort()}
                className="flex h-11 shrink-0 items-center gap-1.5 rounded-xl bg-ink px-4 text-sm font-semibold text-white hover:bg-ink/90"
              >
                <Square className="h-3.5 w-3.5 fill-current" aria-hidden="true" />
                Stop
              </button>
            ) : (
              <button
                type="submit"
                disabled={!input.trim()}
                className="flex h-11 shrink-0 items-center gap-1.5 rounded-xl bg-brand px-4 text-sm font-semibold text-white transition hover:bg-brand-hover disabled:cursor-not-allowed disabled:opacity-40"
              >
                <Send className="h-4 w-4" aria-hidden="true" />
                <span className="hidden sm:inline">Send</span>
              </button>
            )}
          </form>
        </div>
      </main>

      {/* Desktop right cart panel */}
      <div className="hidden w-80 shrink-0 border-l border-line xl:block">
        <CartPanel
          cart={cart}
          loading={cartLoading}
          mutatingItemId={cartMutatingId}
          previewLoading={previewLoading}
          error={cartError}
          onUpdateQuantity={handleUpdateQuantity}
          onRemoveItem={handleRemoveItem}
          onClearCart={handleClearCart}
          onPreviewOrder={handleOpenPreview}
        />
      </div>

      {/* Mobile cart drawer */}
      {rightDrawerOpen && (
        <div className="fixed inset-0 z-40 flex justify-end xl:hidden">
          <button
            type="button"
            className="flex-1 bg-ink/30"
            onClick={() => setRightDrawerOpen(false)}
            aria-label="Close cart overlay"
          />
          <div className="flex w-80 max-w-[90vw] flex-col border-l border-line bg-surface shadow-xl">
            <div className="flex justify-end px-3 pt-2">
              <button
                type="button"
                onClick={() => setRightDrawerOpen(false)}
                className="rounded-lg p-1 text-muted hover:bg-canvas"
                aria-label="Close cart"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <div className="min-h-0 flex-1">
              <CartPanel
                cart={cart}
                loading={cartLoading}
                mutatingItemId={cartMutatingId}
                previewLoading={previewLoading}
                error={cartError}
                onUpdateQuantity={handleUpdateQuantity}
                onRemoveItem={handleRemoveItem}
                onClearCart={handleClearCart}
                onPreviewOrder={handleOpenPreview}
              />
            </div>
          </div>
        </div>
      )}

      {previewData && (
        <OrderPreviewModal
          preview={previewData}
          submitting={placingOrder}
          error={previewError}
          onClose={() => setPreviewData(null)}
          onConfirm={handleConfirmPlaceOrder}
        />
      )}
    </div>
  );
}
