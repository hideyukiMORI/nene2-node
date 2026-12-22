import { describe, expect, it } from 'vitest';

import { createApp } from '../../src/app/create-app.js';
import { loadAppSettings } from '../../src/config/app-settings.js';
import { createProblemDetailsFactory } from '../../src/http/problem-details.js';
import { LocalBearerTokenVerifier } from '../../src/auth/local-bearer-token-verifier.js';
import { InMemoryIdempotencyStorage } from '../../src/middleware/idempotency-storage.js';
import {
  defaultIdempotencyScope,
  idempotencyMiddleware,
  requestBodyHash,
} from '../../src/middleware/idempotency.js';

async function bearerApp() {
  const verifier = new LocalBearerTokenVerifier('secret');
  const settings = loadAppSettings({
    NODE_ENV: 'test',
    NENE2_NODE_APP_ENV: 'test',
    NENE2_LOCAL_JWT_SECRET: 'secret',
  });
  const problems = createProblemDetailsFactory(settings.problemDetailsBaseUrl);
  const { app } = await createApp({
    settings,
    tokenVerifier: verifier,
    bearerIncludePaths: ['/pay'],
  });
  return { app, problems, verifier };
}

describe('idempotencyMiddleware', () => {
  it('requestBodyHash returns SHA-256 hex and distinguishes bodies', () => {
    expect(requestBodyHash('a')).not.toBe(requestBodyHash('b'));
    expect(requestBodyHash('hello')).toMatch(/^[a-f0-9]{64}$/);
  });

  it('replays the first response for the same Idempotency-Key', async () => {
    const settings = loadAppSettings({ NODE_ENV: 'test', NENE2_NODE_APP_ENV: 'test' });
    const problems = createProblemDetailsFactory(settings.problemDetailsBaseUrl);
    const { app } = await createApp({ settings });
    let hits = 0;

    app.use('/pay', idempotencyMiddleware(problems));
    app.post('/pay', (c) => {
      hits += 1;
      return c.json({ chargeId: hits }, 201);
    });

    const headers = {
      'Content-Type': 'application/json',
      'Idempotency-Key': 'pay-001',
    };
    const body = JSON.stringify({ amount: 10 });

    const first = await app.request('http://localhost/pay', {
      method: 'POST',
      headers,
      body,
    });
    const second = await app.request('http://localhost/pay', {
      method: 'POST',
      headers,
      body,
    });

    expect(first.status).toBe(201);
    expect(second.status).toBe(201);
    expect(second.headers.get('X-Idempotent-Replay')).toBe('true');
    expect(hits).toBe(1);
    expect(await first.json()).toEqual(await second.json());
  });

  it('returns 409 when the same key is used with a different body', async () => {
    const settings = loadAppSettings({ NODE_ENV: 'test', NENE2_NODE_APP_ENV: 'test' });
    const problems = createProblemDetailsFactory(settings.problemDetailsBaseUrl);
    const { app } = await createApp({ settings });

    app.use('/pay', idempotencyMiddleware(problems));
    app.post('/pay', (c) => c.json({ ok: true }, 201));

    const key = { 'Idempotency-Key': 'pay-002', 'Content-Type': 'application/json' };
    await app.request('http://localhost/pay', {
      method: 'POST',
      headers: key,
      body: JSON.stringify({ amount: 1 }),
    });
    const conflict = await app.request('http://localhost/pay', {
      method: 'POST',
      headers: key,
      body: JSON.stringify({ amount: 2 }),
    });

    expect(conflict.status).toBe(409);
  });

  it('dedupes concurrent requests with the same key', async () => {
    const settings = loadAppSettings({ NODE_ENV: 'test', NENE2_NODE_APP_ENV: 'test' });
    const problems = createProblemDetailsFactory(settings.problemDetailsBaseUrl);
    const { app } = await createApp({ settings });
    let hits = 0;

    app.use('/pay', idempotencyMiddleware(problems));
    app.post('/pay', async (c) => {
      hits += 1;
      await new Promise((resolve) => setTimeout(resolve, 50));
      return c.json({ hits }, 201);
    });

    const headers = {
      'Content-Type': 'application/json',
      'Idempotency-Key': 'pay-concurrent',
    };
    const body = JSON.stringify({ amount: 1 });

    const [a, b] = await Promise.all([
      app.request('http://localhost/pay', { method: 'POST', headers, body }),
      app.request('http://localhost/pay', { method: 'POST', headers, body }),
    ]);

    expect(a.status).toBe(201);
    expect(b.status).toBe(201);
    expect(hits).toBe(1);
  });

  it('scopes the cache by caller: same key and body from two users runs twice', async () => {
    const { app, problems, verifier } = await bearerApp();
    let hits = 0;
    app.use('/pay', idempotencyMiddleware(problems));
    app.post('/pay', (c) => {
      hits += 1;
      const claims = c.get('authClaims');
      return c.json({ owner: claims['sub'], hits }, 201);
    });

    const send = (sub: string) =>
      app.request('http://localhost/pay', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${verifier.issue({ sub })}`,
          'Content-Type': 'application/json',
          'Idempotency-Key': 'shared-key',
        },
        body: '{"amount":1}',
      });

    const alice = await send('alice');
    const bob = await send('bob');
    const aliceAgain = await send('alice');

    expect(hits).toBe(2);
    expect(await alice.json()).toEqual({ owner: 'alice', hits: 1 });
    expect(bob.headers.get('X-Idempotent-Replay')).toBe('false');
    expect(await bob.json()).toEqual({ owner: 'bob', hits: 2 });
    expect(aliceAgain.headers.get('X-Idempotent-Replay')).toBe('true');
    expect(await aliceAgain.json()).toEqual({ owner: 'alice', hits: 1 });
  });

  it('defaultIdempotencyScope reads sub, bearer, api_key and falls back to anonymous', async () => {
    const settings = loadAppSettings({ NODE_ENV: 'test', NENE2_NODE_APP_ENV: 'test' });
    const { app } = await createApp({ settings });
    app.get('/scope', (c) => {
      const sub = c.req.header('X-Sub');
      const cred = c.req.header('X-Cred');
      if (sub !== undefined) {
        c.set('authClaims', { sub });
      }
      if (cred !== undefined) {
        c.set('credentialType', cred);
      }
      return c.json({ scope: defaultIdempotencyScope(c) ?? null });
    });
    const scopeOf = async (headers: Record<string, string>) =>
      (
        (await (await app.request('http://localhost/scope', { headers })).json()) as {
          scope: unknown;
        }
      ).scope;

    expect(await scopeOf({ 'X-Sub': 'u1', 'X-Cred': 'bearer' })).toBe('sub:u1');
    expect(await scopeOf({ 'X-Cred': 'bearer', Authorization: 'Bearer a' })).toBe(
      `bearer:${requestBodyHash('Bearer a')}`,
    );
    expect(await scopeOf({ 'X-Cred': 'api_key' })).toBe('api_key');
    expect(await scopeOf({ 'X-Cred': 'session' })).toBe('credential:session');
    expect(await scopeOf({})).toBeNull();
  });

  it('accepts a custom scope resolver', async () => {
    const settings = loadAppSettings({ NODE_ENV: 'test', NENE2_NODE_APP_ENV: 'test' });
    const problems = createProblemDetailsFactory(settings.problemDetailsBaseUrl);
    const { app } = await createApp({ settings });
    let hits = 0;
    app.use('/pay', idempotencyMiddleware(problems, { scope: (c) => c.req.header('X-Tenant') }));
    app.post('/pay', (c) => c.json({ hits: ++hits }, 201));

    const send = (tenant?: string) =>
      app.request('http://localhost/pay', {
        method: 'POST',
        headers: {
          'Idempotency-Key': 'k',
          ...(tenant === undefined ? {} : { 'X-Tenant': tenant }),
        },
        body: '{}',
      });

    await send('t1');
    await send('t2');
    await send('t1');
    await send();
    await send();
    expect(hits).toBe(3);
  });

  it('returns 409 to a concurrent waiter whose body differs from the in-flight request', async () => {
    const settings = loadAppSettings({ NODE_ENV: 'test', NENE2_NODE_APP_ENV: 'test' });
    const problems = createProblemDetailsFactory(settings.problemDetailsBaseUrl);
    const { app } = await createApp({ settings });
    let hits = 0;
    app.use('/pay', idempotencyMiddleware(problems));
    app.post('/pay', async (c) => {
      hits += 1;
      await new Promise((resolve) => setTimeout(resolve, 50));
      return c.json({ hits }, 201);
    });

    const headers = { 'Content-Type': 'application/json', 'Idempotency-Key': 'pay-race' };
    const [first, second] = await Promise.all([
      app.request('http://localhost/pay', { method: 'POST', headers, body: '{"amount":1}' }),
      app.request('http://localhost/pay', { method: 'POST', headers, body: '{"amount":999}' }),
    ]);

    expect(first.status).toBe(201);
    expect(second.status).toBe(409);
    expect(((await second.json()) as { type: string }).type).toContain('conflict');
    expect(hits).toBe(1);
  });

  it('does not store 5xx responses, so a retry with the same key runs the handler again', async () => {
    const settings = loadAppSettings({ NODE_ENV: 'test', NENE2_NODE_APP_ENV: 'test' });
    const problems = createProblemDetailsFactory(settings.problemDetailsBaseUrl);
    const { app } = await createApp({ settings });
    const storage = new InMemoryIdempotencyStorage();
    let hits = 0;
    app.use('/pay', idempotencyMiddleware(problems, { storage }));
    app.post('/pay', (c) => {
      hits += 1;
      if (hits === 1) {
        throw new Error('upstream down');
      }
      if (hits === 2) {
        return c.json({ error: 'unavailable' }, 503);
      }
      return c.json({ hits }, 201);
    });

    const send = () =>
      app.request('http://localhost/pay', {
        method: 'POST',
        headers: { 'Idempotency-Key': 'pay-retry' },
        body: '{}',
      });

    expect((await send()).status).toBe(500);
    expect((await send()).status).toBe(503);
    const ok = await send();
    expect(ok.status).toBe(201);
    expect(ok.headers.get('X-Idempotent-Replay')).toBe('false');
    const replay = await send();
    expect(replay.status).toBe(201);
    expect(replay.headers.get('X-Idempotent-Replay')).toBe('true');
    expect(hits).toBe(3);
  });

  it('still stores and replays 4xx responses', async () => {
    const settings = loadAppSettings({ NODE_ENV: 'test', NENE2_NODE_APP_ENV: 'test' });
    const problems = createProblemDetailsFactory(settings.problemDetailsBaseUrl);
    const { app } = await createApp({ settings });
    let hits = 0;
    app.use('/pay', idempotencyMiddleware(problems));
    app.post('/pay', (c) => {
      hits += 1;
      return c.json({ error: 'declined' }, 402);
    });

    const send = () =>
      app.request('http://localhost/pay', {
        method: 'POST',
        headers: { 'Idempotency-Key': 'pay-4xx' },
        body: '{}',
      });
    expect((await send()).status).toBe(402);
    const replay = await send();
    expect(replay.status).toBe(402);
    expect(replay.headers.get('X-Idempotent-Replay')).toBe('true');
    expect(hits).toBe(1);
  });
});
