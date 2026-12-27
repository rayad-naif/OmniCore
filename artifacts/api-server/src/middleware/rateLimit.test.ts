import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const express = require('express');
const request = require('supertest');
const { rateLimit, ipAndEmail } = require('./rateLimit.js');

function appWith(options: object, status = 200) {
  const app = express();
  app.use(express.json());
  app.post(
    '/',
    rateLimit(options),
    (_req: unknown, res: { sendStatus: (code: number) => void }) =>
      res.sendStatus(status),
  );
  return app;
}

describe('rateLimit', () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] });
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it('blocks after the limit and opens again after the window', async () => {
    const app = appWith({ limit: 2, windowMs: 60_000 });
    await request(app).post('/').expect(200);
    await request(app).post('/').expect(200);
    const blocked = await request(app).post('/').expect(429);
    expect(blocked.headers['retry-after']).toBe('60');
    vi.setSystemTime(Date.now() + 61_000);
    await request(app).post('/').expect(200);
  });

  it('counts only failures when asked to', async () => {
    const options = { limit: 1, windowMs: 60_000, failuresOnly: true };
    const ok = appWith(options);
    await request(ok).post('/').expect(200);
    await request(ok).post('/').expect(200);
    const failing = appWith(options, 401);
    await request(failing).post('/').expect(401);
    await request(failing).post('/').expect(429);
  });

  it('keeps separate counts per email', async () => {
    const app = appWith({ limit: 1, windowMs: 60_000, key: ipAndEmail });
    await request(app).post('/').send({ email: 'a@example.com' }).expect(200);
    await request(app).post('/').send({ email: ' A@example.com' }).expect(429);
    await request(app).post('/').send({ email: 'b@example.com' }).expect(200);
  });
});
