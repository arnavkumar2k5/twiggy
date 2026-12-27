import { randomBytes } from 'node:crypto';
import { existsSync } from 'node:fs';
import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import dotenv from 'dotenv';
import jwt from 'jsonwebtoken';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  connectToTwiggyMcp,
  createPrismaConversationStore,
  runGenieAgent,
  type GeminiGenerator,
} from '@twiggy/agent';
import { createApp, createEvalTokenUser } from '@twiggy/commerce-api';
import { createPrismaClient } from '@twiggy/database';
import { createMcpHttpApp } from '../src/http.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);
const WORKSPACE_ROOT = resolve(__dirname, '../../..');

const rootEnvPath = resolve(WORKSPACE_ROOT, '.env');
if (existsSync(rootEnvPath)) {
  dotenv.config({ path: rootEnvPath });
}

const hasDatabaseUrl = Boolean(process.env.DATABASE_URL);

function decodeUserId(token: string): string {
  const decoded = jwt.decode(token) as { sub?: string } | null;
  if (!decoded?.sub) throw new Error('Expected JWT sub claim');
  return decoded.sub;
}

async function listenEphemeral(app: ReturnType<typeof createMcpHttpApp>): Promise<{
  server: Server;
  baseUrl: string;
}> {
  return new Promise((resolvePromise, reject) => {
    const server = app.listen(0, '127.0.0.1', () => {
      const addr = server.address() as AddressInfo;
      resolvePromise({ server, baseUrl: `http://127.0.0.1:${addr.port}` });
    });
    server.on('error', reject);
  });
}

async function closeServer(server: Server | undefined): Promise<void> {
  if (!server) return;
  return new Promise((resolvePromise, reject) => {
    server.close((err) => (err ? reject(err) : resolvePromise()));
  });
}

function scriptedGemini(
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

describe.skipIf(!hasDatabaseUrl)('Agent + Real Remote MCP + Neon E2E Integration', () => {
  const prisma = createPrismaClient();
  const testJwtSecret = randomBytes(32).toString('hex');
  const createdUserIds: string[] = [];

  let mcpServer: Server | undefined;
  let mcpUrl = '';
  let apiServer: Server | undefined;
  let apiUrl = '';

  const trackUser = (token: string) => {
    const id = decodeUserId(token);
    if (!createdUserIds.includes(id)) createdUserIds.push(id);
    return id;
  };

  async function mintToken(
    diet: 'veg' | 'nonveg' | 'jain' | 'eggetarian',
    allergens: Array<'peanut' | 'gluten' | 'dairy' | 'egg' | 'shellfish' | 'soy' | 'tree_nut'>,
    city: string,
  ): Promise<string> {
    const { token } = await createEvalTokenUser(
      { prisma, jwtSecret: testJwtSecret, jwtExpiresIn: '24h' },
      { diet, allergens, city },
    );
    trackUser(token);
    return token;
  }

  beforeAll(async () => {
    const mcpApp = createMcpHttpApp({
      prisma,
      jwtSecret: testJwtSecret,
      confirmationTtlSeconds: 300,
      highValueThresholdInr: 2000,
    });
    const mcp = await listenEphemeral(mcpApp);
    mcpServer = mcp.server;
    mcpUrl = `${mcp.baseUrl}/mcp`;

    const apiApp = createApp({
      prisma,
      jwtSecret: testJwtSecret,
      confirmationTtlSeconds: 300,
      highValueThresholdInr: 2000,
      agent: {
        geminiModel: 'gemini-2.5-flash',
        mcpServerUrl: mcpUrl,
        maxIterations: 8,
        geminiFactory: () =>
          scriptedGemini([
            {
              functionCalls: [
                {
                  name: 'search_restaurants',
                  args: { city: 'Bengaluru', search: 'Dosa Junction 7' },
                },
              ],
            },
            {
              functionCalls: [{ name: 'get_menu', args: { restaurantId: 'R001' } }],
            },
            {
              functionCalls: [{ name: 'add_to_cart', args: { dishId: 'D0001', quantity: 1 } }],
            },
            {
              functionCalls: [{ name: 'preview_order', args: {} }],
            },
            {
              text: 'I prepared your order preview for D0001 at R001. Would you like me to place it?',
            },
          ]),
      },
    });
    const api = await listenEphemeral(apiApp);
    apiServer = api.server;
    apiUrl = api.baseUrl;
  });

  afterAll(async () => {
    await closeServer(apiServer);
    await closeServer(mcpServer);
    if (createdUserIds.length > 0) {
      await prisma.agentConversation.deleteMany({ where: { userId: { in: createdUserIds } } });
      await prisma.orderConfirmation.deleteMany({ where: { userId: { in: createdUserIds } } });
      await prisma.order.deleteMany({ where: { userId: { in: createdUserIds } } });
      await prisma.cart.deleteMany({ where: { userId: { in: createdUserIds } } });
      await prisma.user.deleteMany({ where: { id: { in: createdUserIds } } });
    }
    await prisma.$disconnect();
  });

  it('connects to live /mcp, runs chat flow, persists isolated conversations, and enforces diet/allergen/confirmation safety', async () => {
    const tokenA = await mintToken('veg', ['peanut'], 'Bengaluru');
    const tokenB = await mintToken('veg', [], 'Bengaluru');

    // POST /api/agent/chat executes real MCP discovery + tools + PostgreSQL persistence.
    const chatRes = await fetch(`${apiUrl}/api/agent/chat`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${tokenA}`,
      },
      body: JSON.stringify({ message: 'Order a veg meal in Bengaluru' }),
    });
    expect(chatRes.status).toBe(200);
    const chatBody = (await chatRes.json()) as {
      conversationId: string;
      message: string;
      toolTraces: Array<{ toolName: string; status: string }>;
      pendingConfirmation: { required: boolean; totalInr: number } | null;
    };

    expect(chatBody.conversationId).toBeTruthy();
    expect(chatBody.toolTraces.map((t) => t.toolName)).toEqual([
      'search_restaurants',
      'get_menu',
      'add_to_cart',
      'preview_order',
    ]);
    expect(chatBody.pendingConfirmation?.required).toBe(true);
    expect(chatBody.pendingConfirmation?.totalInr).toBe(373);
    expect(JSON.stringify(chatBody)).not.toContain(tokenA);

    // Conversation list / get / delete + strict cross-user isolation.
    const listA = await fetch(`${apiUrl}/api/agent/conversations`, {
      headers: { Authorization: `Bearer ${tokenA}` },
    });
    expect(listA.status).toBe(200);
    const listABody = (await listA.json()) as { items: Array<{ id: string }> };
    expect(listABody.items.some((c) => c.id === chatBody.conversationId)).toBe(true);

    const crossGet = await fetch(`${apiUrl}/api/agent/conversations/${chatBody.conversationId}`, {
      headers: { Authorization: `Bearer ${tokenB}` },
    });
    expect(crossGet.status).toBe(404);

    // Real agent dietary/allergen enforcement via live MCP server.
    const userA = await prisma.user.findUniqueOrThrow({
      where: { id: decodeUserId(tokenA) },
      include: { profile: true },
    });
    const mcpClient = await connectToTwiggyMcp({ mcpServerUrl: mcpUrl, bearerToken: tokenA });
    const store = createPrismaConversationStore(prisma);
    const safetyRun = await runGenieAgent({
      message: 'Add D0010 (peanut) and D0002 (nonveg)',
      conversationId: chatBody.conversationId,
      userProfile: {
        userId: userA.id,
        email: userA.email,
        name: userA.name,
        diet: userA.profile!.diet,
        allergens: userA.profile!.allergens,
        city: userA.profile!.city,
        budgetInr: userA.profile!.budgetInr,
        deliveryAddress: userA.profile!.defaultAddress,
        deliveryLat: userA.profile!.defaultLat,
        deliveryLng: userA.profile!.defaultLng,
        maxSpiceLevel: userA.profile!.maxSpiceLevel,
      },
      bearerToken: tokenA,
      model: 'gemini-2.5-flash',
      maxIterations: 6,
      highValueThresholdInr: 2000,
      gemini: scriptedGemini([
        { functionCalls: [{ name: 'add_to_cart', args: { dishId: 'D0010', quantity: 1 } }] },
        { functionCalls: [{ name: 'add_to_cart', args: { dishId: 'D0002', quantity: 1 } }] },
        { text: 'I cannot add those due to your peanut allergy and vegetarian preference.' },
      ]),
      mcpClient,
      conversationStore: store,
    });
    expect(safetyRun.toolTraces[0]?.errorCode).toBe('ALLERGEN_RESTRICTION_VIOLATION');
    expect(safetyRun.toolTraces[1]?.errorCode).toBe('DIETARY_RESTRICTION_VIOLATION');

    // Explicit confirmation places the REAL order in Neon PostgreSQL via MCP!
    const confirmClient = await connectToTwiggyMcp({ mcpServerUrl: mcpUrl, bearerToken: tokenA });
    const placeRun = await runGenieAgent({
      message: 'Yes, place the order',
      conversationId: chatBody.conversationId,
      userProfile: {
        userId: userA.id,
        email: userA.email,
        name: userA.name,
        diet: userA.profile!.diet,
        allergens: userA.profile!.allergens,
        city: userA.profile!.city,
        budgetInr: userA.profile!.budgetInr,
        deliveryAddress: userA.profile!.defaultAddress,
        deliveryLat: userA.profile!.defaultLat,
        deliveryLng: userA.profile!.defaultLng,
        maxSpiceLevel: userA.profile!.maxSpiceLevel,
      },
      bearerToken: tokenA,
      model: 'gemini-2.5-flash',
      maxIterations: 6,
      highValueThresholdInr: 2000,
      gemini: scriptedGemini([
        { functionCalls: [{ name: 'place_order', args: { confirmationId: 'placeholder' } }] },
        { text: 'Your order has been placed!' },
      ]),
      mcpClient: confirmClient,
      conversationStore: store,
    });
    expect(placeRun.toolTraces[0]?.status).toBe('success');
    expect(placeRun.pendingConfirmation).toBeNull();

    // Delete conversation cleans up cleanly.
    const delRes = await fetch(`${apiUrl}/api/agent/conversations/${chatBody.conversationId}`, {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${tokenA}` },
    });
    expect(delRes.status).toBe(200);
  });
});
