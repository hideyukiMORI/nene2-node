import { describe, expect, it } from 'vitest';

import { createApp } from '../../src/app/create-app.js';
import { LocalBearerTokenVerifier } from '../../src/auth/local-bearer-token-verifier.js';
import { loadAppSettings } from '../../src/config/app-settings.js';

describe('createApp bearerIncludePaths', () => {
  it('protects custom path prefixes', async () => {
    const verifier = new LocalBearerTokenVerifier('secret');
    const token = verifier.issue({ sub: 'biz-1' });
    const settings = loadAppSettings({
      NODE_ENV: 'test',
      NENE2_NODE_APP_ENV: 'test',
      NENE2_LOCAL_JWT_SECRET: 'secret',
    });
    const nene2 = await createApp({
      settings,
      tokenVerifier: verifier,
      bearerIncludePaths: ['/orders'],
    });
    nene2.app.get('/orders/demo', (c) => c.json({ ok: true }, 200));

    const without = await nene2.app.request('http://localhost/orders/demo');
    expect(without.status).toBe(401);

    const withToken = await nene2.app.request('http://localhost/orders/demo', {
      headers: { Authorization: `Bearer ${token}` },
    });
    expect(withToken.status).toBe(200);
  });

  it('matches include paths on segment boundaries (/cart does not cover /cartoons)', async () => {
    const verifier = new LocalBearerTokenVerifier('secret');
    const token = verifier.issue({ sub: 'biz-1' });
    const settings = loadAppSettings({
      NODE_ENV: 'test',
      NENE2_NODE_APP_ENV: 'test',
      NENE2_LOCAL_JWT_SECRET: 'secret',
    });
    const nene2 = await createApp({
      settings,
      tokenVerifier: verifier,
      bearerIncludePaths: ['/cart', '/admin/'],
    });
    for (const path of ['/cart', '/cart/1', '/cartoons', '/admin', '/admin/users', '/administer']) {
      nene2.app.get(path, (c) => c.json({ path }, 200));
    }
    const status = async (path: string, auth?: string) =>
      (
        await nene2.app.request(`http://localhost${path}`, {
          headers: auth === undefined ? {} : { Authorization: `Bearer ${auth}` },
        })
      ).status;

    expect(await status('/cart')).toBe(401);
    expect(await status('/cart/1')).toBe(401);
    expect(await status('/cart/1', token)).toBe(200);
    expect(await status('/cartoons')).toBe(200);
    expect(await status('/admin/users')).toBe(401);
    expect(await status('/administer')).toBe(200);
    // A trailing-slash prefix covers only paths below it.
    expect(await status('/admin')).toBe(200);
  });
});
