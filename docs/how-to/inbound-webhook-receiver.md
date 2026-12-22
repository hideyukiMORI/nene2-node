---
category: security
---

# Inbound Webhook Receiver

Receive webhooks from multiple external sources, validate a per-source HMAC signature, and store events idempotently.

## Schema

```sql
CREATE TABLE webhook_sources (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  name       TEXT    NOT NULL UNIQUE,
  secret     TEXT    NOT NULL,
  active     INTEGER NOT NULL DEFAULT 1,
  created_at TEXT    NOT NULL
);

CREATE TABLE inbound_events (
  id           INTEGER PRIMARY KEY AUTOINCREMENT,
  source_id    INTEGER NOT NULL REFERENCES webhook_sources(id),
  event_id     TEXT    NOT NULL,
  event_type   TEXT    NOT NULL,
  payload      TEXT    NOT NULL,
  processed_at TEXT    NOT NULL,
  UNIQUE (source_id, event_id)
);
```

`UNIQUE (source_id, event_id)` — idempotency per source. Events from two different sources can have the same `event_id` without colliding.

## Endpoints

| Method | Path                   | Auth     |
| ------ | ---------------------- | -------- |
| `POST` | `/sources`             | Admin    |
| `POST` | `/sources/:id/receive` | HMAC sig |
| `GET`  | `/sources/:id/events`  | Admin    |
| `GET`  | `/events/:id`          | Admin    |

## Per-source HMAC signature validation

Each source has its own secret. Validate the signature **before** the idempotency check:

```ts
import { createHmac, timingSafeEqual } from 'node:crypto';

import {
  ResourceNotFoundError,
  ValidationException,
  problemDetailsFromContext,
} from '@hideyukimori/nene2-framework';

function verifySignature(rawBody: string, sigHeader: string, secret: string): boolean {
  if (!sigHeader.startsWith('sha256=')) return false;
  const expected = createHmac('sha256', secret).update(rawBody).digest('hex');
  const expectedBuf = Buffer.from(`sha256=${expected}`, 'utf8');
  const actualBuf = Buffer.from(sigHeader, 'utf8');
  if (expectedBuf.length !== actualBuf.length) return false;
  return timingSafeEqual(expectedBuf, actualBuf);
}

app.post('/sources/:id/receive', async (c) => {
  const sourceId = Number(c.req.param('id'));
  const source = await sourceRepo.findById(sourceId);
  if (!source || !source.active) throw new ResourceNotFoundError('webhook source', sourceId);

  const rawBody = await c.req.text();
  const sig = c.req.header('X-Signature-256') ?? '';

  if (!verifySignature(rawBody, sig, source.secret)) {
    return problemDetailsFromContext(
      problems,
      c,
      'unauthorized',
      'Unauthorized',
      401,
      'Invalid signature.',
    );
  }

  // JSON.parse throws on a malformed body; an uncaught throw becomes a 500.
  let body: { event_id?: unknown; event_type?: unknown };
  try {
    body = JSON.parse(rawBody) as typeof body;
  } catch {
    throw ValidationException.single('body', 'Body must be valid JSON', 'invalid_json');
  }
  if (typeof body.event_id !== 'string' || typeof body.event_type !== 'string') {
    throw ValidationException.single(
      'event_id',
      'event_id and event_type are required',
      'required',
    );
  }

  return storeEvent(c, sourceId, body.event_id, body.event_type, rawBody);
});
```

`problems` is the Problem Details factory returned by `createApp()`. Throwing `ResourceNotFoundError` gives a 404 Problem Details response through the handlers `createApp()` registers by default.

Alternatively, use `webhookSignatureMiddleware` from the framework for a single-source setup.

## Idempotent event storage

```ts
import type { Context } from 'hono';

import { classifyDatabaseError, utcNowIso } from '@hideyukimori/nene2-framework';

async function storeEvent(
  c: Context,
  sourceId: number,
  eventId: string,
  eventType: string,
  rawBody: string,
): Promise<Response> {
  const existing = await executor.fetchOne(
    'SELECT id FROM inbound_events WHERE source_id = ? AND event_id = ?',
    [sourceId, eventId],
  );
  if (existing) {
    return c.json({ status: 'already_processed' }, 200);
  }

  try {
    await executor.insert(
      'INSERT INTO inbound_events (source_id, event_id, event_type, payload, processed_at) VALUES (?, ?, ?, ?, ?)',
      [sourceId, eventId, eventType, rawBody, utcNowIso()],
    );
  } catch (err) {
    if (classifyDatabaseError(err) === 'unique') {
      return c.json({ status: 'already_processed' }, 200); // race condition
    }
    throw err;
  }
  return c.json({ status: 'accepted' }, 202);
}
```

`classifyDatabaseError()` returns `'unique'`, `'foreign_key'` or `undefined`. If you rethrow a UNIQUE violation instead of catching it, the framework's error handler responds with `409 Conflict`.

## Secret never exposed

When returning source details, always omit the `secret` field:

```ts
const { secret: _secret, ...safeSource } = source;
return c.json(safeSource);
```

## Framework features used

| Feature                 | Import                                                  |
| ----------------------- | ------------------------------------------------------- |
| Webhook HMAC middleware | `webhookSignatureMiddleware`, `computeWebhookSignature` |
| UNIQUE violation        | `classifyDatabaseError`                                 |
| UTC timestamps          | `utcNowIso`                                             |
| Errors                  | `ResourceNotFoundError`, `ValidationException`          |
| Problem Details         | `problemDetailsFromContext`                             |
