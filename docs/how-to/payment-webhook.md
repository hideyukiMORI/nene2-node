---
category: product
---

# Payment Webhook

Receive payment provider webhooks with HMAC-SHA256 signature verification, idempotent processing via `event_id`, and guarded status-machine transitions.

## Endpoints

| Method | Path                | Auth           |
| ------ | ------------------- | -------------- |
| `POST` | `/webhooks/payment` | HMAC signature |
| `GET`  | `/payments`         | Admin          |
| `GET`  | `/payments/:id`     | Admin          |

## Schema

```sql
CREATE TABLE payments (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  external_id TEXT    NOT NULL UNIQUE,
  amount      INTEGER NOT NULL,  -- smallest currency unit (cents)
  currency    TEXT    NOT NULL DEFAULT 'usd',
  status      TEXT    NOT NULL DEFAULT 'pending'
                CHECK (status IN ('pending', 'succeeded', 'failed', 'refunded')),
  created_at  TEXT    NOT NULL,
  updated_at  TEXT    NOT NULL
);

CREATE TABLE webhook_events (
  id           INTEGER PRIMARY KEY AUTOINCREMENT,
  event_id     TEXT    NOT NULL UNIQUE,  -- idempotency key
  event_type   TEXT    NOT NULL,
  payload      TEXT    NOT NULL,         -- JSON string
  processed_at TEXT    NOT NULL
);
```

`webhook_events.event_id` is the idempotency key — the same event delivered twice is processed once.

## HMAC-SHA256 signature verification

Use the framework's `webhookSignatureMiddleware` for zero-boilerplate verification:

```ts
import { webhookSignatureMiddleware } from '@hideyukimori/nene2-framework';

// `app` and `problems` come from `createApp()`.
app.use(
  '/webhooks/payment',
  webhookSignatureMiddleware(problems, {
    secret: process.env['PAYMENT_WEBHOOK_SECRET']!,
    headerName: 'X-Signature-256', // provider-specific header name (default: X-Webhook-Signature-256)
    protectedPaths: ['/webhooks/payment'],
  }),
);
```

The middleware always uses HMAC-SHA256 and accepts the header value either as `sha256=<hex>` or as bare hex. A missing or wrong signature gets a `401` Problem Details response before your handler runs. If the request carries a timestamp header (`timestampHeaderName`, default `X-Webhook-Timestamp`), the signature must cover `${timestamp}.${body}` and requests older than `maxTimestampSkewSeconds` (default 300) are rejected; without that header the timestamp check is skipped.

Or verify manually:

```ts
import { createHmac, timingSafeEqual } from 'node:crypto';

function verifySignature(secret: string, payload: string, signature: string): boolean {
  const expected = createHmac('sha256', secret).update(payload).digest('hex');
  const expectedBuf = Buffer.from(`sha256=${expected}`);
  const actualBuf = Buffer.from(signature);
  if (expectedBuf.length !== actualBuf.length) return false;
  return timingSafeEqual(expectedBuf, actualBuf);
}
```

Always use `timingSafeEqual` — naive string comparison is vulnerable to timing attacks.

## Status-machine transitions

```
pending → succeeded
pending → failed
succeeded → refunded
```

Any other transition is rejected with `409`. `InvalidTransitionError` is an app error class, so register a handler for it in `createApp({ domainHandlers })`; an unregistered error becomes a `500` (see [Errors](../reference/errors.md)):

```ts
import {
  DomainError,
  createApp,
  createProblemDetailsFactory,
  createSimpleDomainHandler,
  loadAppSettings,
} from '@hideyukimori/nene2-framework';

export class InvalidTransitionError extends DomainError {
  constructor(
    readonly from: string,
    readonly to: string,
  ) {
    super(`Cannot move a payment from ${from} to ${to}`);
    this.name = 'InvalidTransitionError';
  }
}

const settings = loadAppSettings();
const problems = createProblemDetailsFactory(settings.problemDetailsBaseUrl);

const { app } = await createApp({
  settings,
  domainHandlers: [
    createSimpleDomainHandler(problems, {
      ExceptionClass: InvalidTransitionError,
      problemType: 'invalid-transition',
      title: 'Invalid Transition',
      status: 409,
      detailFromError: (error) => error.message,
    }),
  ],
});
```

The transition itself is a conditional UPDATE, so two deliveries racing on the same payment cannot both apply it:

```ts
import {
  ResourceNotFoundError,
  utcNowIso,
  type DatabaseQueryExecutor,
} from '@hideyukimori/nene2-framework';

const VALID_TRANSITIONS: Record<string, { from: string; to: string }> = {
  'payment.succeeded': { from: 'pending', to: 'succeeded' },
  'payment.failed': { from: 'pending', to: 'failed' },
  'payment.refunded': { from: 'succeeded', to: 'refunded' },
};

async function processEvent(
  tx: DatabaseQueryExecutor,
  eventType: string,
  externalId: string,
): Promise<void> {
  const transition = VALID_TRANSITIONS[eventType];
  if (!transition) return; // unknown event type — ignore

  const payment = await tx.fetchOne('SELECT id, status FROM payments WHERE external_id = ?', [
    externalId,
  ]);
  if (!payment) throw new ResourceNotFoundError('payment', externalId); // → 404

  const updated = await tx.execute(
    'UPDATE payments SET status = ?, updated_at = ? WHERE id = ? AND status = ?',
    [transition.to, utcNowIso(), Number(payment['id']), transition.from],
  );
  if (updated === 0) {
    throw new InvalidTransitionError(String(payment['status']), transition.to); // → 409
  }
}
```

## Idempotent webhook handler

Record the event and apply the transition in one transaction. Inserting the event first makes the `UNIQUE event_id` constraint the idempotency gate: a duplicate delivery fails the INSERT, and nothing is applied twice. If the transition fails, the event row is rolled back too, so the provider's retry is processed again.

```ts
import {
  ValidationException,
  classifyDatabaseError,
  runTransaction,
  utcNowIso,
} from '@hideyukimori/nene2-framework';

app.post('/webhooks/payment', async (c) => {
  // Malformed JSON from c.req.json() would otherwise become a 500.
  let body: { event_id?: unknown; event_type?: unknown; data?: { payment_id?: unknown } };
  try {
    body = await c.req.json();
  } catch {
    throw ValidationException.single('body', 'Body must be valid JSON', 'invalid_json');
  }
  const eventId = body.event_id;
  const eventType = body.event_type;
  const externalId = body.data?.payment_id;
  if (
    typeof eventId !== 'string' ||
    typeof eventType !== 'string' ||
    typeof externalId !== 'string'
  ) {
    throw ValidationException.single(
      'body',
      'event_id, event_type and data.payment_id are required',
      'required',
    );
  }

  try {
    await runTransaction(transactionManager, async (tx) => {
      await tx.insert(
        'INSERT INTO webhook_events (event_id, event_type, payload, processed_at) VALUES (?, ?, ?, ?)',
        [eventId, eventType, JSON.stringify(body), utcNowIso()],
      );
      await processEvent(tx, eventType, externalId);
    });
  } catch (err) {
    // runTransaction wraps driver errors; classifyDatabaseError also checks `cause`.
    if (classifyDatabaseError(err) === 'unique') {
      return c.json({ status: 'already_processed' }, 200); // 200 — tell provider to stop retrying
    }
    throw err;
  }

  return c.json({ status: 'processed' }, 200);
});
```

`transactionManager` is `database.transactionManager` from `createApp()` (present when a database URL is configured). `classifyDatabaseError()` returns `'unique'`, `'foreign_key'` or `undefined`.

Return **200** for duplicate events so the provider stops retrying. Return 4xx for signature failures, malformed payloads, and (as above) invalid transitions; providers usually retry any non-2xx response, so make sure a retry of a rejected event is harmless.

## Security checklist

| Check                     | Pattern                                    |
| ------------------------- | ------------------------------------------ |
| Signature forgery         | `timingSafeEqual` HMAC comparison          |
| Replay (same event twice) | `UNIQUE event_id` in `webhook_events`      |
| Invalid state transition  | Guard with allowed-transitions table → 409 |
| Missing signature         | Return 401 before processing               |

## Framework features used

| Feature                 | Import                                                  |
| ----------------------- | ------------------------------------------------------- |
| Webhook HMAC middleware | `webhookSignatureMiddleware`, `computeWebhookSignature` |
| UTC timestamps          | `utcNowIso`                                             |
| UNIQUE violation → 200  | `classifyDatabaseError`                                 |
| Atomic status update    | `runTransaction`                                        |
