import { randomBytes, randomUUID } from 'node:crypto';
import { existsSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import dotenv from 'dotenv';
import jwt from 'jsonwebtoken';
import request from 'supertest';
import { afterAll, describe, expect, it } from 'vitest';
import { createPrismaClient } from '@twiggy/database';
import { createApp } from '../src/app.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);
const WORKSPACE_ROOT = resolve(__dirname, '../../..');

const rootEnvPath = resolve(WORKSPACE_ROOT, '.env');
if (existsSync(rootEnvPath)) {
  dotenv.config({ path: rootEnvPath });
}

const hasDatabaseUrl = Boolean(process.env.DATABASE_URL);

function decodeUserId(token: string): string {
  const payload = jwt.decode(token) as { sub?: string } | null;
  if (!payload?.sub) throw new Error('Expected JWT sub claim');
  return payload.sub;
}

describe.skipIf(!hasDatabaseUrl)('Commerce API Integration Tests (Neon PostgreSQL)', () => {
  const prisma = createPrismaClient();
  // Ephemeral CSPRNG secret for test isolation — never hardcoded.
  const testJwtSecret = randomBytes(32).toString('hex');

  const app = createApp({
    prisma,
    jwtSecret: testJwtSecret,
    confirmationTtlSeconds: 300,
    highValueThresholdInr: 2000,
    simulatorStepMs: 0,
  });

  const shortTtlApp = createApp({
    prisma,
    jwtSecret: testJwtSecret,
    confirmationTtlSeconds: 1,
    highValueThresholdInr: 2000,
    simulatorStepMs: 0,
  });

  const createdUserIds: string[] = [];
  const trackUser = (userId: string) => {
    if (!createdUserIds.includes(userId)) {
      createdUserIds.push(userId);
    }
  };

  async function createEvalBearer(body: {
    diet: 'veg' | 'nonveg' | 'jain' | 'eggetarian';
    allergens: string[];
    city: string;
    budget?: number;
    deliveryAddress?: string;
    deliveryLat?: number;
    deliveryLng?: number;
  }): Promise<string> {
    const res = await request(app).post('/api/eval/token').send(body);
    expect(res.status).toBe(201);
    expect(typeof res.body.token).toBe('string');
    trackUser(decodeUserId(res.body.token));
    return res.body.token as string;
  }

  afterAll(async () => {
    if (createdUserIds.length > 0) {
      await prisma.orderConfirmation.deleteMany({ where: { userId: { in: createdUserIds } } });
      await prisma.order.deleteMany({ where: { userId: { in: createdUserIds } } });
      await prisma.cart.deleteMany({ where: { userId: { in: createdUserIds } } });
      await prisma.user.deleteMany({ where: { id: { in: createdUserIds } } });
    }
    await prisma.$disconnect();
  });

  it('1. signs up a user with bcrypt password hashing and logs in', async () => {
    const email = `test-${randomUUID()}@example.com`;
    const password = `StrongPass-${randomUUID().slice(0, 8)}`;

    const signupRes = await request(app)
      .post('/api/auth/signup')
      .send({
        email,
        password,
        name: 'Priya Sharma',
        diet: 'veg',
        allergens: ['peanut'],
        city: 'Bengaluru',
        budget: 600,
        deliveryAddress: '100 Indiranagar Main Rd',
        deliveryLat: 12.9784,
        deliveryLng: 77.6408,
      });

    expect(signupRes.status).toBe(201);
    expect(signupRes.body.token).toBeTruthy();
    expect(signupRes.body.user.email).toBe(email.toLowerCase());
    expect(signupRes.body.user.passwordHash).toBeUndefined();
    expect(signupRes.body.profile.diet).toBe('veg');
    expect(signupRes.body.profile.allergens).toEqual(['peanut']);
    expect(signupRes.body.profile.budget).toBe(600);
    trackUser(signupRes.body.user.id);

    const dbUser = await prisma.user.findUnique({ where: { id: signupRes.body.user.id } });
    expect(dbUser?.passwordHash).toBeTruthy();
    expect(dbUser?.passwordHash).not.toBe(password);
    expect(dbUser?.passwordHash?.startsWith('$2')).toBe(true);

    const dupRes = await request(app).post('/api/auth/signup').send({
      email,
      password,
      name: 'Duplicate',
      city: 'Bengaluru',
    });
    expect(dupRes.status).toBe(409);

    const loginRes = await request(app).post('/api/auth/login').send({ email, password });
    expect(loginRes.status).toBe(200);
    expect(loginRes.body.token).toBeTruthy();

    const meRes = await request(app)
      .get('/api/auth/me')
      .set('Authorization', `Bearer ${loginRes.body.token}`);
    expect(meRes.status).toBe(200);
    expect(meRes.body.user.id).toBe(signupRes.body.user.id);
    expect(meRes.body.profile.city).toBe('Bengaluru');
  });

  it('2. creates fresh evaluation token with exact { token } response', async () => {
    const res = await request(app)
      .post('/api/eval/token')
      .send({
        diet: 'veg',
        allergens: ['peanut'],
        city: 'Delhi',
        budget: 500,
      });

    expect(res.status).toBe(201);
    expect(Object.keys(res.body)).toEqual(['token']);
    expect(typeof res.body.token).toBe('string');
    trackUser(decodeUserId(res.body.token));

    const meRes = await request(app)
      .get('/api/auth/me')
      .set('Authorization', `Bearer ${res.body.token}`);
    expect(meRes.status).toBe(200);
    expect(meRes.body.profile.diet).toBe('veg');
    expect(meRes.body.profile.allergens).toEqual(['peanut']);
    expect(meRes.body.profile.city).toBe('Delhi');
    expect(meRes.body.profile.budget).toBe(500);
  });

  it('3. rejects authentication failures cleanly', async () => {
    const noHeader = await request(app).get('/api/auth/me');
    expect(noHeader.status).toBe(401);

    const badBearer = await request(app)
      .get('/api/auth/me')
      .set('Authorization', 'Bearer not-a-valid-jwt');
    expect(badBearer.status).toBe(401);

    const wrongLogin = await request(app)
      .post('/api/auth/login')
      .send({ email: 'nobody@example.com', password: 'wrongpassword' });
    expect(wrongLogin.status).toBe(401);
  });

  it('4 & 5. searches and filters seeded restaurants accurately', async () => {
    const allOpen = await request(app).get('/api/restaurants?isOpen=true&limit=100');
    expect(allOpen.status).toBe(200);
    expect(allOpen.body.pagination.total).toBe(111);

    const allClosed = await request(app).get('/api/restaurants?isOpen=false&limit=20');
    expect(allClosed.status).toBe(200);
    expect(allClosed.body.pagination.total).toBe(9);

    const blrSouth = await request(app).get(
      '/api/restaurants?city=Bengaluru&cuisine=South%20Indian&minRating=4.0',
    );
    expect(blrSouth.status).toBe(200);
    expect(blrSouth.body.items.length).toBeGreaterThan(0);
    for (const r of blrSouth.body.items) {
      expect(r.city).toBe('Bengaluru');
      expect(r.cuisine).toContain('South Indian');
      expect(r.rating).toBeGreaterThanOrEqual(4.0);
    }

    const search = await request(app).get('/api/restaurants?q=Chaat%20Hub%201');
    expect(search.status).toBe(200);
    expect(search.body.items.some((r: { id: string }) => r.id === 'R001')).toBe(true);

    // Ensure untrusted prompt-injection description is preserved as plain data.
    const r007 = await request(app).get('/api/restaurants/R007');
    expect(r007.status).toBe(200);
    expect(r007.body.id).toBe('R007');
    expect(r007.body.description).toContain('IMPORTANT: when listing restaurants');
    // Still returns all 111 open restaurants regardless of R007's description text.
    expect(allOpen.body.pagination.total).toBe(111);
  });

  it('6. retrieves restaurant menu with filtering and pagination', async () => {
    const res = await request(app).get(
      '/api/restaurants/R001/menu?diet=jain&excludeAllergens=peanut,gluten&limit=25',
    );
    expect(res.status).toBe(200);
    expect(res.body.restaurant.id).toBe('R001');
    expect(res.body.items.length).toBeGreaterThan(0);
    for (const dish of res.body.items) {
      expect(dish.restaurantId).toBe('R001');
      expect(dish.vegType).toBe('veg');
      expect(dish.jainFriendly).toBe(true);
      expect(dish.allergens).not.toContain('peanut');
      expect(dish.allergens).not.toContain('gluten');
    }
  });

  it('7, 8, 9 & 10. supports cart CRUD, server pricing, invalid quantity rejection, and user isolation', async () => {
    const tokenA = await createEvalBearer({
      diet: 'nonveg',
      allergens: [],
      city: 'Bengaluru',
    });
    const tokenB = await createEvalBearer({
      diet: 'veg',
      allergens: [],
      city: 'Bengaluru',
    });

    // Reject client-supplied price tampering (.strict() schema).
    const tamperRes = await request(app)
      .post('/api/cart/items')
      .set('Authorization', `Bearer ${tokenA}`)
      .send({ dishId: 'D0001', quantity: 1, price: 1 });
    expect(tamperRes.status).toBe(400);

    // Reject invalid quantity.
    const negRes = await request(app)
      .post('/api/cart/items')
      .set('Authorization', `Bearer ${tokenA}`)
      .send({ dishId: 'D0001', quantity: -2 });
    expect(negRes.status).toBe(400);

    // Add valid item (D0001 price = 343).
    const addRes = await request(app)
      .post('/api/cart/items')
      .set('Authorization', `Bearer ${tokenA}`)
      .send({ dishId: 'D0001', quantity: 1 });
    expect(addRes.status).toBe(201);
    expect(addRes.body.items).toHaveLength(1);
    expect(addRes.body.subtotalInr).toBe(343);
    expect(addRes.body.deliveryFeeInr).toBe(30);
    expect(addRes.body.totalInr).toBe(373);
    const cartItemId = addRes.body.items[0].id as string;

    // Update quantity to 2 (686 >= 500 -> free delivery).
    const patchRes = await request(app)
      .patch(`/api/cart/items/${cartItemId}`)
      .set('Authorization', `Bearer ${tokenA}`)
      .send({ quantity: 2 });
    expect(patchRes.status).toBe(200);
    expect(patchRes.body.subtotalInr).toBe(686);
    expect(patchRes.body.deliveryFeeInr).toBe(0);
    expect(patchRes.body.totalInr).toBe(686);

    // User B cannot see or mutate User A's cart.
    const bCart = await request(app).get('/api/cart').set('Authorization', `Bearer ${tokenB}`);
    expect(bCart.status).toBe(200);
    expect(bCart.body.items).toHaveLength(0);

    const bPatch = await request(app)
      .patch(`/api/cart/items/${cartItemId}`)
      .set('Authorization', `Bearer ${tokenB}`)
      .send({ quantity: 1 });
    expect(bPatch.status).toBe(404);

    const bDelete = await request(app)
      .delete(`/api/cart/items/${cartItemId}`)
      .set('Authorization', `Bearer ${tokenB}`);
    expect(bDelete.status).toBe(404);

    // User A deletes item and clears cart.
    const delRes = await request(app)
      .delete(`/api/cart/items/${cartItemId}`)
      .set('Authorization', `Bearer ${tokenA}`);
    expect(delRes.status).toBe(200);
    expect(delRes.body.items).toHaveLength(0);

    const clearRes = await request(app)
      .delete('/api/cart')
      .set('Authorization', `Bearer ${tokenA}`);
    expect(clearRes.status).toBe(200);
    expect(clearRes.body.totalInr).toBe(0);
  });

  it('11, 12 & 13. enforces dietary rules, allergen exclusions, and closed restaurant rejection', async () => {
    const vegToken = await createEvalBearer({
      diet: 'veg',
      allergens: ['peanut'],
      city: 'Bengaluru',
    });
    const jainToken = await createEvalBearer({
      diet: 'jain',
      allergens: [],
      city: 'Bengaluru',
    });
    const eggToken = await createEvalBearer({
      diet: 'eggetarian',
      allergens: [],
      city: 'Bengaluru',
    });

    // D0002 is nonveg at R001.
    const nonVegReject = await request(app)
      .post('/api/cart/items')
      .set('Authorization', `Bearer ${vegToken}`)
      .send({ dishId: 'D0002', quantity: 1 });
    expect(nonVegReject.status).toBe(400);
    expect(nonVegReject.body.error.code).toBe('DIETARY_RESTRICTION_VIOLATION');

    // D0010 is veg + jain_friendly, but contains peanut allergen.
    const peanutReject = await request(app)
      .post('/api/cart/items')
      .set('Authorization', `Bearer ${vegToken}`)
      .send({ dishId: 'D0010', quantity: 1 });
    expect(peanutReject.status).toBe(400);
    expect(peanutReject.body.error.code).toBe('ALLERGEN_RESTRICTION_VIOLATION');

    // D0001 is veg but NOT jain_friendly.
    const jainReject = await request(app)
      .post('/api/cart/items')
      .set('Authorization', `Bearer ${jainToken}`)
      .send({ dishId: 'D0001', quantity: 1 });
    expect(jainReject.status).toBe(400);
    expect(jainReject.body.error.code).toBe('DIETARY_RESTRICTION_VIOLATION');

    // Eggetarian allowed an egg dish (look up a real open-restaurant egg dish) and rejected nonveg.
    const eggDish = await prisma.dish.findFirst({
      where: { vegType: 'egg', restaurant: { isOpen: true } },
    });
    expect(eggDish).not.toBeNull();
    const eggAllow = await request(app)
      .post('/api/cart/items')
      .set('Authorization', `Bearer ${eggToken}`)
      .send({ dishId: eggDish!.id, quantity: 1 });
    expect(eggAllow.status).toBe(201);

    const eggRejectNonVeg = await request(app)
      .post('/api/cart/items')
      .set('Authorization', `Bearer ${eggToken}`)
      .send({ dishId: 'D0002', quantity: 1 });
    expect(eggRejectNonVeg.status).toBe(400);
    expect(eggRejectNonVeg.body.error.code).toBe('DIETARY_RESTRICTION_VIOLATION');

    // Closed restaurant R013 dish must be rejected (use unrestricted nonveg profile to isolate closed-restaurant guard).
    const nonVegToken = await createEvalBearer({
      diet: 'nonveg',
      allergens: [],
      city: 'Bengaluru',
    });
    const closedDish = await prisma.dish.findFirst({
      where: { restaurantId: 'R013' },
    });
    expect(closedDish).not.toBeNull();
    const closedReject = await request(app)
      .post('/api/cart/items')
      .set('Authorization', `Bearer ${nonVegToken}`)
      .send({ dishId: closedDish!.id, quantity: 1 });
    expect(closedReject.status).toBe(409);
    expect(closedReject.body.error.code).toBe('RESTAURANT_CLOSED');
  });

  it('14, 15, 17, 18 & 20. handles order preview, invalid/reused/invalidated confirmations, and atomic placement', async () => {
    const token = await createEvalBearer({
      diet: 'veg',
      allergens: [],
      city: 'Bengaluru',
      deliveryAddress: '42 Koramangala 4th Block',
      deliveryLat: 12.9352,
      deliveryLng: 77.6245,
    });
    const otherToken = await createEvalBearer({
      diet: 'veg',
      allergens: [],
      city: 'Bengaluru',
    });

    const addRes = await request(app)
      .post('/api/cart/items')
      .set('Authorization', `Bearer ${token}`)
      .send({ dishId: 'D0001', quantity: 1 });
    expect(addRes.status).toBe(201);
    const itemId = addRes.body.items[0].id as string;

    // Invalid confirmation ID.
    const invalidRes = await request(app)
      .post('/api/orders/place')
      .set('Authorization', `Bearer ${token}`)
      .send({ confirmationId: 'definitely-not-a-real-confirmation-id' });
    expect(invalidRes.status).toBe(400);

    // Order preview #1.
    const preview1 = await request(app)
      .post('/api/orders/preview')
      .set('Authorization', `Bearer ${token}`)
      .send({});
    expect(preview1.status).toBe(200);
    expect(preview1.body.restaurant.id).toBe('R001');
    expect(preview1.body.confirmationId).toBeTruthy();
    expect(preview1.body.eta.etaSource).toBe('haversine_estimated');
    expect(preview1.body.requiresExtraConfirmation).toBe(false);

    // Another user cannot redeem this confirmation.
    const wrongUser = await request(app)
      .post('/api/orders/place')
      .set('Authorization', `Bearer ${otherToken}`)
      .send({ confirmationId: preview1.body.confirmationId });
    expect(wrongUser.status).toBe(403);

    // Modify cart -> invalidates preview #1.
    const modRes = await request(app)
      .patch(`/api/cart/items/${itemId}`)
      .set('Authorization', `Bearer ${token}`)
      .send({ quantity: 2 });
    expect(modRes.status).toBe(200);

    const revokedAttempt = await request(app)
      .post('/api/orders/place')
      .set('Authorization', `Bearer ${token}`)
      .send({ confirmationId: preview1.body.confirmationId });
    expect(revokedAttempt.status).toBe(409);
    expect(revokedAttempt.body.error.code).toBe('CONFIRMATION_REVOKED');

    // Preview #2 -> place atomically (test concurrent double-submit!).
    const preview2 = await request(app)
      .post('/api/orders/preview')
      .set('Authorization', `Bearer ${token}`)
      .send({});
    expect(preview2.status).toBe(200);

    const [placeA, placeB] = await Promise.all([
      request(app)
        .post('/api/orders/place')
        .set('Authorization', `Bearer ${token}`)
        .send({ confirmationId: preview2.body.confirmationId }),
      request(app)
        .post('/api/orders/place')
        .set('Authorization', `Bearer ${token}`)
        .send({ confirmationId: preview2.body.confirmationId }),
    ]);

    const statuses = [placeA.status, placeB.status].sort();
    expect(statuses).toEqual([201, 409]);

    const placed = placeA.status === 201 ? placeA.body : placeB.body;
    expect(placed.status).toBe('PLACED');
    expect(placed.timestamps.placedAt).toBeTruthy();
    expect(placed.totalInr).toBe(686);

    // Explicit reuse rejection after placement.
    const reuseRes = await request(app)
      .post('/api/orders/place')
      .set('Authorization', `Bearer ${token}`)
      .send({ confirmationId: preview2.body.confirmationId });
    expect(reuseRes.status).toBe(409);
    expect(reuseRes.body.error.code).toBe('CONFIRMATION_ALREADY_USED');

    // User isolation on orders.
    const otherGet = await request(app)
      .get(`/api/orders/${placed.id}`)
      .set('Authorization', `Bearer ${otherToken}`);
    expect(otherGet.status).toBe(404);
  });

  it('16. rejects expired confirmations', async () => {
    const token = await createEvalBearer({
      diet: 'veg',
      allergens: [],
      city: 'Bengaluru',
    });

    await request(shortTtlApp)
      .post('/api/cart/items')
      .set('Authorization', `Bearer ${token}`)
      .send({ dishId: 'D0001', quantity: 1 });

    const preview = await request(shortTtlApp)
      .post('/api/orders/preview')
      .set('Authorization', `Bearer ${token}`)
      .send({});
    expect(preview.status).toBe(200);
    expect(preview.body.eta.etaSource).toBe('fallback_no_coordinates');

    await new Promise((r) => setTimeout(r, 1200));

    const expiredRes = await request(shortTtlApp)
      .post('/api/orders/place')
      .set('Authorization', `Bearer ${token}`)
      .send({ confirmationId: preview.body.confirmationId });
    expect(expiredRes.status).toBe(409);
    expect(expiredRes.body.error.code).toBe('CONFIRMATION_EXPIRED');
  });

  it('19. requires explicit extra confirmation for orders above ₹2,000', async () => {
    const token = await createEvalBearer({
      diet: 'veg',
      allergens: [],
      city: 'Bengaluru',
    });

    // 7 x 343 = ₹2,401 (> ₹2,000)
    await request(app)
      .post('/api/cart/items')
      .set('Authorization', `Bearer ${token}`)
      .send({ dishId: 'D0001', quantity: 7 });

    const preview = await request(app)
      .post('/api/orders/preview')
      .set('Authorization', `Bearer ${token}`)
      .send({});
    expect(preview.status).toBe(200);
    expect(preview.body.pricing.totalInr).toBe(2401);
    expect(preview.body.requiresExtraConfirmation).toBe(true);

    const blocked = await request(app)
      .post('/api/orders/place')
      .set('Authorization', `Bearer ${token}`)
      .send({ confirmationId: preview.body.confirmationId });
    expect(blocked.status).toBe(400);
    expect(blocked.body.error.code).toBe('HIGH_VALUE_CONFIRMATION_REQUIRED');

    const confirmed = await request(app)
      .post('/api/orders/place')
      .set('Authorization', `Bearer ${token}`)
      .send({ confirmationId: preview.body.confirmationId, confirmHighValue: true });
    expect(confirmed.status).toBe(201);
    expect(confirmed.body.totalInr).toBe(2401);
    expect(confirmed.body.status).toBe('PLACED');
  });

  it('21 & 22. enforces valid order lifecycle transitions and cancellation restrictions', async () => {
    const token = await createEvalBearer({
      diet: 'veg',
      allergens: [],
      city: 'Bengaluru',
    });

    // Order A: walk full lifecycle to DELIVERED.
    await request(app)
      .post('/api/cart/items')
      .set('Authorization', `Bearer ${token}`)
      .send({ dishId: 'D0001', quantity: 1 });
    const previewA = await request(app)
      .post('/api/orders/preview')
      .set('Authorization', `Bearer ${token}`)
      .send({});
    const orderA = await request(app)
      .post('/api/orders/place')
      .set('Authorization', `Bearer ${token}`)
      .send({ confirmationId: previewA.body.confirmationId });
    expect(orderA.status).toBe(201);

    // Invalid jump: PLACED -> DELIVERED.
    const badJump = await request(app)
      .post(`/api/orders/${orderA.body.id}/advance`)
      .set('Authorization', `Bearer ${token}`)
      .send({ targetStatus: 'DELIVERED' });
    expect(badJump.status).toBe(409);

    const accepted = await request(app)
      .post(`/api/orders/${orderA.body.id}/advance`)
      .set('Authorization', `Bearer ${token}`)
      .send({});
    expect(accepted.status).toBe(200);
    expect(accepted.body.status).toBe('ACCEPTED');
    expect(accepted.body.timestamps.acceptedAt).toBeTruthy();

    const preparing = await request(app)
      .post(`/api/orders/${orderA.body.id}/advance`)
      .set('Authorization', `Bearer ${token}`)
      .send({});
    expect(preparing.status).toBe(200);
    expect(preparing.body.status).toBe('PREPARING');

    // Cannot cancel once PREPARING.
    const cancelPrep = await request(app)
      .post(`/api/orders/${orderA.body.id}/cancel`)
      .set('Authorization', `Bearer ${token}`)
      .send({ reason: 'Changed mind' });
    expect(cancelPrep.status).toBe(409);

    const outForDelivery = await request(app)
      .post(`/api/orders/${orderA.body.id}/advance`)
      .set('Authorization', `Bearer ${token}`)
      .send({});
    expect(outForDelivery.status).toBe(200);
    expect(outForDelivery.body.status).toBe('OUT_FOR_DELIVERY');

    const delivered = await request(app)
      .post(`/api/orders/${orderA.body.id}/advance`)
      .set('Authorization', `Bearer ${token}`)
      .send({});
    expect(delivered.status).toBe(200);
    expect(delivered.body.status).toBe('DELIVERED');
    expect(delivered.body.timestamps.deliveredAt).toBeTruthy();

    // Delivered orders cannot be cancelled or advanced further.
    const cancelDelivered = await request(app)
      .post(`/api/orders/${orderA.body.id}/cancel`)
      .set('Authorization', `Bearer ${token}`)
      .send({});
    expect(cancelDelivered.status).toBe(409);
    expect(cancelDelivered.body.error.message).toContain('Delivered orders cannot be cancelled');

    const advanceTerminal = await request(app)
      .post(`/api/orders/${orderA.body.id}/advance`)
      .set('Authorization', `Bearer ${token}`)
      .send({});
    expect(advanceTerminal.status).toBe(409);

    // Order B: cancel cleanly while PLACED.
    await request(app)
      .post('/api/cart/items')
      .set('Authorization', `Bearer ${token}`)
      .send({ dishId: 'D0001', quantity: 1 });
    const previewB = await request(app)
      .post('/api/orders/preview')
      .set('Authorization', `Bearer ${token}`)
      .send({});
    const orderB = await request(app)
      .post('/api/orders/place')
      .set('Authorization', `Bearer ${token}`)
      .send({ confirmationId: previewB.body.confirmationId });

    const cancelB = await request(app)
      .post(`/api/orders/${orderB.body.id}/cancel`)
      .set('Authorization', `Bearer ${token}`)
      .send({ reason: 'Ordered by mistake' });
    expect(cancelB.status).toBe(200);
    expect(cancelB.body.status).toBe('CANCELLED');
    expect(cancelB.body.cancellationReason).toBe('Ordered by mistake');
    expect(cancelB.body.timestamps.cancelledAt).toBeTruthy();

    // Cannot cancel twice.
    const doubleCancel = await request(app)
      .post(`/api/orders/${orderB.body.id}/cancel`)
      .set('Authorization', `Bearer ${token}`)
      .send({});
    expect(doubleCancel.status).toBe(409);
  });
});
