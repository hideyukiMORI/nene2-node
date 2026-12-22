import { request as httpRequest } from 'node:http';

import { serve, type ServerType } from '@hono/node-server';
import { afterEach, describe, expect, it } from 'vitest';

import { createApp } from '../../src/app/create-app.js';
import { loadAppSettings } from '../../src/config/app-settings.js';
import { parseJsonObjectBody } from '../../src/index.js';

const LIMIT = 64;

async function appWithLimit() {
  const settings = loadAppSettings({
    NODE_ENV: 'test',
    NENE2_NODE_APP_ENV: 'test',
    NENE2_NODE_REQUEST_MAX_BODY_BYTES: String(LIMIT),
  });
  const { app } = await createApp({ settings });
  app.post('/echo', async (c) => c.json(await parseJsonObjectBody(c.req.raw), 200));
  app.post('/echo-json', async (c) => c.json(await c.req.json<Record<string, unknown>>(), 200));
  app.post('/echo-text', async (c) => c.text(await c.req.raw.text(), 200));
  return app;
}

function chunkedBody(text: string, chunkSize = 16): ReadableStream<Uint8Array> {
  const bytes = new TextEncoder().encode(text);
  let offset = 0;
  return new ReadableStream<Uint8Array>({
    pull(controller) {
      if (offset >= bytes.length) {
        controller.close();
        return;
      }
      controller.enqueue(bytes.slice(offset, offset + chunkSize));
      offset += chunkSize;
    },
  });
}

/** Send `chunks` with `Transfer-Encoding: chunked` (no Content-Length) over a real socket. */
function postChunked(
  port: number,
  path: string,
  chunks: readonly string[],
): Promise<{ status: number; body: string }> {
  return new Promise((resolve, reject) => {
    const req = httpRequest(
      {
        host: '127.0.0.1',
        port,
        path,
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
      },
      (res) => {
        let body = '';
        res.setEncoding('utf8');
        res.on('data', (d: string) => (body += d));
        res.on('end', () => resolve({ status: res.statusCode ?? 0, body }));
      },
    );
    req.on('error', reject);
    void (async () => {
      for (const chunk of chunks) {
        req.write(chunk);
        await new Promise((r) => setTimeout(r, 5));
      }
      req.end();
    })();
  });
}

describe('requestSizeLimitMiddleware', () => {
  let server: ServerType | undefined;

  afterEach(async () => {
    await new Promise<void>((resolve) => {
      if (server === undefined) {
        resolve();
        return;
      }
      server.close(() => resolve());
      (server as { closeAllConnections?: () => void }).closeAllConnections?.();
    });
    server = undefined;
  });

  async function listen(): Promise<number> {
    const app = await appWithLimit();
    return new Promise((resolve) => {
      server = serve({ fetch: app.fetch, port: 0, hostname: '127.0.0.1' }, (info) =>
        resolve(info.port),
      );
    });
  }

  it('rejects an oversized Content-Length with 413 Problem Details', async () => {
    const app = await appWithLimit();
    const res = await app.request('http://localhost/echo', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ text: 'x'.repeat(LIMIT) }),
    });
    expect(res.status).toBe(413);
    expect(((await res.json()) as { type: string }).type).toContain('payload-too-large');
  });

  it('passes a body within the limit to handlers unchanged', async () => {
    const app = await appWithLimit();
    const res = await app.request('http://localhost/echo', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: '{"a":1}',
    });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ a: 1 });
  });

  it('rejects an oversized streamed body without Content-Length (app.request)', async () => {
    const app = await appWithLimit();
    const res = await app.request('http://localhost/echo', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: chunkedBody(JSON.stringify({ text: 'x'.repeat(LIMIT * 4) })),
      duplex: 'half',
    });
    expect(res.status).toBe(413);
    expect(((await res.json()) as { type: string }).type).toContain('payload-too-large');
  });

  it('keeps a streamed body within the limit readable by c.req.json() and c.req.raw', async () => {
    const app = await appWithLimit();
    const json = await app.request('http://localhost/echo-json', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: chunkedBody('{"name":"chunked"}', 4),
      duplex: 'half',
    });
    expect(json.status).toBe(200);
    expect(await json.json()).toEqual({ name: 'chunked' });

    const text = await app.request('http://localhost/echo-text', {
      method: 'POST',
      body: chunkedBody('x'.repeat(LIMIT), 7),
      duplex: 'half',
    });
    expect(text.status).toBe(200);
    expect(await text.text()).toBe('x'.repeat(LIMIT));
  });

  it('rejects a real chunked request over the limit through @hono/node-server', async () => {
    const port = await listen();
    const oversized = JSON.stringify({ text: 'x'.repeat(LIMIT * 4) });
    const chunks = oversized.match(/.{1,16}/g) ?? [];
    const res = await postChunked(port, '/echo', chunks);
    expect(res.status).toBe(413);
    expect((JSON.parse(res.body) as { type: string }).type).toContain('payload-too-large');
  });

  it('serves a real chunked request within the limit through @hono/node-server', async () => {
    const port = await listen();
    const res = await postChunked(port, '/echo', ['{"na', 'me":', '"ok"}']);
    expect(res.status).toBe(200);
    expect(JSON.parse(res.body)).toEqual({ name: 'ok' });
  });
});
