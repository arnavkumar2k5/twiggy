import { randomBytes, randomUUID } from 'node:crypto';
import { existsSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import dotenv from 'dotenv';
import request from 'supertest';
import { afterAll, describe, expect, it } from 'vitest';
import type { GeminiGenerator, McpClientAdapter } from '@twiggy/agent';
import { createPrismaClient } from '@twiggy/database';
import { createApp } from '../src/app.js';
import { syncAllActiveSimulatedOrders } from '../src/services/order-simulator.service.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);
const WORKSPACE_ROOT = resolve(__dirname, '../../..');

const rootEnvPath = resolve(WORKSPACE_ROOT, '.env');
if (existsSync(rootEnvPath)) {
  dotenv.config({ path: rootEnvPath });
}

const hasDatabaseUrl = Boolean(process.env.DATABASE_URL);

function parseSseFrames(raw: string): Array<{ event: string; data: Record<string, unknown> }> {
  return raw
    .split('\n\n')
    .map((block) => block.trim())
    .filter(Boolean)
    .map((block) => {
      let event = 'message';
      const dataLines: string[] = [];
      for (const line of block.split('\n')) {
        if (line.startsWith('event:')) event = line.slice(6).trim();
        if (line.startsWith('data:')) dataLines.push(line.slice(5).trim());
      }
      return { event, data: JSON.parse(dataLines.join('\n')) as Record<string, unknown> };
    });
}

describe.skipIf(!hasDatabaseUrl)('Phase 5 Backend Additions (Profile PATCH & Agent SSE)', () => {
  const prisma = createPrismaClient();
  const testJwtSecret = randomBytes(32).toString('hex');
  const createdUserIds: string[] = [];

  const mockMcp: McpClientAdapter = {
    async listTools() {
      return [
        {
          name: 'search_restaurants',
          description: 'Search restaurants',
          inputSchema: { type: 'object', properties: { city: { type: 'string' } } },
        },
      ];
    },
    async callTool() {
      return {
        isError: false,
        text: 'Found 20 restaurants',
        structuredContent: {
          items: [{ id: 'R009', name: 'Dragon Express 9' }],
          pagination: { total: 20 },
        },
      };
    },
    async close() {
      return undefined;
    },
  };

  let callCount = 0;
  const streamingGemini: GeminiGenerator = {
    async generate(req) {
      callCount++;
      if (callCount === 1) {
        return {
          text: '',
          functionCalls: [{ name: 'search_restaurants', args: { city: 'Delhi' } }],
          modelContent: null,
        };
      }
      req.onTextDelta?.('Here is ');
      req.onTextDelta?.('Dragon Express 9!');
      return {
        text: 'Here is Dragon Express 9!',
        functionCalls: [],
        modelContent: null,
      };
    },
  };

  const app = createApp({
    prisma,
    jwtSecret: testJwtSecret,
    simulatorStepMs: 0,
    agent: {
      geminiModel: 'gemini-3.5-flash-lite',
      mcpServerUrl: 'http://127.0.0.1:4001/mcp',
      maxIterations: 4,
      geminiFactory: () => streamingGemini,
      mcpClientFactory: async () => mockMcp,
    },
  });

  afterAll(async () => {
    if (createdUserIds.length > 0) {
      await prisma.agentConversation.deleteMany({ where: { userId: { in: createdUserIds } } });
      await prisma.orderConfirmation.deleteMany({ where: { userId: { in: createdUserIds } } });
      await prisma.order.deleteMany({ where: { userId: { in: createdUserIds } } });
      await prisma.cart.deleteMany({ where: { userId: { in: createdUserIds } } });
      await prisma.user.deleteMany({ where: { id: { in: createdUserIds } } });
    }
    await prisma.$disconnect();
  });

  it('updates authenticated user profile preferences via PATCH /api/auth/me', async () => {
    const email = `test-p5-${randomUUID()}@example.com`;
    const signup = await request(app)
      .post('/api/auth/signup')
      .send({
        email,
        password: `Pass-${randomUUID().slice(0, 8)}`,
        name: 'Original Name',
        diet: 'veg',
        allergens: [],
        city: 'Bengaluru',
      });
    expect(signup.status).toBe(201);
    const token = signup.body.token as string;
    createdUserIds.push(signup.body.user.id);

    const unauth = await request(app).patch('/api/auth/me').send({ city: 'Delhi' });
    expect(unauth.status).toBe(401);

    const patch = await request(app)
      .patch('/api/auth/me')
      .set('Authorization', `Bearer ${token}`)
      .send({
        name: 'Updated Name',
        city: 'Delhi',
        diet: 'jain',
        allergens: ['peanut', 'dairy'],
        budgetInr: 750,
        deliveryAddress: '10 Connaught Place',
        maxSpiceLevel: 2,
      });

    expect(patch.status).toBe(200);
    expect(patch.body.user.name).toBe('Updated Name');
    expect(patch.body.profile.city).toBe('Delhi');
    expect(patch.body.profile.diet).toBe('jain');
    expect(patch.body.profile.allergens).toEqual(['peanut', 'dairy']);
    expect(patch.body.profile.budgetInr).toBe(750);
    expect(patch.body.profile.deliveryAddress).toBe('10 Connaught Place');
    expect(patch.body.profile.maxSpiceLevel).toBe(2);

    const me = await request(app).get('/api/auth/me').set('Authorization', `Bearer ${token}`);
    expect(me.status).toBe(200);
    expect(me.body.profile.diet).toBe('jain');
  });

  it('streams real SSE start, tool_start, tool_end, text_delta, and done events without leaking tokens', async () => {
    const email = `test-sse-${randomUUID()}@example.com`;
    const signup = await request(app)
      .post('/api/auth/signup')
      .send({
        email,
        password: `Pass-${randomUUID().slice(0, 8)}`,
        name: 'Stream Tester',
        diet: 'veg',
        allergens: ['peanut'],
        city: 'Delhi',
      });
    const token = signup.body.token as string;
    createdUserIds.push(signup.body.user.id);

    callCount = 0;
    const sseRes = await request(app)
      .post('/api/agent/chat/stream')
      .set('Authorization', `Bearer ${token}`)
      .send({ message: 'Find veg restaurants in Delhi' });

    expect(sseRes.status).toBe(200);
    expect(sseRes.headers['content-type']).toContain('text/event-stream');
    expect(sseRes.text).not.toContain(token);

    const events = parseSseFrames(sseRes.text);
    expect(events.map((e) => e.event)).toEqual([
      'start',
      'tool_start',
      'tool_end',
      'text_delta',
      'text_delta',
      'done',
    ]);
    expect(events[1]?.data.toolName).toBe('search_restaurants');
    expect(events[2]?.data.status).toBe('success');
    expect(events[5]?.data.message).toBe('Here is Dragon Express 9!');
  });

  it('synchronises agent confirmation state on UI cart update/removal, isolates users, and returns only valid safe summaries on reload', async () => {
    const createUserAndCart = async (label: string) => {
      const signup = await request(app)
        .post('/api/auth/signup')
        .send({
          email: `test-sync-${label}-${randomUUID()}@example.com`,
          password: `Pass-${randomUUID().slice(0, 8)}`,
          name: `Sync User ${label}`,
          diet: 'nonveg',
          allergens: [],
          city: 'Delhi',
          deliveryAddress: '10 Connaught Place, Delhi',
        });
      expect(signup.status).toBe(201);
      const userId = signup.body.user.id as string;
      const token = signup.body.token as string;
      createdUserIds.push(userId);

      const dish = await prisma.dish.findFirst({
        where: { restaurant: { isOpen: true } },
        select: { id: true, price: true },
      });
      expect(dish).not.toBeNull();

      const addRes = await request(app)
        .post('/api/cart/items')
        .set('Authorization', `Bearer ${token}`)
        .send({ dishId: dish!.id, quantity: 1 });
      expect(addRes.status).toBe(201);
      const cartItemId = addRes.body.items[0].id as string;

      const previewRes = await request(app)
        .post('/api/orders/preview')
        .set('Authorization', `Bearer ${token}`)
        .send({});
      expect(previewRes.status).toBe(200);
      const confirmationToken = previewRes.body.confirmationId as string;
      const totalInr = previewRes.body.pricing.totalInr as number;
      const expiresAt = new Date(previewRes.body.expiresAt as string);
      const requiresHighValue = Boolean(previewRes.body.requiresExtraConfirmation);

      const conv = await prisma.agentConversation.create({
        data: {
          userId,
          title: `Order chat ${label}`,
          pendingConfirmationId: confirmationToken,
          pendingTotalInr: totalInr,
          pendingRequiresHighValue: requiresHighValue,
          pendingHighValueWarned: requiresHighValue,
          pendingConfirmationExpiresAt: expiresAt,
        },
      });

      return { userId, token, cartItemId, dishId: dish!.id, confirmationToken, totalInr, conv };
    };

    const userA = await createUserAndCart('A');
    const userB = await createUserAndCart('B');

    // 1. Reloading a valid pending confirmation restores only safe summary (never raw token).
    const validReload = await request(app)
      .get(`/api/agent/conversations/${userA.conv.id}`)
      .set('Authorization', `Bearer ${userA.token}`);
    expect(validReload.status).toBe(200);
    expect(validReload.body.pendingConfirmation).toMatchObject({
      required: true,
      totalInr: userA.totalInr,
    });
    expect(validReload.body.pendingConfirmation.expiresAt).toBeTruthy();
    expect(JSON.stringify(validReload.body)).not.toContain(userA.confirmationToken);
    expect(validReload.body).not.toHaveProperty('pendingConfirmationId');

    // 2. UI cart quantity update revokes confirmation AND clears User A's conversation state.
    const updateRes = await request(app)
      .patch(`/api/cart/items/${userA.cartItemId}`)
      .set('Authorization', `Bearer ${userA.token}`)
      .send({ quantity: 2 });
    expect(updateRes.status).toBe(200);

    const convAAfterUpdate = await prisma.agentConversation.findUnique({
      where: { id: userA.conv.id },
    });
    expect(convAAfterUpdate?.pendingConfirmationId).toBeNull();
    expect(convAAfterUpdate?.pendingTotalInr).toBeNull();
    expect(convAAfterUpdate?.pendingConfirmationExpiresAt).toBeNull();
    expect(convAAfterUpdate?.pendingRequiresHighValue).toBe(false);
    expect(convAAfterUpdate?.pendingHighValueWarned).toBe(false);

    // Reload after revocation must not restore a pending summary.
    const revokedReload = await request(app)
      .get(`/api/agent/conversations/${userA.conv.id}`)
      .set('Authorization', `Bearer ${userA.token}`);
    expect(revokedReload.status).toBe(200);
    expect(revokedReload.body.pendingConfirmation).toBeNull();

    // 3. User B's conversation and confirmation must remain completely untouched.
    const convBAfterUserAUpdate = await prisma.agentConversation.findUnique({
      where: { id: userB.conv.id },
    });
    expect(convBAfterUserAUpdate?.pendingConfirmationId).toBe(userB.confirmationToken);
    const userBReload = await request(app)
      .get(`/api/agent/conversations/${userB.conv.id}`)
      .set('Authorization', `Bearer ${userB.token}`);
    expect(userBReload.status).toBe(200);
    expect(userBReload.body.pendingConfirmation?.required).toBe(true);
    expect(JSON.stringify(userBReload.body)).not.toContain(userB.confirmationToken);

    // 4. Create a fresh preview for User A, then test UI cart removal revokes and clears it.
    const preview2 = await request(app)
      .post('/api/orders/preview')
      .set('Authorization', `Bearer ${userA.token}`)
      .send({});
    expect(preview2.status).toBe(200);
    const token2 = preview2.body.confirmationId as string;
    await prisma.agentConversation.update({
      where: { id: userA.conv.id },
      data: {
        pendingConfirmationId: token2,
        pendingTotalInr: preview2.body.pricing.totalInr,
        pendingRequiresHighValue: Boolean(preview2.body.requiresExtraConfirmation),
        pendingConfirmationExpiresAt: new Date(preview2.body.expiresAt),
      },
    });

    const deleteItemRes = await request(app)
      .delete(`/api/cart/items/${userA.cartItemId}`)
      .set('Authorization', `Bearer ${userA.token}`);
    expect(deleteItemRes.status).toBe(200);

    const convAAfterRemove = await prisma.agentConversation.findUnique({
      where: { id: userA.conv.id },
    });
    expect(convAAfterRemove?.pendingConfirmationId).toBeNull();
    const removedReload = await request(app)
      .get(`/api/agent/conversations/${userA.conv.id}`)
      .set('Authorization', `Bearer ${userA.token}`);
    expect(removedReload.status).toBe(200);
    expect(removedReload.body.pendingConfirmation).toBeNull();

    // 5. Expired confirmation must not be returned on reload.
    await prisma.agentConversation.update({
      where: { id: userB.conv.id },
      data: {
        pendingConfirmationExpiresAt: new Date(Date.now() - 60_000),
      },
    });
    const expiredReload = await request(app)
      .get(`/api/agent/conversations/${userB.conv.id}`)
      .set('Authorization', `Bearer ${userB.token}`);
    expect(expiredReload.status).toBe(200);
    expect(expiredReload.body.pendingConfirmation).toBeNull();
  });

  it('persists elapsed-time order simulator transitions on GET /api/orders/:id and blocks cancel after PREPARING', async () => {
    const simApp = createApp({
      prisma,
      jwtSecret: testJwtSecret,
      simulatorStepMs: 10_000,
    });

    const signup = await request(simApp)
      .post('/api/auth/signup')
      .send({
        email: `test-sim-${randomUUID()}@example.com`,
        password: `Pass-${randomUUID().slice(0, 8)}`,
        name: 'Sim Tester',
        diet: 'nonveg',
        allergens: [],
        city: 'Delhi',
        deliveryAddress: '10 Connaught Place, Delhi',
      });
    expect(signup.status).toBe(201);
    const token = signup.body.token as string;
    const userId = signup.body.user.id as string;
    createdUserIds.push(userId);

    const dish = await prisma.dish.findFirst({
      where: { restaurant: { isOpen: true } },
      select: { id: true },
    });
    expect(dish).not.toBeNull();

    await request(simApp)
      .post('/api/cart/items')
      .set('Authorization', `Bearer ${token}`)
      .send({ dishId: dish!.id, quantity: 1 });

    const preview = await request(simApp)
      .post('/api/orders/preview')
      .set('Authorization', `Bearer ${token}`)
      .send({});
    expect(preview.status).toBe(200);

    const placed = await request(simApp)
      .post('/api/orders/place')
      .set('Authorization', `Bearer ${token}`)
      .send({ confirmationId: preview.body.confirmationId, confirmHighValue: true });
    expect(placed.status).toBe(201);
    expect(placed.body.status).toBe('PLACED');
    const orderId = placed.body.id as string;

    // Simulate 25 seconds having elapsed (e.g. Render slept/restarted after placement).
    await prisma.order.update({
      where: { id: orderId },
      data: { placedAt: new Date(Date.now() - 25_000) },
    });

    const polled = await request(simApp)
      .get(`/api/orders/${orderId}`)
      .set('Authorization', `Bearer ${token}`);
    expect(polled.status).toBe(200);
    expect(polled.body.status).toBe('PREPARING');
    expect(polled.body.timestamps.acceptedAt).toBeTruthy();
    expect(polled.body.timestamps.preparingAt).toBeTruthy();

    // Cancellation must now be rejected because elapsed state reached PREPARING.
    const cancelRes = await request(simApp)
      .post(`/api/orders/${orderId}/cancel`)
      .set('Authorization', `Bearer ${token}`)
      .send({ reason: 'Too late' });
    expect(cancelRes.status).toBe(409);

    // Zero-delay app must NOT auto-advance a fresh PLACED order.
    const zeroDelayCheck = await request(app)
      .get(`/api/orders/${orderId}`)
      .set('Authorization', `Bearer ${token}`);
    expect(zeroDelayCheck.status).toBe(200);
    expect(zeroDelayCheck.body.status).toBe('PREPARING');

    // Simulate elapsed time past full delivery (60s).
    await prisma.order.update({
      where: { id: orderId },
      data: { placedAt: new Date(Date.now() - 60_000) },
    });
    const delivered = await request(simApp)
      .get(`/api/orders/${orderId}`)
      .set('Authorization', `Bearer ${token}`);
    expect(delivered.status).toBe(200);
    expect(delivered.body.status).toBe('DELIVERED');
    expect(delivered.body.timestamps.outForDeliveryAt).toBeTruthy();
    expect(delivered.body.timestamps.deliveredAt).toBeTruthy();
    expect(delivered.body.simulation).toMatchObject({
      enabled: true,
      stepIntervalMs: 10_000,
      nextStatus: null,
      estimatedDeliveryAt: null,
    });

    // Repeated refresh after delivery never alters deliveredAt.
    const deliveredAtBefore = delivered.body.timestamps.deliveredAt;
    const deliveredAgain = await request(simApp)
      .get(`/api/orders/${orderId}`)
      .set('Authorization', `Bearer ${token}`);
    expect(deliveredAgain.body.status).toBe('DELIVERED');
    expect(deliveredAgain.body.timestamps.deliveredAt).toBe(deliveredAtBefore);

    // User isolation: another user cannot read, cancel, or advance User 1's order.
    const otherSignup = await request(simApp)
      .post('/api/auth/signup')
      .send({
        email: `test-sim-other-${randomUUID()}@example.com`,
        password: `Pass-${randomUUID().slice(0, 8)}`,
        name: 'Other User',
        diet: 'nonveg',
        allergens: [],
        city: 'Delhi',
        deliveryAddress: '20 CP, Delhi',
      });
    const otherToken = otherSignup.body.token as string;
    createdUserIds.push(otherSignup.body.user.id as string);

    const otherGet = await request(simApp)
      .get(`/api/orders/${orderId}`)
      .set('Authorization', `Bearer ${otherToken}`);
    expect(otherGet.status).toBe(404);
    const otherCancel = await request(simApp)
      .post(`/api/orders/${orderId}/cancel`)
      .set('Authorization', `Bearer ${otherToken}`)
      .send({});
    expect(otherCancel.status).toBe(404);
    const otherAdvance = await request(simApp)
      .post(`/api/orders/${orderId}/advance`)
      .set('Authorization', `Bearer ${otherToken}`)
      .send({});
    expect(otherAdvance.status).toBe(404);

    // Second order: verify simulation metadata on PLACED, cancellation stops progression,
    // and startup catch-up (`syncAllActiveSimulatedOrders`) never revives cancelled orders.
    await request(simApp)
      .post('/api/cart/items')
      .set('Authorization', `Bearer ${token}`)
      .send({ dishId: dish!.id, quantity: 1 });
    const preview2 = await request(simApp)
      .post('/api/orders/preview')
      .set('Authorization', `Bearer ${token}`)
      .send({});
    const placed2 = await request(simApp)
      .post('/api/orders/place')
      .set('Authorization', `Bearer ${token}`)
      .send({ confirmationId: preview2.body.confirmationId, confirmHighValue: true });
    expect(placed2.status).toBe(201);
    expect(placed2.body.simulation).toMatchObject({
      enabled: true,
      stepIntervalMs: 10_000,
      nextStatus: 'ACCEPTED',
    });
    expect(placed2.body.simulation.estimatedDeliveryAt).toBeTruthy();

    const cancelled2 = await request(simApp)
      .post(`/api/orders/${placed2.body.id}/cancel`)
      .set('Authorization', `Bearer ${token}`)
      .send({ reason: 'Changed mind' });
    expect(cancelled2.status).toBe(200);
    expect(cancelled2.body.status).toBe('CANCELLED');

    await prisma.order.update({
      where: { id: placed2.body.id },
      data: { placedAt: new Date(Date.now() - 120_000) },
    });
    await syncAllActiveSimulatedOrders(prisma, 10_000);
    const afterCatchUp = await request(simApp)
      .get(`/api/orders/${placed2.body.id}`)
      .set('Authorization', `Bearer ${token}`);
    expect(afterCatchUp.status).toBe(200);
    expect(afterCatchUp.body.status).toBe('CANCELLED');
    expect(afterCatchUp.body.timestamps.acceptedAt).toBeNull();
  });
});
