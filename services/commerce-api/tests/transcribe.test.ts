import express from 'express';
import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { errorHandler } from '../src/errors.js';
import { createTranscribeRouter } from '../src/routes/transcribe.routes.js';

const seen: string[] = [];
const app = express();
app.use(express.json({ limit: '1mb' }));
app.use(
  createTranscribeRouter(
    () => ({
      transcribe: async ({ mimeType }) => {
        seen.push(mimeType);
        return 'mujhe pizza chahiye';
      },
    }),
    (req, res, next) => (req.headers.authorization ? next() : void res.status(401).end()),
  ),
);
app.use(errorHandler);

const post = (body: object) =>
  request(app).post('/api/agent/transcribe').set('Authorization', 'Bearer t').send(body);

describe('POST /api/agent/transcribe (mocked transcriber and auth)', () => {
  it('requires authentication', async () => {
    await request(app).post('/api/agent/transcribe').send({}).expect(401);
  });

  it('transcribes and maps browser MIME types', async () => {
    const res = await post({ audioBase64: 'QUJD', mimeType: 'audio/webm;codecs=opus' }).expect(200);
    expect(res.body).toEqual({ text: 'mujhe pizza chahiye' });
    await post({ audioBase64: 'QUJD', mimeType: 'audio/mp4' }).expect(200);
    expect(seen).toEqual(['audio/webm', 'audio/m4a']);
  });

  it('rejects bad or oversized input', async () => {
    await post({ audioBase64: 'QUJD', mimeType: 'video/mp4' }).expect(400);
    await post({ audioBase64: '', mimeType: 'audio/webm' }).expect(400);
    await post({ audioBase64: 'A'.repeat(700_004), mimeType: 'audio/webm' }).expect(400);
  });
});
