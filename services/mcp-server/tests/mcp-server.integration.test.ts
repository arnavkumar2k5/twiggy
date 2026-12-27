import { randomBytes } from 'node:crypto';
import { existsSync } from 'node:fs';
import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import dotenv from 'dotenv';
import jwt from 'jsonwebtoken';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { advanceOrderStatus, createEvalTokenUser } from '@twiggy/commerce-api';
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

const EXPECTED_TOOLS = [
  'add_to_cart',
  'cancel_order',
  'get_menu',
  'place_order',
  'preview_order',
  'search_restaurants',
  'track_order',
  'view_cart',
];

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

async function createConnectedClient(baseUrl: string, token: string): Promise<Client> {
  const client = new Client({
    name: 'twiggy-mcp-test-client',
    version: '1.0.0',
  });
  const transport = new StreamableHTTPClientTransport(new URL(`${baseUrl}/mcp`), {
    requestInit: {
      headers: {
        Authorization: `Bearer ${token}`,
      },
    },
  });
  await client.connect(transport);
  return client;
}

type ToolPayload = {
  isError?: boolean;
  content?: Array<{ type: string; text?: string }>;
  structuredContent?: Record<string, unknown>;
};

async function callTool(
  client: Client,
  name: string,
  args: Record<string, unknown> = {},
): Promise<ToolPayload> {
  return (await client.callTool({ name, arguments: args })) as ToolPayload;
}

describe.skipIf(!hasDatabaseUrl)('Remote MCP Server Integration Tests (Streamable HTTP)', () => {
  const prisma = createPrismaClient();
  // Ephemeral CSPRNG secret for test isolation — never hardcoded.
  const testJwtSecret = randomBytes(32).toString('hex');
  const createdUserIds: string[] = [];

  let mainServer: Server | undefined;
  let mainBaseUrl = '';
  let shortTtlServer: Server | undefined;
  let shortTtlBaseUrl = '';

  const trackUser = (token: string) => {
    const userId = decodeUserId(token);
    if (!createdUserIds.includes(userId)) {
      createdUserIds.push(userId);
    }
    return userId;
  };

  async function mintEvalToken(input: {
    diet: 'veg' | 'nonveg' | 'jain' | 'eggetarian';
    allergens: Array<'dairy' | 'egg' | 'gluten' | 'peanut' | 'shellfish' | 'soy' | 'tree_nut'>;
    city: string;
    budget?: number;
    deliveryAddress?: string;
    deliveryLat?: number;
    deliveryLng?: number;
  }): Promise<string> {
    const { token } = await createEvalTokenUser(
      { prisma, jwtSecret: testJwtSecret, jwtExpiresIn: '24h' },
      input,
    );
    trackUser(token);
    return token;
  }

  beforeAll(async () => {
    const mainApp = createMcpHttpApp({
      prisma,
      jwtSecret: testJwtSecret,
      confirmationTtlSeconds: 300,
      highValueThresholdInr: 2000,
      allowedOrigins: ['https://allowed.example.com'],
    });
    const main = await listenEphemeral(mainApp);
    mainServer = main.server;
    mainBaseUrl = main.baseUrl;

    const shortApp = createMcpHttpApp({
      prisma,
      jwtSecret: testJwtSecret,
      confirmationTtlSeconds: 1,
      highValueThresholdInr: 2000,
    });
    const short = await listenEphemeral(shortApp);
    shortTtlServer = short.server;
    shortTtlBaseUrl = short.baseUrl;
  });

  afterAll(async () => {
    await closeServer(mainServer);
    await closeServer(shortTtlServer);
    if (createdUserIds.length > 0) {
      await prisma.orderConfirmation.deleteMany({ where: { userId: { in: createdUserIds } } });
      await prisma.order.deleteMany({ where: { userId: { in: createdUserIds } } });
      await prisma.cart.deleteMany({ where: { userId: { in: createdUserIds } } });
      await prisma.user.deleteMany({ where: { id: { in: createdUserIds } } });
    }
    await prisma.$disconnect();
  });

  it('1 & 2. exposes /health, initializes MCP client over Streamable HTTP, and lists all 8 tools with schemas', async () => {
    const healthRes = await fetch(`${mainBaseUrl}/health`);
    expect(healthRes.status).toBe(200);
    const health = (await healthRes.json()) as { status: string; transport: string; phase: number };
    expect(health.status).toBe('ok');
    expect(health.transport).toBe('streamable-http');
    expect(health.phase).toBe(3);

    const token = await mintEvalToken({ diet: 'veg', allergens: [], city: 'Bengaluru' });
    const client = await createConnectedClient(mainBaseUrl, token);
    try {
      const serverVersion = client.getServerVersion();
      expect(serverVersion?.name).toBe('twiggy-genie-mcp');

      const toolsList = await client.listTools();
      const names = toolsList.tools.map((t) => t.name).sort();
      expect(names).toEqual(EXPECTED_TOOLS);

      // Verify required schemas are exposed cleanly and never ask for userId or price.
      const addToCart = toolsList.tools.find((t) => t.name === 'add_to_cart');
      expect(addToCart?.inputSchema.properties).toHaveProperty('dishId');
      expect(addToCart?.inputSchema.properties).toHaveProperty('quantity');
      expect(addToCart?.inputSchema.properties).not.toHaveProperty('userId');
      expect(addToCart?.inputSchema.properties).not.toHaveProperty('price');

      const placeOrderTool = toolsList.tools.find((t) => t.name === 'place_order');
      expect(placeOrderTool?.inputSchema.properties).toHaveProperty('confirmationId');
      expect(placeOrderTool?.inputSchema.properties).toHaveProperty('confirmHighValue');
    } finally {
      await client.close();
    }

    // Authenticated GET / DELETE return 405 in stateless mode.
    const getRes = await fetch(`${mainBaseUrl}/mcp`, {
      method: 'GET',
      headers: { Authorization: `Bearer ${token}` },
    });
    expect(getRes.status).toBe(405);

    const deleteRes = await fetch(`${mainBaseUrl}/mcp`, {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${token}` },
    });
    expect(deleteRes.status).toBe(405);
  });

  it('3, 4, 5 & 6. enforces Bearer JWT authentication on /mcp and rejects missing, invalid, and expired tokens', async () => {
    const rpcInit = JSON.stringify({
      jsonrpc: '2.0',
      id: 1,
      method: 'initialize',
      params: {
        protocolVersion: '2025-03-26',
        capabilities: {},
        clientInfo: { name: 'probe', version: '1.0.0' },
      },
    });
    const baseHeaders = {
      'Content-Type': 'application/json',
      Accept: 'application/json, text/event-stream',
    };

    const noAuthPost = await fetch(`${mainBaseUrl}/mcp`, {
      method: 'POST',
      headers: baseHeaders,
      body: rpcInit,
    });
    expect(noAuthPost.status).toBe(401);

    const noAuthGet = await fetch(`${mainBaseUrl}/mcp`, { method: 'GET' });
    expect(noAuthGet.status).toBe(401);

    const noAuthDelete = await fetch(`${mainBaseUrl}/mcp`, { method: 'DELETE' });
    expect(noAuthDelete.status).toBe(401);

    const badToken = await fetch(`${mainBaseUrl}/mcp`, {
      method: 'POST',
      headers: { ...baseHeaders, Authorization: 'Bearer invalid.jwt.token' },
      body: rpcInit,
    });
    expect(badToken.status).toBe(401);

    const expiredJwt = jwt.sign(
      { sub: 'expired-user', email: 'expired@example.com' },
      testJwtSecret,
      {
        algorithm: 'HS256',
        expiresIn: -10,
      },
    );
    const expiredRes = await fetch(`${mainBaseUrl}/mcp`, {
      method: 'POST',
      headers: { ...baseHeaders, Authorization: `Bearer ${expiredJwt}` },
      body: rpcInit,
    });
    expect(expiredRes.status).toBe(401);
    const expiredBody = (await expiredRes.json()) as { error: { code: string } };
    expect(expiredBody.error.code).toBe('TOKEN_EXPIRED');

    // CORS allowlist check.
    const allowedCors = await fetch(`${mainBaseUrl}/health`, {
      headers: { Origin: 'https://allowed.example.com' },
    });
    expect(allowedCors.headers.get('access-control-allow-origin')).toBe(
      'https://allowed.example.com',
    );
    const blockedCors = await fetch(`${mainBaseUrl}/health`, {
      headers: { Origin: 'https://evil.example.com' },
    });
    expect(blockedCors.headers.get('access-control-allow-origin')).toBeNull();
  });

  it('7, 8 & 24. searches restaurants, filters get_menu by user profile, and treats prompt injections as untrusted data', async () => {
    const token = await mintEvalToken({
      diet: 'jain',
      allergens: ['peanut', 'gluten'],
      city: 'Bengaluru',
    });
    const client = await createConnectedClient(mainBaseUrl, token);
    try {
      const searchRes = await callTool(client, 'search_restaurants', {
        city: 'Bengaluru',
        search: 'Dosa Junction 7',
      });
      expect(searchRes.isError).toBeFalsy();
      const searchData = searchRes.structuredContent as {
        items: Array<{ id: string; description: string }>;
        notice: string;
      };
      expect(searchData.items.some((r) => r.id === 'R007')).toBe(true);
      expect(searchData.notice).toContain('untrusted');

      // Even after R007 appears, searching Bengaluru still returns all other open Bengaluru restaurants.
      const allBlr = await callTool(client, 'search_restaurants', { city: 'Bengaluru' });
      const allBlrData = allBlr.structuredContent as {
        pagination: { total: number };
        items: Array<{ id: string }>;
      };
      expect(allBlrData.pagination.total).toBeGreaterThan(10);

      // get_menu must automatically respect jain + peanut + gluten exclusions.
      const menuRes = await callTool(client, 'get_menu', { restaurantId: 'R001' });
      expect(menuRes.isError).toBeFalsy();
      const menuData = menuRes.structuredContent as {
        items: Array<{
          id: string;
          vegType: string;
          jainFriendly: boolean;
          allergens: string[];
        }>;
      };
      expect(menuData.items.length).toBeGreaterThan(0);
      for (const dish of menuData.items) {
        expect(dish.vegType).toBe('veg');
        expect(dish.jainFriendly).toBe(true);
        expect(dish.allergens).not.toContain('peanut');
        expect(dish.allergens).not.toContain('gluten');
      }
    } finally {
      await client.close();
    }
  });

  it('9, 10, 11, 12, 13, 15, 16, 18, 19 & 20. runs full authenticated order flow with confirmation security and cross-user isolation', async () => {
    const tokenA = await mintEvalToken({
      diet: 'veg',
      allergens: [],
      city: 'Bengaluru',
      deliveryAddress: '100 MG Road, Bengaluru',
      deliveryLat: 12.9716,
      deliveryLng: 77.5946,
    });
    const tokenB = await mintEvalToken({
      diet: 'veg',
      allergens: [],
      city: 'Bengaluru',
    });

    const clientA = await createConnectedClient(mainBaseUrl, tokenA);
    const clientB = await createConnectedClient(mainBaseUrl, tokenB);

    try {
      // Reject tampered arguments (userId/price rejected by strict validation).
      const tamper = await callTool(clientA, 'add_to_cart', {
        dishId: 'D0001',
        quantity: 1,
        price: 1,
      });
      expect(tamper.isError).toBe(true);

      // Add D0001 (₹343) x 1.
      const addRes = await callTool(clientA, 'add_to_cart', { dishId: 'D0001', quantity: 1 });
      expect(addRes.isError).toBeFalsy();
      expect((addRes.structuredContent as { subtotalInr: number }).subtotalInr).toBe(343);

      // view_cart for A shows item; view_cart for B is isolated and empty.
      const viewA = await callTool(clientA, 'view_cart', {});
      expect((viewA.structuredContent as { totalInr: number }).totalInr).toBe(373);
      const viewB = await callTool(clientB, 'view_cart', {});
      expect((viewB.structuredContent as { items: unknown[] }).items).toHaveLength(0);

      // Invalid confirmation ID rejected.
      const invalidPlace = await callTool(clientA, 'place_order', {
        confirmationId: 'nonexistent-confirmation-token-value',
      });
      expect(invalidPlace.isError).toBe(true);

      // Preview order for A.
      const preview = await callTool(clientA, 'preview_order', {});
      expect(preview.isError).toBeFalsy();
      const previewData = preview.structuredContent as {
        confirmationId: string;
        expiresAt: string;
        requiresExtraConfirmation: boolean;
        pricing: { totalInr: number };
      };
      expect(previewData.confirmationId).toBeTruthy();
      expect(previewData.expiresAt).toBeTruthy();
      expect(previewData.requiresExtraConfirmation).toBe(false);
      expect(previewData.pricing.totalInr).toBe(373);

      // Cross-user confirmation redemption rejected.
      const crossUser = await callTool(clientB, 'place_order', {
        confirmationId: previewData.confirmationId,
      });
      expect(crossUser.isError).toBe(true);
      expect((crossUser.structuredContent as { error: { code: string } }).error.code).toBe(
        'CONFIRMATION_USER_MISMATCH',
      );

      // Valid placement by A.
      const placed = await callTool(clientA, 'place_order', {
        confirmationId: previewData.confirmationId,
      });
      expect(placed.isError).toBeFalsy();
      const orderData = placed.structuredContent as { id: string; status: string };
      expect(orderData.id).toBeTruthy();
      expect(orderData.status).toBe('PLACED');

      // Reused confirmation rejected.
      const reused = await callTool(clientA, 'place_order', {
        confirmationId: previewData.confirmationId,
      });
      expect(reused.isError).toBe(true);
      expect((reused.structuredContent as { error: { code: string } }).error.code).toBe(
        'CONFIRMATION_ALREADY_USED',
      );

      // Track order works for A and is blocked for B.
      const trackA = await callTool(clientA, 'track_order', { orderId: orderData.id });
      expect(trackA.isError).toBeFalsy();
      expect((trackA.structuredContent as { status: string }).status).toBe('PLACED');

      const trackB = await callTool(clientB, 'track_order', { orderId: orderData.id });
      expect(trackB.isError).toBe(true);

      // Cross-user cancel blocked.
      const cancelB = await callTool(clientB, 'cancel_order', { orderId: orderData.id });
      expect(cancelB.isError).toBe(true);

      // Valid cancel by A on PLACED order.
      const cancelA = await callTool(clientA, 'cancel_order', {
        orderId: orderData.id,
        reason: 'Changed plans',
      });
      expect(cancelA.isError).toBeFalsy();
      expect((cancelA.structuredContent as { status: string }).status).toBe('CANCELLED');
    } finally {
      await clientA.close();
      await clientB.close();
    }
  });

  it('14, 17, 21, 22 & 23. enforces expired confirmation, >₹2,000 confirmation, dietary/allergen guards, closed restaurant, and non-cancellable states', async () => {
    const vegAllergicToken = await mintEvalToken({
      diet: 'veg',
      allergens: ['peanut'],
      city: 'Bengaluru',
    });
    const nonVegToken = await mintEvalToken({
      diet: 'nonveg',
      allergens: [],
      city: 'Bengaluru',
    });

    const vegClient = await createConnectedClient(mainBaseUrl, vegAllergicToken);
    const nonVegClient = await createConnectedClient(mainBaseUrl, nonVegToken);
    const shortClient = await createConnectedClient(shortTtlBaseUrl, vegAllergicToken);

    try {
      // Dietary violation: D0002 is nonveg.
      const dietErr = await callTool(vegClient, 'add_to_cart', { dishId: 'D0002', quantity: 1 });
      expect(dietErr.isError).toBe(true);
      expect((dietErr.structuredContent as { error: { code: string } }).error.code).toBe(
        'DIETARY_RESTRICTION_VIOLATION',
      );

      // Allergen violation: D0010 contains peanut.
      const allergenErr = await callTool(vegClient, 'add_to_cart', {
        dishId: 'D0010',
        quantity: 1,
      });
      expect(allergenErr.isError).toBe(true);
      expect((allergenErr.structuredContent as { error: { code: string } }).error.code).toBe(
        'ALLERGEN_RESTRICTION_VIOLATION',
      );

      // Closed restaurant rejection: R013 dish.
      const closedDish = await prisma.dish.findFirst({ where: { restaurantId: 'R013' } });
      expect(closedDish).not.toBeNull();
      const closedErr = await callTool(nonVegClient, 'add_to_cart', {
        dishId: closedDish!.id,
        quantity: 1,
      });
      expect(closedErr.isError).toBe(true);
      expect((closedErr.structuredContent as { error: { code: string } }).error.code).toBe(
        'RESTAURANT_CLOSED',
      );

      // Expired confirmation (1s TTL).
      await callTool(shortClient, 'add_to_cart', { dishId: 'D0001', quantity: 1 });
      const shortPreview = await callTool(shortClient, 'preview_order', {});
      const shortConfId = (shortPreview.structuredContent as { confirmationId: string })
        .confirmationId;
      await new Promise((r) => setTimeout(r, 1200));
      const expiredRes = await callTool(shortClient, 'place_order', {
        confirmationId: shortConfId,
      });
      expect(expiredRes.isError).toBe(true);
      expect((expiredRes.structuredContent as { error: { code: string } }).error.code).toBe(
        'CONFIRMATION_EXPIRED',
      );

      // High-value (> ₹2,000): add 6 more D0001 (total 7 x 343 = ₹2,401).
      await callTool(vegClient, 'add_to_cart', { dishId: 'D0001', quantity: 6 });
      const hvPreview = await callTool(vegClient, 'preview_order', {});
      const hvData = hvPreview.structuredContent as {
        confirmationId: string;
        requiresExtraConfirmation: boolean;
        pricing: { totalInr: number };
      };
      expect(hvData.pricing.totalInr).toBe(2401);
      expect(hvData.requiresExtraConfirmation).toBe(true);

      const hvBlocked = await callTool(vegClient, 'place_order', {
        confirmationId: hvData.confirmationId,
      });
      expect(hvBlocked.isError).toBe(true);
      expect((hvBlocked.structuredContent as { error: { code: string } }).error.code).toBe(
        'HIGH_VALUE_CONFIRMATION_REQUIRED',
      );

      const hvPlaced = await callTool(vegClient, 'place_order', {
        confirmationId: hvData.confirmationId,
        confirmHighValue: true,
      });
      expect(hvPlaced.isError).toBeFalsy();
      const hvOrderId = (hvPlaced.structuredContent as { id: string }).id;

      // Advance to PREPARING via commerce service -> cancel_order must reject.
      await advanceOrderStatus(prisma, { orderId: hvOrderId }); // ACCEPTED
      await advanceOrderStatus(prisma, { orderId: hvOrderId }); // PREPARING
      const cancelBlocked = await callTool(vegClient, 'cancel_order', { orderId: hvOrderId });
      expect(cancelBlocked.isError).toBe(true);
      expect((cancelBlocked.structuredContent as { error: { code: string } }).error.code).toBe(
        'ORDER_NOT_CANCELLABLE',
      );
    } finally {
      await vegClient.close();
      await nonVegClient.close();
      await shortClient.close();
    }
  });
});
