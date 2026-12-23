# Authentication and security

Bearer token verification, webhook signature checks, and the SSRF guard for server-side URL fetches.

See [Node security practices](../development/node-security-practices.md) and
[Composite authentication](../development/composite-auth.md).

## Bearer tokens

### `TokenVerifier`

```ts
interface TokenVerifier {
  verify(token: string): Promise<Readonly<Record<string, unknown>>>;
}
```

Verifies a token and resolves with its claims. To refuse a token, reject the promise with
[`TokenVerificationException`](#tokenverificationexception); `bearerTokenMiddleware` turns that into
`401`. Any other rejection is passed on as an error (normally a `500`).

### `TokenVerificationException`

```ts
class TokenVerificationException extends Error {
  constructor(message: string);
}
```

Signals an invalid, expired or malformed token. Its message is not sent to the client.

### `LocalBearerTokenVerifier`

```ts
class LocalBearerTokenVerifier implements TokenVerifier {
  constructor(secret: string);
  verify(token: string): Promise<Readonly<Record<string, unknown>>>;
  issue(claims: Readonly<Record<string, unknown>>): string;
}
```

HS256 JWT verifier and issuer for local development and tests. Do not use it in production; use
[`createJoseJwtVerifier()`](#createjosejwtverifier) instead.

`verify()` rejects with `TokenVerificationException` when:

- the token does not have three dot-separated parts, or the header or payload is not a base64url
  JSON object;
- the header `alg` is not `HS256`;
- the signature does not match (compared in constant time);
- a numeric `nbf` is in the future, or a numeric `exp` is in the past.

There is no clock-skew allowance. `issue()` signs `claims` as given; it does not add `iat` or `exp`.

`createApp()` builds this verifier automatically when `NENE2_LOCAL_JWT_SECRET` is set and no
`tokenVerifier` is passed.

```ts
import { LocalBearerTokenVerifier } from '@hideyukimori/nene2-framework';

const verifier = new LocalBearerTokenVerifier('dev-secret-at-least-32-characters-long');
const token = verifier.issue({ sub: 'user-1', exp: Math.floor(Date.now() / 1000) + 3600 });
const claims = await verifier.verify(token); // { sub: 'user-1', exp: … }
```

### `JoseJwtVerifierOptions`

| Option     | Type                          | Meaning                                                           |
| ---------- | ----------------------------- | ----------------------------------------------------------------- |
| `jwksUri`  | `string`                      | URL of a remote JWKS document. Used when set.                     |
| `jwks`     | JWKS object                   | Inline key set (`{ keys: [...] }`). Used when `jwksUri` is unset. |
| `issuer`   | `string`                      | Expected `iss`. Not checked when omitted.                         |
| `audience` | `string \| readonly string[]` | Expected `aud`. Not checked when omitted.                         |

### `createJoseJwtVerifier`

```ts
function createJoseJwtVerifier(options: JoseJwtVerifierOptions): Promise<TokenVerifier>;
```

Returns a verifier backed by the `jose` package (`jwtVerify` with a remote or local JWKS). Any
verification failure rejects with `TokenVerificationException`.

The returned promise also rejects:

- when `jose` is not installed — it is an optional peer dependency (`npm install jose`);
- when neither `jwksUri` nor `jwks` is given.

```ts
import { createApp, createJoseJwtVerifier } from '@hideyukimori/nene2-framework';

const tokenVerifier = await createJoseJwtVerifier({
  jwksUri: 'https://idp.example.com/.well-known/jwks.json',
  issuer: 'https://idp.example.com/',
  audience: 'orders-api',
});
const { app } = await createApp({ tokenVerifier, bearerIncludePaths: ['/orders'] });
```

### `BearerTokenOptions`

| Option         | Type                         | Default                                                     |
| -------------- | ---------------------------- | ----------------------------------------------------------- |
| `verifier`     | `TokenVerifier \| undefined` | required. `undefined` makes protected paths answer `401`.   |
| `includePaths` | `readonly string[]`          | `[]`. Path **prefixes** that require a token (per segment). |
| `excludePaths` | `readonly string[]`          | `[]`. Exact paths that do not require a token.              |

Which paths need a token:

- When `includePaths` is non-empty, a path needs a token if it equals an entry or lies below it.
  `excludePaths` is ignored.
- Otherwise, when `excludePaths` is non-empty, every path needs a token except exact matches.
- When both are empty, no path needs a token.

Prefixes match on path-segment boundaries: `/orders` covers `/orders` and `/orders/42`, but not
`/orders-archive`. An entry ending in `/` (`/orders/`) covers only the paths below it, and `/`
covers every path. In 0.3.1 and earlier, the match was a plain `startsWith`, so `/orders` also
covered `/orders-archive`.

### `bearerTokenMiddleware`

```ts
function bearerTokenMiddleware(
  problems: ProblemDetailsFactory,
  options: BearerTokenOptions,
): MiddlewareHandler;
```

For a path that needs a token (`OPTIONS` requests are always let through):

- missing verifier, missing `Authorization: Bearer <token>` header, or empty token → `401`;
- verifier rejects with `TokenVerificationException` → `401`;
- success → sets `authClaims` (the claims) and `credentialType` (`'bearer'`) on the Hono context.

Every `401` is Problem Details type `unauthorized` with `WWW-Authenticate: Bearer realm="api"`.

`createApp()` registers this middleware for you, configured by `bearerIncludePaths`; use it directly only for
your own Hono app or sub-router.

## Webhook signatures

See [Webhook signatures](../development/webhook-signatures.md) and
[Inbound webhook receiver](../how-to/inbound-webhook-receiver.md).

### `computeWebhookSignature`

```ts
function computeWebhookSignature(body: string, secret: string, timestampSeconds?: string): string;
```

Returns the lowercase hex HMAC-SHA256 of `body`, or of `` `${timestampSeconds}.${body}` `` when
`timestampSeconds` is a non-empty string. Use it to sign outgoing requests or test payloads.

### `WebhookSignatureOptions`

| Option                    | Type                | Default                            |
| ------------------------- | ------------------- | ---------------------------------- |
| `secret`                  | `string`            | required                           |
| `headerName`              | `string`            | `'X-Webhook-Signature-256'`        |
| `timestampHeaderName`     | `string`            | `'X-Webhook-Timestamp'`            |
| `maxTimestampSkewSeconds` | `number`            | `300`. `0` disables the age check. |
| `protectedPaths`          | `readonly string[]` | `['/webhooks']`                    |

### `webhookSignatureMiddleware`

```ts
function webhookSignatureMiddleware(
  problems: ProblemDetailsFactory,
  options: WebhookSignatureOptions,
): MiddlewareHandler;
```

Applies to a path that equals an entry of `protectedPaths` or lies below it (`/webhooks/...`); the match is per path segment, like `includePaths` above. Other paths
pass through.

1. A missing or empty signature header → `401`.
2. When the timestamp header is present and `maxTimestampSkewSeconds` is above `0`, a value that is
   not a number or differs from the current time by more than the limit → `401`.
3. The expected signature is `computeWebhookSignature(rawBody, secret, timestamp)`. The header may be
   `sha256=<hex>` or bare hex; it is compared in constant time. A mismatch → `401`.

All failures are Problem Details type `unauthorized`. The body is read from a clone of the request,
so the route can still read it.

The timestamp is optional for the sender: without the timestamp header, the signature covers the body
alone and there is no replay window. If you need replay protection, also reject requests that lack
the timestamp header in your route.

```ts
import {
  computeWebhookSignature,
  createApp,
  webhookSignatureMiddleware,
} from '@hideyukimori/nene2-framework';

const secret = 'whsec_example';
const { app, problems } = await createApp();
app.use('/webhooks/*', webhookSignatureMiddleware(problems, { secret }));
app.post('/webhooks/payments', async (c) => c.json({ received: (await c.req.text()).length }));

const body = JSON.stringify({ event: 'paid' });
const timestamp = String(Math.floor(Date.now() / 1000));
const res = await app.request('/webhooks/payments', {
  method: 'POST',
  body,
  headers: {
    'X-Webhook-Timestamp': timestamp,
    'X-Webhook-Signature-256': `sha256=${computeWebhookSignature(body, secret, timestamp)}`,
  },
});
```

## SSRF guard

Checks a URL before the server fetches it. See
[SSRF-safe URL fetching](../how-to/ssrf-safe-url.md).

### `UrlSafetyReason`, `UrlSafetyResult`

```ts
type UrlSafetyReason = 'invalid_url' | 'blocked_scheme' | 'blocked_host';

interface UrlSafetyResult {
  readonly safe: boolean;
  readonly reason?: UrlSafetyReason; // set when safe is false
}
```

### `SafeUrlOptions`, `SafeUrlAsyncOptions`

```ts
interface SafeUrlOptions {
  readonly allowedSchemes?: readonly string[]; // default ['http', 'https'], without ':'
}

interface SafeUrlAsyncOptions extends SafeUrlOptions {
  readonly resolve?: (host: string) => Promise<readonly string[]>;
}
```

`resolve` returns the IP addresses for a host name, typically by wrapping `node:dns/promises`.

### `checkUrlSafety`

```ts
function checkUrlSafety(url: string, options?: SafeUrlOptions): UrlSafetyResult;
```

Checks the URL without DNS lookups:

- `invalid_url` — `new URL(url)` fails.
- `blocked_scheme` — the scheme is not in `allowedSchemes`.
- `blocked_host` — empty host, `localhost` or `*.localhost` (with or without a trailing dot), or an
  IP literal in a blocked range. IPv4 literals are also recognized in decimal and hex forms (for
  example `2130706433`, `0x7f000001`); octal and short forms (`0177.0.0.1`, `127.1`) are turned into
  dotted form by the URL parser. IPv6 literals are parsed, so non-canonical spellings such as
  `0:0:0:0:0:0:0:1` are classified like `::1`.

Blocked ranges:

- IPv4: `0.0.0.0/8`, `10.0.0.0/8`, `100.64.0.0/10`, `127.0.0.0/8`, `169.254.0.0/16`,
  `172.16.0.0/12`, `192.0.0.0/24`, `192.168.0.0/16`, `198.18.0.0/15`, and everything from
  `224.0.0.0` up (multicast, reserved, broadcast).
- IPv6: `::`, `::1`, `fe80::/10`, `fc00::/7`, `ff00::/8` (multicast), `2001:db8::/32`,
  `2001::/32` (Teredo), `100::/64`, `64:ff9b:1::/48`.
- IPv6 that embeds an IPv4 address in a blocked IPv4 range: IPv4-mapped `::ffff:a.b.c.d`,
  IPv4-compatible `::a.b.c.d`, IPv4-translated `::ffff:0:a.b.c.d`, NAT64 `64:ff9b::/96` and
  6to4 `2002::/16`. These pass when the embedded IPv4 address is public.

A public host name that resolves to a private address passes this check. Use
[`checkUrlSafetyAsync()`](#checkurlsafetyasync) with `resolve` to cover that case.

### `checkUrlSafetyAsync`

```ts
function checkUrlSafetyAsync(url: string, options?: SafeUrlAsyncOptions): Promise<UrlSafetyResult>;
```

Runs `checkUrlSafety()` first. If that check passes, `resolve` is given, and the host is a name (not an IP
literal), it resolves the host and returns `blocked_host` if any address is private. Errors from
`resolve` are not caught. The check happens before your fetch; the fetch itself resolves the name
again.

```ts
import { lookup } from 'node:dns/promises';

import { checkUrlSafetyAsync } from '@hideyukimori/nene2-framework';

const result = await checkUrlSafetyAsync('https://example.com/image.png', {
  resolve: async (host) => (await lookup(host, { all: true })).map((entry) => entry.address),
});
if (!result.safe) {
  console.warn('refused', result.reason);
}
```

### `assertSafeUrl`

```ts
function assertSafeUrl(url: string, options?: SafeUrlOptions, field?: string): void; // field default 'url'
```

Throws `ValidationException` (→ `422`) with message `` `${field} is not an allowed URL` `` and the
reason as the code when `checkUrlSafety()` fails. It does not resolve DNS.

### `isPrivateIp`

```ts
function isPrivateIp(ip: string): boolean;
```

`true` when `ip` is an IPv4 or IPv6 address in a blocked range listed above. Decimal, hex, octal
and short IPv4 forms (`2130706433`, `0x7f000001`, `0177.0.0.1`, `127.1`) are normalized first. Any
other string returns `false`.

### `normaliseIpv4`

```ts
function normaliseIpv4(host: string): string | null;
```

Converts an IPv4 address in dotted, decimal (`2130706433`) or hex (`0x7f000001`) form to dotted form.
Returns `null` for anything else.
