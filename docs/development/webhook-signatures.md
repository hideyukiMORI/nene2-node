# Webhook signature verification

Verify the HMAC signature of an inbound webhook before parsing its JSON body.

```ts
import {
  createApp,
  parseJsonObjectBody,
  webhookSignatureMiddleware,
} from '@hideyukimori/nene2-framework';

const { app, problems } = await createApp();

app.use(
  '/webhooks/*',
  webhookSignatureMiddleware(problems, {
    secret: process.env['WEBHOOK_SECRET'] ?? '',
    protectedPaths: ['/webhooks'],
  }),
);

app.post('/webhooks/payments', async (c) => {
  const event = await parseJsonObjectBody(c.req.raw); // body is still readable after verification
  return c.json({ received: true });
});
```

Clients send the header **`X-Webhook-Signature-256: sha256=<hex>`** (a bare hex value is accepted too), where the hex value is `computeWebhookSignature(rawBody, secret)` — HMAC-SHA256 of the raw body. Rename the headers with `headerName` / `timestampHeaderName` to match your provider.

With **`X-Webhook-Timestamp`** (Unix seconds), the signed payload is `${timestamp}.${body}` (`computeWebhookSignature(rawBody, secret, timestamp)`). Requests whose timestamp is more than `maxTimestampSkewSeconds` (default **300**; `0` disables the check) in the past or future are rejected. This replay protection applies only when the sender includes the timestamp: a request without the timestamp header is verified against the body alone and has no age limit.

`protectedPaths` (default `['/webhooks']`) matches each path itself and everything below it. Invalid or missing signatures, and timestamps outside the window, return **401** Problem Details.

Make sure `secret` is not empty: the middleware does not reject an empty secret, and anyone can compute an HMAC with it.
