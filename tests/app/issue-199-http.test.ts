import { describe, expect, it } from 'vitest';

import { createApp } from '../../src/app/create-app.js';
import { loadAppSettings } from '../../src/config/app-settings.js';
import { runTransaction } from '../../src/database/run-transaction.js';
import { openSqliteDatabase } from '../../src/database/open-sqlite-database.js';
import { SqliteTransactionManager } from '../../src/database/sqlite-transaction-manager.js';
import { parseJsonObjectBody } from '../../src/index.js';

const settings = () =>
  loadAppSettings({
    NODE_ENV: 'test',
    NENE2_NODE_APP_ENV: 'production',
    NENE2_NODE_APP_DEBUG: 'false',
  });

describe('#199 — user routes over HTTP', () => {
  it('parseJsonObjectBody turns malformed JSON into a 400 invalid-json response', async () => {
    const { app } = await createApp({ settings: settings() });
    app.post('/items', async (c) => c.json(await parseJsonObjectBody(c.req.raw), 201));

    const bad = await app.request('http://localhost/items', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: '{"name":',
    });
    expect(bad.status).toBe(400);
    expect(((await bad.json()) as { type: string }).type).toContain('invalid-json');

    const array = await app.request('http://localhost/items', { method: 'POST', body: '[1]' });
    expect(array.status).toBe(400);

    const ok = await app.request('http://localhost/items', {
      method: 'POST',
      body: '{"name":"a"}',
    });
    expect(ok.status).toBe(201);
  });

  it('runTransaction 422 does not leak the driver message in production', async () => {
    const { app } = await createApp({ settings: settings() });
    const manager = new SqliteTransactionManager(openSqliteDatabase(':memory:'));
    app.get('/tx', async (c) => {
      await runTransaction(manager, (executor) => executor.fetchAll('SELECT * FROM secret_table'));
      return c.body(null, 204);
    });

    const response = await app.request('http://localhost/tx');
    const text = await response.text();
    expect(response.status).toBe(422);
    expect(text).not.toContain('secret_table');
    expect(text).toContain('The transaction was rolled back.');
  });
});
