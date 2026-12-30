import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const { pool } = require('../lib/db.js');
const express = require('express');
const request = require('supertest');
const signupRouter = require('./signup.controller.js');

const app = express();
app.use(express.json());
app.use('/signup', signupRouter);

const body = {
  companyName: 'Acme',
  adminName: 'Jane',
  adminEmail: ' Jane@Example.com ',
  password: 'long enough',
};

describe('POST /signup', () => {
  let taken = false;
  let agencyDomain = false;
  const query = vi.fn(async (sql: string, _params?: unknown[]) => {
    if (sql.startsWith('SELECT 1 FROM agents'))
      return { rows: taken ? [{}] : [] };
    if (sql.includes('INSERT INTO tenants')) return { rows: [{ id: 't1' }] };
    return { rows: [] };
  });
  const ran = (text: string) =>
    query.mock.calls.find(([sql]) => sql.includes(text));

  beforeEach(() => {
    taken = false;
    agencyDomain = false;
    query.mockClear();
    // Which agency, if any, the request's domain belongs to.
    vi.spyOn(pool, 'query').mockImplementation(async () => ({
      rows: agencyDomain ? [{ id: 'ag1', status: 'active' }] : [],
    }));
    vi.spyOn(pool, 'connect').mockResolvedValue({ query, release: vi.fn() });
    vi.stubEnv('SUPER_ADMIN_EMAIL', 'owner@example.com');
  });
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it('creates a workspace with a trial end, an admin and a brand', async () => {
    await request(app).post('/signup').send(body).expect(201);
    expect(ran('INSERT INTO tenants')?.[0]).toContain('trial_ends_at');
    expect(ran('INSERT INTO agents')?.[1]?.[2]).toBe('jane@example.com');
    expect(ran('INSERT INTO brands')).toBeTruthy();
    expect(ran('COMMIT')).toBeTruthy();
  });

  it('refuses an email that any workspace already uses', async () => {
    taken = true;
    await request(app).post('/signup').send(body).expect(409);
    expect(ran('INSERT INTO tenants')).toBeUndefined();
  });

  it("refuses signups on an agency's domain", async () => {
    agencyDomain = true;
    await request(app)
      .post('/signup')
      .set('Host', 'app.agency.example')
      .send(body)
      .expect(403);
    expect(ran('INSERT INTO tenants')).toBeFalsy();
  });

  it('refuses the super admin email', async () => {
    await request(app)
      .post('/signup')
      .send({ ...body, adminEmail: 'Owner@example.com' })
      .expect(409);
    expect(ran('INSERT INTO tenants')).toBeUndefined();
  });

  it('refuses short passwords and bad emails', async () => {
    await request(app)
      .post('/signup')
      .send({ ...body, password: 'short' })
      .expect(400);
    await request(app)
      .post('/signup')
      .send({ ...body, adminEmail: 'nope' })
      .expect(400);
  });
});
