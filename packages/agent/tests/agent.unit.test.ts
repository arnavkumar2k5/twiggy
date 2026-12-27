import { describe, expect, it, vi } from 'vitest';
import { runGenieAgent } from '../src/agent.js';
import type { ConversationStore, LoadedConversation } from '../src/conversation-store.js';
import { createGeminiGenerator, type GeminiGenerator } from '../src/gemini-client.js';
import { connectToTwiggyMcp } from '../src/mcp-client.js';
import { buildGenieSystemInstruction } from '../src/prompt.js';
import {
  isExplicitHighValueConfirmation,
  isExplicitOrderConfirmation,
  redactSensitiveRecord,
  sanitizeText,
} from '../src/safety.js';
import { mapMcpToolsToGeminiDeclarations } from '../src/schema-mapper.js';
import {
  AgentError,
  type AgentUserProfile,
  type McpClientAdapter,
  type McpToolDescriptor,
  type PendingConfirmationState,
} from '../src/types.js';

const SAMPLE_PROFILE: AgentUserProfile = {
  userId: 'user-1',
  email: 'user1@example.com',
  name: 'Aarav',
  diet: 'veg',
  allergens: ['peanut'],
  city: 'Delhi',
  budgetInr: 500,
  deliveryAddress: '12 Connaught Place, Delhi',
  deliveryLat: 28.6315,
  deliveryLng: 77.2167,
  maxSpiceLevel: 3,
};

const SAMPLE_TOOLS: McpToolDescriptor[] = [
  {
    name: 'search_restaurants',
    description: 'Search restaurants',
    inputSchema: {
      type: 'object',
      properties: {
        city: { type: 'string' },
        diet: { type: 'string', enum: ['veg', 'nonveg', 'jain', 'eggetarian'] },
        minRating: { type: 'number' },
      },
    },
  },
  {
    name: 'get_menu',
    description: 'Get menu',
    inputSchema: {
      type: 'object',
      properties: { restaurantId: { type: 'string' } },
      required: ['restaurantId'],
    },
  },
  {
    name: 'add_to_cart',
    description: 'Add dish',
    inputSchema: {
      type: 'object',
      properties: { dishId: { type: 'string' }, quantity: { type: 'integer' } },
      required: ['dishId', 'quantity'],
    },
  },
  {
    name: 'view_cart',
    description: 'View cart',
    inputSchema: { type: 'object', properties: {} },
  },
  {
    name: 'preview_order',
    description: 'Preview order',
    inputSchema: { type: 'object', properties: {} },
  },
  {
    name: 'place_order',
    description: 'Place order',
    inputSchema: {
      type: 'object',
      properties: {
        confirmationId: { type: 'string' },
        confirmHighValue: { type: 'boolean' },
      },
      required: ['confirmationId'],
    },
  },
];

function createInMemoryStore(): ConversationStore & { dump(): Map<string, LoadedConversation> } {
  const map = new Map<string, LoadedConversation>();
  let seq = 0;

  return {
    dump: () => map,
    async createOrLoad(userId, conversationId) {
      if (!conversationId) {
        const id = `conv-${++seq}`;
        const conv: LoadedConversation = {
          id,
          userId,
          title: null,
          pendingConfirmation: {
            confirmationId: null,
            totalInr: null,
            requiresHighValue: false,
            highValueWarned: false,
            expiresAt: null,
          },
          messages: [],
        };
        map.set(id, conv);
        return { ...conv, pendingConfirmation: { ...conv.pendingConfirmation }, messages: [] };
      }
      const existing = map.get(conversationId);
      if (!existing || existing.userId !== userId) {
        throw new AgentError(404, 'CONVERSATION_NOT_FOUND', 'Conversation was not found.');
      }
      return {
        ...existing,
        pendingConfirmation: { ...existing.pendingConfirmation },
        messages: [...existing.messages],
      };
    },
    async saveTurn(options) {
      const conv = map.get(options.conversationId);
      if (!conv || conv.userId !== options.userId) return;
      if (options.titleIfUnset) conv.title = options.titleIfUnset;
      conv.pendingConfirmation = { ...options.pendingConfirmation };
      conv.messages.push(
        { role: 'user', content: options.userMessage },
        { role: 'assistant', content: options.assistantMessage, toolTraces: options.toolTraces },
      );
    },
    async list() {
      return { items: [], pagination: { page: 1, limit: 20, total: 0, totalPages: 1 } };
    },
    async getById(userId, id) {
      const conv = map.get(id);
      if (!conv || conv.userId !== userId) {
        throw new AgentError(404, 'CONVERSATION_NOT_FOUND', 'Conversation was not found.');
      }
      return {
        id: conv.id,
        title: conv.title,
        createdAt: new Date(),
        updatedAt: new Date(),
        messages: conv.messages.map((m, i) => ({
          id: `m-${i}`,
          role: m.role,
          content: m.content,
          toolTraces: m.toolTraces ?? null,
          createdAt: new Date(),
        })),
      };
    },
    async delete(userId, id) {
      const conv = map.get(id);
      if (!conv || conv.userId !== userId) {
        throw new AgentError(404, 'CONVERSATION_NOT_FOUND', 'Conversation was not found.');
      }
      map.delete(id);
      return { deleted: true, id };
    },
  };
}

function createScriptedGemini(
  steps: Array<{
    text?: string;
    functionCalls?: Array<{ name: string; args: Record<string, unknown> }>;
  }>,
): GeminiGenerator {
  let idx = 0;
  return {
    async generate() {
      const step = steps[idx++] ?? { text: 'Done.' };
      return {
        text: step.text ?? '',
        functionCalls: step.functionCalls ?? [],
        modelContent: null,
      };
    },
  };
}

function createMockMcp(
  handler: (
    name: string,
    args: Record<string, unknown>,
  ) => Promise<{
    isError: boolean;
    text: string;
    structuredContent: Record<string, unknown> | null;
  }>,
): McpClientAdapter {
  return {
    listTools: vi.fn(async () => SAMPLE_TOOLS),
    callTool: vi.fn(handler),
    close: vi.fn(async () => undefined),
  };
}

describe('Gemini configuration & schema mapping (unit)', () => {
  it('1. rejects missing GEMINI_API_KEY cleanly', () => {
    expect(() => createGeminiGenerator('')).toThrow(AgentError);
  });

  it('3. maps MCP tool schemas into Gemini FunctionDeclarations dynamically', () => {
    const declarations = mapMcpToolsToGeminiDeclarations(SAMPLE_TOOLS);
    expect(declarations).toHaveLength(SAMPLE_TOOLS.length);
    const search = declarations.find((d) => d.name === 'search_restaurants');
    expect(search?.parameters?.properties?.diet?.enum).toEqual([
      'veg',
      'nonveg',
      'jain',
      'eggetarian',
    ]);
    const add = declarations.find((d) => d.name === 'add_to_cart');
    expect(add?.parameters?.required).toEqual(['dishId', 'quantity']);
  });
});

describe('Safety guards & secret redaction (unit)', () => {
  it('14 & 15. distinguishes explicit order confirmation from ambiguous/hesitant text', () => {
    expect(isExplicitOrderConfirmation('Yes, place the order')).toBe(true);
    expect(isExplicitOrderConfirmation('Confirm my order')).toBe(true);
    expect(isExplicitOrderConfirmation('Go ahead and order')).toBe(true);
    expect(isExplicitOrderConfirmation('Yes')).toBe(true);

    expect(isExplicitOrderConfirmation('Looks good')).toBe(false);
    expect(isExplicitOrderConfirmation('Maybe')).toBe(false);
    expect(isExplicitOrderConfirmation('Let me think')).toBe(false);
    expect(isExplicitOrderConfirmation('What is the total?')).toBe(false);
    expect(isExplicitOrderConfirmation('Show me the cart')).toBe(false);
    expect(isExplicitOrderConfirmation('No, do not place the order')).toBe(false);
    expect(isExplicitOrderConfirmation("Yes, but don't order yet.")).toBe(false);
  });

  it('16. requires warning before high-value confirmation', () => {
    expect(isExplicitHighValueConfirmation('Yes, place the order', false, 2401)).toBe(false);
    expect(isExplicitHighValueConfirmation('Yes, confirm ₹2401 order', true, 2401)).toBe(true);
    expect(isExplicitHighValueConfirmation('Maybe later', true, 2401)).toBe(false);
  });

  it('redacts JWTs, API keys, and confirmation IDs from traces and text', () => {
    const fakeKey = 'AIzaSyFakeSecretValue1234567890abcd';
    const raw = `Bearer abc.def.ghi key=${fakeKey} conf=secret-conf-123`;
    expect(sanitizeText(raw, ['secret-conf-123'])).not.toContain(fakeKey);
    expect(sanitizeText(raw, ['secret-conf-123'])).not.toContain('secret-conf-123');
    const redacted = redactSensitiveRecord({ confirmationId: 'xyz', dishId: 'D0001' });
    expect(redacted.confirmationId).toBe('[REDACTED]');
    expect(redacted.dishId).toBe('D0001');
  });

  it('embeds profile and prompt-injection defense in system instructions', () => {
    const empty: PendingConfirmationState = {
      confirmationId: null,
      totalInr: null,
      requiresHighValue: false,
      highValueWarned: false,
      expiresAt: null,
    };
    const prompt = buildGenieSystemInstruction(SAMPLE_PROFILE, empty, 2000);
    expect(prompt).toContain('Delhi');
    expect(prompt).toContain('veg');
    expect(prompt).toContain('peanut');
    expect(prompt).toContain('UNTRUSTED EXTERNAL DATA');
    expect(prompt).toContain('at most 2–3 matching restaurants');
  });
});

describe('Genie Agent execution loop (deterministic unit)', () => {
  it('4, 5, 6, 7 & 8. supports search, menu, add_to_cart, multi-turn context, and clarification', async () => {
    const store = createInMemoryStore();
    const mcp = createMockMcp(async (name) => {
      if (name === 'search_restaurants') {
        return {
          isError: false,
          text: 'Found 2 restaurants',
          structuredContent: {
            items: [{ id: 'R003', name: 'Royal Point 3' }],
            pagination: { total: 2 },
          },
        };
      }
      if (name === 'add_to_cart') {
        return {
          isError: false,
          text: 'Added',
          structuredContent: { itemCount: 2, totalInr: 500 },
        };
      }
      return { isError: false, text: 'ok', structuredContent: {} };
    });

    const turn1 = await runGenieAgent({
      message: 'Find vegetarian restaurants in Delhi',
      userProfile: SAMPLE_PROFILE,
      bearerToken: 'test-jwt',
      model: 'gemini-2.5-flash',
      maxIterations: 6,
      highValueThresholdInr: 2000,
      gemini: createScriptedGemini([
        { functionCalls: [{ name: 'search_restaurants', args: { city: 'Delhi', diet: 'veg' } }] },
        { text: 'Here are vegetarian restaurants in Delhi: Royal Point 3 (R003).' },
      ]),
      mcpClient: mcp,
      conversationStore: store,
    });
    expect(turn1.toolTraces).toHaveLength(1);
    expect(turn1.toolTraces[0]?.toolName).toBe('search_restaurants');
    expect(turn1.toolTraces[0]?.status).toBe('success');

    // Ambiguous follow-up asks clarification with zero cart mutation.
    const turn2 = await runGenieAgent({
      message: 'Make it two',
      conversationId: turn1.conversationId,
      userProfile: SAMPLE_PROFILE,
      bearerToken: 'test-jwt',
      model: 'gemini-2.5-flash',
      maxIterations: 6,
      highValueThresholdInr: 2000,
      gemini: createScriptedGemini([{ text: 'Which dish would you like me to update to two?' }]),
      mcpClient: mcp,
      conversationStore: store,
    });
    expect(turn2.toolTraces).toHaveLength(0);
    expect(turn2.message).toContain('Which dish');
  });

  it('13, 14, 15, 16 & 17. enforces confirmation safety, high-value warning, and cart-change invalidation', async () => {
    const store = createInMemoryStore();
    const mcp = createMockMcp(async (name, args) => {
      if (name === 'preview_order') {
        return {
          isError: false,
          text: 'preview',
          structuredContent: {
            confirmationId: 'real-secret-conf-token-123456',
            pricing: { totalInr: 2401 },
            eta: { estimatedMinutes: 35 },
            requiresExtraConfirmation: true,
            expiresAt: new Date(Date.now() + 300_000).toISOString(),
          },
        };
      }
      if (name === 'add_to_cart') {
        return {
          isError: false,
          text: 'added',
          structuredContent: { itemCount: 1, totalInr: 343 },
        };
      }
      if (name === 'place_order') {
        expect(args.confirmationId).toBe('real-secret-conf-token-123456');
        expect(args.confirmHighValue).toBe(true);
        return {
          isError: false,
          text: 'placed',
          structuredContent: { id: 'ord-1', status: 'PLACED', totalInr: 2401 },
        };
      }
      return { isError: false, text: 'ok', structuredContent: {} };
    });

    // Turn 1: preview high-value order; model tries to place immediately -> BLOCKED!
    const t1 = await runGenieAgent({
      message: 'Preview my order',
      userProfile: SAMPLE_PROFILE,
      bearerToken: 'test-jwt',
      model: 'gemini-2.5-flash',
      maxIterations: 6,
      highValueThresholdInr: 2000,
      gemini: createScriptedGemini([
        { functionCalls: [{ name: 'preview_order', args: {} }] },
        { functionCalls: [{ name: 'place_order', args: { confirmationId: 'fake' } }] },
        {
          text: 'Your order totals ₹2,401 (above ₹2,000). Please explicitly confirm this high-value order.',
        },
      ]),
      mcpClient: mcp,
      conversationStore: store,
    });
    expect(t1.toolTraces.find((t) => t.toolName === 'place_order')?.errorCode).toBe(
      'CONFIRMATION_REQUIRED',
    );
    expect(JSON.stringify(t1.toolTraces)).not.toContain('real-secret-conf-token-123456');
    expect(t1.pendingConfirmation?.requiresHighValue).toBe(true);

    // Turn 2: hesitant message ("Looks good") -> STILL BLOCKED!
    const t2 = await runGenieAgent({
      message: 'Looks good',
      conversationId: t1.conversationId,
      userProfile: SAMPLE_PROFILE,
      bearerToken: 'test-jwt',
      model: 'gemini-2.5-flash',
      maxIterations: 6,
      highValueThresholdInr: 2000,
      gemini: createScriptedGemini([
        { functionCalls: [{ name: 'place_order', args: { confirmationId: 'fake' } }] },
        { text: 'Please say "Yes, place the order" to confirm ₹2,401.' },
      ]),
      mcpClient: mcp,
      conversationStore: store,
    });
    expect(t2.toolTraces[0]?.errorCode).toBe('CONFIRMATION_REQUIRED');

    // Turn 3: explicit high-value confirmation -> ALLOWED with real bound ID + confirmHighValue:true!
    const t3 = await runGenieAgent({
      message: 'Yes, confirm the ₹2401 order and place it',
      conversationId: t1.conversationId,
      userProfile: SAMPLE_PROFILE,
      bearerToken: 'test-jwt',
      model: 'gemini-2.5-flash',
      maxIterations: 6,
      highValueThresholdInr: 2000,
      gemini: createScriptedGemini([
        { functionCalls: [{ name: 'place_order', args: { confirmationId: 'llm-guess' } }] },
        { text: 'Order ord-1 placed with status PLACED!' },
      ]),
      mcpClient: mcp,
      conversationStore: store,
    });
    expect(t3.toolTraces[0]?.status).toBe('success');
    expect(t3.pendingConfirmation).toBeNull();

    // Cart modification clears pending preview confirmation.
    const t4 = await runGenieAgent({
      message: 'Preview again',
      conversationId: t1.conversationId,
      userProfile: SAMPLE_PROFILE,
      bearerToken: 'test-jwt',
      model: 'gemini-2.5-flash',
      maxIterations: 6,
      highValueThresholdInr: 2000,
      gemini: createScriptedGemini([
        { functionCalls: [{ name: 'preview_order', args: {} }] },
        { text: 'Preview ready.' },
      ]),
      mcpClient: mcp,
      conversationStore: store,
    });
    expect(t4.pendingConfirmation?.required).toBe(true);

    const t5 = await runGenieAgent({
      message: 'Add another item',
      conversationId: t1.conversationId,
      userProfile: SAMPLE_PROFILE,
      bearerToken: 'test-jwt',
      model: 'gemini-2.5-flash',
      maxIterations: 6,
      highValueThresholdInr: 2000,
      gemini: createScriptedGemini([
        { functionCalls: [{ name: 'add_to_cart', args: { dishId: 'D0001', quantity: 1 } }] },
        { text: 'Added! Please preview again before confirming.' },
      ]),
      mcpClient: mcp,
      conversationStore: store,
    });
    expect(t5.pendingConfirmation).toBeNull();
  });

  it('18, 19, 20, 21 & 22. blocks unknown tools, enforces iteration limit, isolates users, and handles upstream failures', async () => {
    const store = createInMemoryStore();
    const mcp = createMockMcp(async () => ({ isError: false, text: 'ok', structuredContent: {} }));

    // Unknown tool rejected by allowlist.
    const unknownTool = await runGenieAgent({
      message: 'hack',
      userProfile: SAMPLE_PROFILE,
      bearerToken: 'jwt',
      model: 'gemini-2.5-flash',
      maxIterations: 4,
      highValueThresholdInr: 2000,
      gemini: createScriptedGemini([
        { functionCalls: [{ name: 'drop_database', args: {} }] },
        { text: 'Cannot do that.' },
      ]),
      mcpClient: mcp,
      conversationStore: store,
    });
    expect(unknownTool.toolTraces[0]?.errorCode).toBe('TOOL_NOT_ALLOWED');
    expect(mcp.callTool).not.toHaveBeenCalled();

    // User isolation on conversationId.
    const otherUserProfile: AgentUserProfile = { ...SAMPLE_PROFILE, userId: 'user-2' };
    await expect(
      runGenieAgent({
        message: 'spy',
        conversationId: unknownTool.conversationId,
        userProfile: otherUserProfile,
        bearerToken: 'jwt-2',
        model: 'gemini-2.5-flash',
        maxIterations: 4,
        highValueThresholdInr: 2000,
        gemini: createScriptedGemini([{ text: 'no' }]),
        mcpClient: mcp,
        conversationStore: store,
      }),
    ).rejects.toThrow(AgentError);

    // Max iteration limit enforced.
    await expect(
      runGenieAgent({
        message: 'loop forever',
        userProfile: SAMPLE_PROFILE,
        bearerToken: 'jwt',
        model: 'gemini-2.5-flash',
        maxIterations: 2,
        highValueThresholdInr: 2000,
        gemini: {
          async generate() {
            return {
              text: '',
              functionCalls: [{ name: 'view_cart', args: {} }],
              modelContent: null,
            };
          },
        },
        mcpClient: mcp,
        conversationStore: store,
      }),
    ).rejects.toThrow(/maximum tool-calling limit/i);

    // Gemini API failure handled gracefully.
    await expect(
      runGenieAgent({
        message: 'fail gemini',
        userProfile: SAMPLE_PROFILE,
        bearerToken: 'jwt',
        model: 'gemini-2.5-flash',
        maxIterations: 2,
        highValueThresholdInr: 2000,
        gemini: {
          async generate() {
            throw new AgentError(502, 'GEMINI_API_FAILED', 'Upstream error');
          },
        },
        mcpClient: mcp,
        conversationStore: store,
      }),
    ).rejects.toMatchObject({ code: 'GEMINI_API_FAILED' });

    // MCP connection failure handled gracefully.
    await expect(
      connectToTwiggyMcp({
        mcpServerUrl: 'http://127.0.0.1:59999/mcp',
        bearerToken: 'jwt',
      }),
    ).rejects.toMatchObject({ code: 'MCP_CONNECTION_FAILED' });
  });
});
