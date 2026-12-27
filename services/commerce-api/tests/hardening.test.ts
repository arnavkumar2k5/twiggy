import { randomBytes } from 'node:crypto';
import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { createApp } from '../src/app.js';

describe('Production hardening safeguards', () => {
  const jwtSecret = randomBytes(32).toString('hex');

  it('sets security headers and blocks /api/eval/token when disabled', async () => {
    const app = createApp({
      jwtSecret,
      enableEvalEndpoint: false,
      corsAllowedOrigins: ['https://twiggy.example.com'],
    });

    const health = await request(app).get('/health').set('Origin', 'https://twiggy.example.com');
    expect(health.status).toBe(200);
    expect(health.headers['x-content-type-options']).toBe('nosniff');
    expect(health.headers['x-frame-options']).toBe('DENY');
    expect(health.headers['referrer-policy']).toBe('strict-origin-when-cross-origin');
    expect(health.headers['x-powered-by']).toBeUndefined();
    expect(health.headers['access-control-allow-origin']).toBe('https://twiggy.example.com');

    const blockedCors = await request(app)
      .get('/health')
      .set('Origin', 'https://untrusted.example.com');
    expect(blockedCors.headers['access-control-allow-origin']).toBeUndefined();

    const evalRes = await request(app)
      .post('/api/eval/token')
      .send({ diet: 'veg', allergens: [], city: 'Delhi' });
    expect(evalRes.status).toBe(403);
    expect(evalRes.body.error.code).toBe('EVAL_ENDPOINT_DISABLED');
  });

  it('enforces configurable rate limiting on /api/*', async () => {
    const app = createApp({
      jwtSecret,
      enableEvalEndpoint: false,
      rateLimitWindowMs: 60_000,
      rateLimitMaxRequests: 2,
    });

    const r1 = await request(app).get('/api/restaurants');
    const r2 = await request(app).get('/api/restaurants');
    const r3 = await request(app).get('/api/restaurants');
    expect(r1.status).not.toBe(429);
    expect(r2.status).not.toBe(429);
    expect(r3.status).toBe(429);
    expect(r3.body.error.code).toBe('RATE_LIMIT_EXCEEDED');
    expect(r3.headers['retry-after']).toBeDefined();
  });
});
