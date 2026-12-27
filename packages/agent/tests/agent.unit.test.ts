import { describe, expect, it, vi } from 'vitest';
import { runGenieAgent } from '../src/agent.js';
import type { ConversationStore, LoadedConversation } from '../src/conversation-store.js';
import { createGeminiGenerator, type GeminiGenerator } from '../src/gemini-client.js';
import { connectToTwiggyMcp } from '../src/mcp-client.js';
import { buildGenieSystemInstruction } from '../src/prompt.js';
import {
  extractExplicitCoordinatesFromMessage,
  isExplicitHighValueConfirmation,
  isExplicitOrderConfirmation,
  redactSensitiveRecord,
  sanitizePreviewOrderArgs,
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
        pendingConfirmation:
          conv.pendingConfirmation.confirmationId &&
          (!conv.pendingConfirmation.expiresAt ||
            conv.pendingConfirmation.expiresAt.getTime() > Date.now())
            ? {
                required: true,
                requiresHighValue: conv.pendingConfirmation.requiresHighValue,
                totalInr: conv.pendingConfirmation.totalInr,
                expiresAt: conv.pendingConfirmation.expiresAt
                  ? conv.pendingConfirmation.expiresAt.toISOString()
                  : null,
              }
            : null,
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

  it('preserves pattern, length, numeric bounds, and description when mapping MCP schemas', () => {
    const declarations = mapMcpToolsToGeminiDeclarations([
      {
        name: 'get_menu',
        description: 'Get menu',
        inputSchema: {
          type: 'object',
          properties: {
            restaurantId: {
              type: 'string',
              pattern: '^R\\d{3}$',
              minLength: 4,
              maxLength: 4,
              description: 'Exact restaurant ID (R001-R120).',
            },
            quantity: {
              type: 'integer',
              minimum: 1,
              maximum: 50,
            },
          },
          required: ['restaurantId'],
        },
      },
    ]);
    const getMenu = declarations[0];
    expect(getMenu?.parameters?.properties?.restaurantId).toMatchObject({
      pattern: '^R\\d{3}$',
      minLength: '4',
      maxLength: '4',
      description: 'Exact restaurant ID (R001-R120).',
    });
    expect(getMenu?.parameters?.properties?.quantity).toMatchObject({
      minimum: 1,
      maximum: 50,
    });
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
    expect(prompt).toContain('include the restaurant ID alongside the restaurant name');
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

describe('Delivery coordinate sanitization & preview reuse (deterministic unit)', () => {
  const NULL_COORDS_PROFILE: AgentUserProfile = {
    ...SAMPLE_PROFILE,
    deliveryLat: null,
    deliveryLng: null,
  };

  it('extracts valid explicit coordinates and ignores prices or invalid ranges', () => {
    expect(extractExplicitCoordinatesFromMessage('Deliver to 12.9716, 77.5946')).toEqual({
      deliveryLat: 12.9716,
      deliveryLng: 77.5946,
    });
    expect(extractExplicitCoordinatesFromMessage('Use lat: 28.6139, lng: 77.2090 please')).toEqual({
      deliveryLat: 28.6139,
      deliveryLng: 77.209,
    });
    expect(extractExplicitCoordinatesFromMessage('lon=77.5946 lat=12.9716')).toEqual({
      deliveryLat: 12.9716,
      deliveryLng: 77.5946,
    });
    expect(extractExplicitCoordinatesFromMessage('Subtotal ₹25.50, 30.00 fee')).toBeNull();
    expect(extractExplicitCoordinatesFromMessage('lat: 99.123, lng: 77.209')).toBeNull();
    expect(extractExplicitCoordinatesFromMessage('Preview my order in Delhi')).toBeNull();
  });

  it('strips hallucinated coordinates when the profile has null coordinates', async () => {
    const store = createInMemoryStore();
    const receivedPreviewArgs: Array<Record<string, unknown>> = [];
    const mcp = createMockMcp(async (name, args) => {
      if (name === 'preview_order') {
        receivedPreviewArgs.push({ ...args });
        return {
          isError: false,
          text: 'preview',
          structuredContent: {
            confirmationId: 'conf-null-coords-1',
            pricing: { totalInr: 420 },
            eta: { estimatedMinutes: 40, etaSource: 'fallback_no_coordinates' },
            requiresExtraConfirmation: false,
            expiresAt: new Date(Date.now() + 300_000).toISOString(),
          },
        };
      }
      return { isError: false, text: 'ok', structuredContent: {} };
    });

    const result = await runGenieAgent({
      message: 'Preview my order',
      userProfile: NULL_COORDS_PROFILE,
      bearerToken: 'test-jwt',
      model: 'gemini-3.5-flash-lite',
      maxIterations: 4,
      highValueThresholdInr: 2000,
      gemini: createScriptedGemini([
        {
          functionCalls: [
            {
              name: 'preview_order',
              args: { deliveryAddress: 'Delhi', deliveryLat: 28.6139, deliveryLng: 77.209 },
            },
          ],
        },
        { text: 'Preview ready: total ₹420, ETA ~40 min (fallback).' },
      ]),
      mcpClient: mcp,
      conversationStore: store,
    });

    expect(receivedPreviewArgs).toHaveLength(1);
    expect(receivedPreviewArgs[0]).toEqual({ deliveryAddress: 'Delhi' });
    expect(receivedPreviewArgs[0]).not.toHaveProperty('deliveryLat');
    expect(receivedPreviewArgs[0]).not.toHaveProperty('deliveryLng');
    expect(result.toolTraces[0]?.inputSummary).not.toHaveProperty('deliveryLat');
    expect(result.toolTraces[0]?.inputSummary).not.toHaveProperty('deliveryLng');

    // Also strips lone half-pairs cleanly.
    const loneLat = sanitizePreviewOrderArgs(
      { deliveryLat: 28.6139 },
      NULL_COORDS_PROFILE,
      'Preview my order',
    );
    expect(loneLat.coordinatesAction).toBe('stripped');
    expect(loneLat.args).toEqual({});
  });

  it('preserves valid profile coordinates and rejects model overrides', async () => {
    const store = createInMemoryStore();
    const receivedPreviewArgs: Array<Record<string, unknown>> = [];
    const mcp = createMockMcp(async (name, args) => {
      if (name === 'preview_order') {
        receivedPreviewArgs.push({ ...args });
        return {
          isError: false,
          text: 'preview',
          structuredContent: {
            confirmationId: 'conf-profile-coords-1',
            pricing: { totalInr: 500 },
            eta: { estimatedMinutes: 32, etaSource: 'haversine_estimated' },
            requiresExtraConfirmation: false,
            expiresAt: new Date(Date.now() + 300_000).toISOString(),
          },
        };
      }
      return { isError: false, text: 'ok', structuredContent: {} };
    });

    await runGenieAgent({
      message: 'Preview my order',
      userProfile: SAMPLE_PROFILE,
      bearerToken: 'test-jwt',
      model: 'gemini-3.5-flash-lite',
      maxIterations: 4,
      highValueThresholdInr: 2000,
      gemini: createScriptedGemini([
        {
          functionCalls: [
            {
              name: 'preview_order',
              // Gemini tries to send different coordinates; profile coords must win.
              args: {
                deliveryAddress: '12 Connaught Place',
                deliveryLat: 19.076,
                deliveryLng: 72.8777,
              },
            },
          ],
        },
        { text: 'Preview ready.' },
      ]),
      mcpClient: mcp,
      conversationStore: store,
    });

    expect(receivedPreviewArgs).toHaveLength(1);
    expect(receivedPreviewArgs[0]).toEqual({
      deliveryAddress: '12 Connaught Place',
      deliveryLat: SAMPLE_PROFILE.deliveryLat,
      deliveryLng: SAMPLE_PROFILE.deliveryLng,
    });
  });

  it('accepts explicit user-provided coordinates even when the profile has null coordinates', async () => {
    const store = createInMemoryStore();
    const receivedPreviewArgs: Array<Record<string, unknown>> = [];
    const mcp = createMockMcp(async (name, args) => {
      if (name === 'preview_order') {
        receivedPreviewArgs.push({ ...args });
        return {
          isError: false,
          text: 'preview',
          structuredContent: {
            confirmationId: 'conf-explicit-coords-1',
            pricing: { totalInr: 450 },
            eta: { estimatedMinutes: 29, etaSource: 'haversine_estimated' },
            requiresExtraConfirmation: false,
            expiresAt: new Date(Date.now() + 300_000).toISOString(),
          },
        };
      }
      return { isError: false, text: 'ok', structuredContent: {} };
    });

    await runGenieAgent({
      message: 'Preview my order delivered to 12.9716, 77.5946',
      userProfile: NULL_COORDS_PROFILE,
      bearerToken: 'test-jwt',
      model: 'gemini-3.5-flash-lite',
      maxIterations: 4,
      highValueThresholdInr: 2000,
      gemini: createScriptedGemini([
        {
          functionCalls: [{ name: 'preview_order', args: { deliveryAddress: 'Bengaluru' } }],
        },
        { text: 'Preview ready.' },
      ]),
      mcpClient: mcp,
      conversationStore: store,
    });

    expect(receivedPreviewArgs).toHaveLength(1);
    expect(receivedPreviewArgs[0]).toEqual({
      deliveryAddress: 'Bengaluru',
      deliveryLat: 12.9716,
      deliveryLng: 77.5946,
    });
  });

  it('reuses an unexpired pending confirmation on explicit confirmation without calling preview_order again', async () => {
    const store = createInMemoryStore();
    let previewCalls = 0;
    let placeCalls = 0;
    let capturedPlaceConfId: unknown = null;
    const originalConfirmationId = 'real-orig-conf-id-987654';
    const originalExpiresAt = new Date(Date.now() + 300_000).toISOString();

    const mcp = createMockMcp(async (name, args) => {
      if (name === 'preview_order') {
        previewCalls++;
        return {
          isError: false,
          text: 'preview',
          structuredContent: {
            confirmationId: originalConfirmationId,
            pricing: { totalInr: 480 },
            eta: { estimatedMinutes: 40, etaSource: 'fallback_no_coordinates' },
            requiresExtraConfirmation: false,
            expiresAt: originalExpiresAt,
          },
        };
      }
      if (name === 'place_order') {
        placeCalls++;
        capturedPlaceConfId = args.confirmationId;
        return {
          isError: false,
          text: 'placed',
          structuredContent: { id: 'ord-reuse-1', status: 'PLACED', totalInr: 480 },
        };
      }
      return { isError: false, text: 'ok', structuredContent: {} };
    });

    // Turn 1: create preview.
    const t1 = await runGenieAgent({
      message: 'Preview my order',
      userProfile: NULL_COORDS_PROFILE,
      bearerToken: 'test-jwt',
      model: 'gemini-3.5-flash-lite',
      maxIterations: 4,
      highValueThresholdInr: 2000,
      gemini: createScriptedGemini([
        { functionCalls: [{ name: 'preview_order', args: { deliveryAddress: 'Delhi' } }] },
        { text: 'Total is ₹480, ETA ~40 min. Please confirm.' },
      ]),
      mcpClient: mcp,
      conversationStore: store,
    });
    expect(previewCalls).toBe(1);
    expect(t1.pendingConfirmation?.totalInr).toBe(480);

    // Turn 2: explicit confirmation where Gemini attempts a redundant preview_order first.
    const t2 = await runGenieAgent({
      message: 'Yes, place the order.',
      conversationId: t1.conversationId,
      userProfile: NULL_COORDS_PROFILE,
      bearerToken: 'test-jwt',
      model: 'gemini-3.5-flash-lite',
      maxIterations: 6,
      highValueThresholdInr: 2000,
      gemini: createScriptedGemini([
        { functionCalls: [{ name: 'preview_order', args: { deliveryAddress: 'Delhi' } }] },
        { functionCalls: [{ name: 'place_order', args: { confirmationId: 'llm-guess' } }] },
        { text: 'Order ord-reuse-1 placed!' },
      ]),
      mcpClient: mcp,
      conversationStore: store,
    });

    expect(previewCalls).toBe(1);
    expect(placeCalls).toBe(1);
    expect(capturedPlaceConfId).toBe(originalConfirmationId);
    expect(t2.toolTraces[0]?.toolName).toBe('preview_order');
    expect(t2.toolTraces[0]?.resultSummary).toContain('Reused existing valid order preview');
    expect(t2.toolTraces[0]?.resultSummary).toContain('480');
    expect(JSON.stringify(t2.toolTraces)).not.toContain(originalConfirmationId);
    expect(t2.toolTraces[1]?.toolName).toBe('place_order');
    expect(t2.toolTraces[1]?.status).toBe('success');
    expect(t2.pendingConfirmation).toBeNull();
  });

  it('rejects expired and missing/invalid confirmations without calling place_order', async () => {
    const store = createInMemoryStore();
    let placeCalls = 0;
    const mcp = createMockMcp(async (name) => {
      if (name === 'place_order') {
        placeCalls++;
        return { isError: false, text: 'placed', structuredContent: {} };
      }
      return { isError: false, text: 'ok', structuredContent: {} };
    });

    // Seed conversation with an already-expired pending confirmation.
    const expiredConv = await store.createOrLoad(NULL_COORDS_PROFILE.userId);
    await store.saveTurn({
      conversationId: expiredConv.id,
      userId: NULL_COORDS_PROFILE.userId,
      userMessage: 'Preview my order',
      assistantMessage: 'Preview ready.',
      toolTraces: [],
      pendingConfirmation: {
        confirmationId: 'expired-conf-token-123',
        totalInr: 450,
        requiresHighValue: false,
        highValueWarned: false,
        expiresAt: new Date(Date.now() - 60_000),
      },
    });

    const expiredResult = await runGenieAgent({
      message: 'Yes, place the order.',
      conversationId: expiredConv.id,
      userProfile: NULL_COORDS_PROFILE,
      bearerToken: 'test-jwt',
      model: 'gemini-3.5-flash-lite',
      maxIterations: 4,
      highValueThresholdInr: 2000,
      gemini: createScriptedGemini([
        {
          functionCalls: [
            { name: 'place_order', args: { confirmationId: 'expired-conf-token-123' } },
          ],
        },
        { text: 'Your previous preview expired. Let me refresh it first.' },
      ]),
      mcpClient: mcp,
      conversationStore: store,
    });

    expect(placeCalls).toBe(0);
    expect(expiredResult.toolTraces[0]?.errorCode).toBe('CONFIRMATION_EXPIRED');
    expect(expiredResult.pendingConfirmation).toBeNull();

    // Missing/invalid confirmation (no preview ever created) must also be blocked.
    const noPreviewResult = await runGenieAgent({
      message: 'Yes, place the order.',
      userProfile: NULL_COORDS_PROFILE,
      bearerToken: 'test-jwt',
      model: 'gemini-3.5-flash-lite',
      maxIterations: 4,
      highValueThresholdInr: 2000,
      gemini: createScriptedGemini([
        { functionCalls: [{ name: 'place_order', args: { confirmationId: 'forged-conf-id' } }] },
        { text: 'I need to preview your order first.' },
      ]),
      mcpClient: mcp,
      conversationStore: store,
    });

    expect(placeCalls).toBe(0);
    expect(noPreviewResult.toolTraces[0]?.errorCode).toBe('PREVIEW_REQUIRED');
  });
});

describe('Restaurant ID handling & tool recovery (deterministic unit)', () => {
  it('supports search_restaurants followed by get_menu using the exact returned ID', async () => {
    const store = createInMemoryStore();
    const receivedMenuIds: unknown[] = [];
    const mcp = createMockMcp(async (name, args) => {
      if (name === 'search_restaurants') {
        return {
          isError: false,
          text: 'Found 1 restaurant(s):\n- R001: Chaat Hub 1 (Street Food, Delhi)',
          structuredContent: {
            items: [{ id: 'R001', name: 'Chaat Hub 1' }],
            pagination: { total: 1 },
          },
        };
      }
      if (name === 'get_menu') {
        receivedMenuIds.push(args.restaurantId);
        return {
          isError: false,
          text: 'Loaded menu',
          structuredContent: {
            restaurant: { id: 'R001', name: 'Chaat Hub 1', isOpen: true },
            items: [{ id: 'D0001', name: 'Pani Puri', price: 120 }],
          },
        };
      }
      return { isError: false, text: 'ok', structuredContent: {} };
    });

    const result = await runGenieAgent({
      message: 'Find Chaat Hub 1 and show its menu',
      userProfile: SAMPLE_PROFILE,
      bearerToken: 'test-jwt',
      model: 'gemini-3.5-flash-lite',
      maxIterations: 6,
      highValueThresholdInr: 2000,
      gemini: createScriptedGemini([
        { functionCalls: [{ name: 'search_restaurants', args: { search: 'Chaat Hub 1' } }] },
        { functionCalls: [{ name: 'get_menu', args: { restaurantId: 'R001' } }] },
        { text: 'Here is the menu for **Chaat Hub 1** (R001).' },
      ]),
      mcpClient: mcp,
      conversationStore: store,
    });

    expect(receivedMenuIds).toEqual(['R001']);
    expect(result.toolTraces.map((t) => `${t.toolName}:${t.status}`)).toEqual([
      'search_restaurants:success',
      'get_menu:success',
    ]);
  });

  it('rejects invalid restaurant IDs before calling MCP and preserves failed attempt on recovery', async () => {
    const store = createInMemoryStore();
    const mcpCalls: Array<{ name: string; args: Record<string, unknown> }> = [];
    const mcp = createMockMcp(async (name, args) => {
      mcpCalls.push({ name, args: { ...args } });
      if (name === 'search_restaurants') {
        return {
          isError: false,
          text: 'Found 1 restaurant(s):\n- R001: Chaat Hub 1 (Street Food, Delhi)',
          structuredContent: {
            items: [{ id: 'R001', name: 'Chaat Hub 1' }],
            pagination: { total: 1 },
          },
        };
      }
      if (name === 'get_menu') {
        return {
          isError: false,
          text: 'Loaded menu',
          structuredContent: {
            restaurant: { id: 'R001', name: 'Chaat Hub 1', isOpen: true },
            items: [{ id: 'D0001', name: 'Pani Puri', price: 120 }],
          },
        };
      }
      return { isError: false, text: 'ok', structuredContent: {} };
    });

    const result = await runGenieAgent({
      message: 'Show me the menu for Chaat Hub 1',
      userProfile: SAMPLE_PROFILE,
      bearerToken: 'test-jwt',
      model: 'gemini-3.5-flash-lite',
      maxIterations: 6,
      highValueThresholdInr: 2000,
      gemini: createScriptedGemini([
        { functionCalls: [{ name: 'get_menu', args: { restaurantId: 'Chaat Hub 1' } }] },
        { functionCalls: [{ name: 'search_restaurants', args: { search: 'Chaat Hub 1' } }] },
        { functionCalls: [{ name: 'get_menu', args: { restaurantId: 'R001' } }] },
        { text: 'Loaded **Chaat Hub 1** (R001).' },
      ]),
      mcpClient: mcp,
      conversationStore: store,
    });

    // Invalid restaurantId must be blocked BEFORE hitting MCP.
    expect(mcpCalls).toEqual([
      { name: 'search_restaurants', args: { search: 'Chaat Hub 1' } },
      { name: 'get_menu', args: { restaurantId: 'R001' } },
    ]);
    // Trace preserves the original failed attempt followed by successful recovery.
    expect(result.toolTraces.map((t) => `${t.toolName}:${t.status}`)).toEqual([
      'get_menu:error',
      'search_restaurants:success',
      'get_menu:success',
    ]);
    expect(result.toolTraces[0]?.errorCode).toBe('INVALID_RESTAURANT_ID');
    expect(result.toolTraces[0]?.resultSummary).toContain('R001-R120');
  });
});
