import { createHash } from 'node:crypto';
import { Prisma, type PrismaClient } from '@twiggy/database';
import {
  AgentError,
  type ConversationMessage,
  type PendingConfirmationState,
  type PendingConfirmationSummary,
  type ToolTraceEntry,
} from './types.js';

export interface LoadedConversation {
  id: string;
  userId: string;
  title: string | null;
  pendingConfirmation: PendingConfirmationState;
  messages: ConversationMessage[];
}

export interface ConversationStore {
  createOrLoad(userId: string, conversationId?: string): Promise<LoadedConversation>;
  saveTurn(options: {
    conversationId: string;
    userId: string;
    titleIfUnset?: string;
    userMessage: string;
    assistantMessage: string;
    toolTraces: ToolTraceEntry[];
    pendingConfirmation: PendingConfirmationState;
  }): Promise<void>;
  list(
    userId: string,
    page: number,
    limit: number,
  ): Promise<{
    items: Array<{
      id: string;
      title: string | null;
      createdAt: Date;
      updatedAt: Date;
      messageCount: number;
    }>;
    pagination: { page: number; limit: number; total: number; totalPages: number };
  }>;
  getById(
    userId: string,
    conversationId: string,
  ): Promise<{
    id: string;
    title: string | null;
    createdAt: Date;
    updatedAt: Date;
    pendingConfirmation: PendingConfirmationSummary | null;
    messages: Array<{
      id: string;
      role: string;
      content: string;
      toolTraces: unknown;
      createdAt: Date;
    }>;
  }>;
  delete(userId: string, conversationId: string): Promise<{ deleted: true; id: string }>;
}

const EMPTY_PENDING: PendingConfirmationState = {
  confirmationId: null,
  totalInr: null,
  requiresHighValue: false,
  highValueWarned: false,
  expiresAt: null,
};

function hashConfirmationToken(token: string): string {
  return createHash('sha256').update(token, 'utf8').digest('hex');
}

async function resolveSafePendingSummary(
  prisma: PrismaClient,
  userId: string,
  conv: {
    pendingConfirmationId: string | null;
    pendingConfirmationExpiresAt: Date | null;
  },
): Promise<PendingConfirmationSummary | null> {
  if (!conv.pendingConfirmationId) return null;

  const now = new Date();
  if (!conv.pendingConfirmationExpiresAt || conv.pendingConfirmationExpiresAt <= now) {
    return null;
  }

  const tokenHash = hashConfirmationToken(conv.pendingConfirmationId);
  const confirmation = await prisma.orderConfirmation.findFirst({
    where: {
      tokenHash,
      userId,
      status: 'PENDING',
      usedAt: null,
      revokedAt: null,
      expiresAt: { gt: now },
    },
    select: {
      totalInrSnapshot: true,
      requiresExtraConfirmation: true,
      expiresAt: true,
    },
  });

  if (!confirmation) {
    return null;
  }

  return {
    required: true,
    requiresHighValue: confirmation.requiresExtraConfirmation,
    totalInr: confirmation.totalInrSnapshot,
    expiresAt: confirmation.expiresAt.toISOString(),
  };
}

export function createPrismaConversationStore(prisma: PrismaClient): ConversationStore {
  return {
    async createOrLoad(userId: string, conversationId?: string): Promise<LoadedConversation> {
      if (!conversationId) {
        const created = await prisma.agentConversation.create({
          data: { userId },
        });
        return {
          id: created.id,
          userId: created.userId,
          title: created.title,
          pendingConfirmation: { ...EMPTY_PENDING },
          messages: [],
        };
      }

      const existing = await prisma.agentConversation.findFirst({
        where: { id: conversationId, userId },
        include: {
          messages: {
            orderBy: { createdAt: 'asc' },
          },
        },
      });

      if (!existing) {
        throw new AgentError(404, 'CONVERSATION_NOT_FOUND', 'Conversation was not found.');
      }

      let pendingConfirmation: PendingConfirmationState = { ...EMPTY_PENDING };
      if (existing.pendingConfirmationId) {
        const now = new Date();
        if (existing.pendingConfirmationExpiresAt && existing.pendingConfirmationExpiresAt <= now) {
          // Preserve expired metadata so the agent can report CONFIRMATION_EXPIRED cleanly.
          pendingConfirmation = {
            confirmationId: existing.pendingConfirmationId,
            totalInr: existing.pendingTotalInr,
            requiresHighValue: existing.pendingRequiresHighValue,
            highValueWarned: existing.pendingHighValueWarned,
            expiresAt: existing.pendingConfirmationExpiresAt,
          };
        } else {
          const tokenHash = hashConfirmationToken(existing.pendingConfirmationId);
          const confirmation = await prisma.orderConfirmation.findFirst({
            where: {
              tokenHash,
              userId,
              status: 'PENDING',
              usedAt: null,
              revokedAt: null,
              expiresAt: { gt: now },
            },
            select: {
              totalInrSnapshot: true,
              requiresExtraConfirmation: true,
              expiresAt: true,
            },
          });
          if (confirmation) {
            pendingConfirmation = {
              confirmationId: existing.pendingConfirmationId,
              totalInr: confirmation.totalInrSnapshot,
              requiresHighValue: confirmation.requiresExtraConfirmation,
              highValueWarned: existing.pendingHighValueWarned,
              expiresAt: confirmation.expiresAt,
            };
          }
        }
      }

      return {
        id: existing.id,
        userId: existing.userId,
        title: existing.title,
        pendingConfirmation,
        messages: existing.messages.map((m) => ({
          role: m.role === 'assistant' ? 'assistant' : 'user',
          content: m.content,
          toolTraces: Array.isArray(m.toolTraces)
            ? (m.toolTraces as unknown as ToolTraceEntry[])
            : null,
          createdAt: m.createdAt,
        })),
      };
    },

    async saveTurn(options): Promise<void> {
      await prisma.$transaction(async (tx) => {
        await tx.agentMessage.createMany({
          data: [
            {
              conversationId: options.conversationId,
              role: 'user',
              content: options.userMessage,
            },
            {
              conversationId: options.conversationId,
              role: 'assistant',
              content: options.assistantMessage,
              toolTraces:
                options.toolTraces.length > 0
                  ? (options.toolTraces as unknown as Prisma.InputJsonValue)
                  : Prisma.JsonNull,
            },
          ],
        });

        await tx.agentConversation.updateMany({
          where: { id: options.conversationId, userId: options.userId },
          data: {
            ...(options.titleIfUnset ? { title: options.titleIfUnset } : {}),
            pendingConfirmationId: options.pendingConfirmation.confirmationId,
            pendingTotalInr: options.pendingConfirmation.totalInr,
            pendingRequiresHighValue: options.pendingConfirmation.requiresHighValue,
            pendingHighValueWarned: options.pendingConfirmation.highValueWarned,
            pendingConfirmationExpiresAt: options.pendingConfirmation.expiresAt,
          },
        });
      });
    },

    async list(userId: string, page: number, limit: number) {
      const skip = (page - 1) * limit;
      const where = { userId };
      const [total, rows] = await Promise.all([
        prisma.agentConversation.count({ where }),
        prisma.agentConversation.findMany({
          where,
          skip,
          take: limit,
          orderBy: { updatedAt: 'desc' },
          include: { _count: { select: { messages: true } } },
        }),
      ]);

      return {
        items: rows.map((row) => ({
          id: row.id,
          title: row.title,
          createdAt: row.createdAt,
          updatedAt: row.updatedAt,
          messageCount: row._count.messages,
        })),
        pagination: {
          page,
          limit,
          total,
          totalPages: Math.max(1, Math.ceil(total / limit)),
        },
      };
    },

    async getById(userId: string, conversationId: string) {
      const conv = await prisma.agentConversation.findFirst({
        where: { id: conversationId, userId },
        include: {
          messages: {
            orderBy: { createdAt: 'asc' },
          },
        },
      });
      if (!conv) {
        throw new AgentError(404, 'CONVERSATION_NOT_FOUND', 'Conversation was not found.');
      }

      const pendingConfirmation = await resolveSafePendingSummary(prisma, userId, conv);

      return {
        id: conv.id,
        title: conv.title,
        createdAt: conv.createdAt,
        updatedAt: conv.updatedAt,
        pendingConfirmation,
        messages: conv.messages.map((m) => ({
          id: m.id,
          role: m.role,
          content: m.content,
          toolTraces: m.toolTraces,
          createdAt: m.createdAt,
        })),
      };
    },

    async delete(userId: string, conversationId: string) {
      const deleted = await prisma.agentConversation.deleteMany({
        where: { id: conversationId, userId },
      });
      if (deleted.count === 0) {
        throw new AgentError(404, 'CONVERSATION_NOT_FOUND', 'Conversation was not found.');
      }
      return { deleted: true, id: conversationId };
    },
  };
}
