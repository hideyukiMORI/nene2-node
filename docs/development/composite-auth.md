# Composite authentication patterns

nene2-node ships separate authentication pieces; `createApp()` wires each one to its own set of paths rather than mixing schemes in one middleware.

## Patterns

| Pattern          | Routes                                                                    | Mechanism                                                                                                |
| ---------------- | ------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------- |
| Public           | `/`, `/health`, `/examples/ping`, anything not listed below               | No auth middleware applies                                                                               |
| Bearer           | `/examples/protected`, `/examples/notes`, `/examples/tags`, your prefixes | `bearerTokenMiddleware`; add your own path prefixes with `createApp({ bearerIncludePaths })`             |
| API key          | `/machine/health` only                                                    | Built-in API-key check: header `X-NENE2-API-Key` compared with `NENE2_MACHINE_API_KEY` / `machineApiKey` |
| OR / AND schemes | Custom                                                                    | Your own middleware or gateway rules                                                                     |

When `includeExamples` is `false` (production default), example routes are not registered. The list and mutate operations for notes and tags scope rows to the JWT `sub` (BOLA mitigation — see [resource-ownership.md](resource-ownership.md)).

Things to know:

- `bearerIncludePaths` entries are **path prefixes matched on segment boundaries**: `/orders` covers `/orders` and `/orders/42`, but not `/orders-archive` (0.3.1 and earlier matched any string prefix, so `/orders` also covered `/orders-archive`; list such paths explicitly if you relied on that). A route that reads `c.get('authClaims')` must be under one of them; otherwise the middleware never runs and `authClaims` is `undefined`.
- If a request hits a Bearer path and no verifier is configured (no `tokenVerifier` option and no `NENE2_LOCAL_JWT_SECRET`), the response is **401** with the detail `Bearer token authentication is required but not configured.`
- Mount `idempotencyMiddleware` on routes under these prefixes: its default cache scope is the JWT `sub` the bearer middleware sets, so two users sending the same `Idempotency-Key` never see each other's responses (see [Request deduplication](../how-to/request-deduplication.md)).
- The API-key middleware is internal: it protects exactly `/machine/health` and is not exported. To protect your own routes with an API key, write a small middleware of your own (compare with `crypto.timingSafeEqual`).

## Custom apps

```typescript
import { createApp, createJoseJwtVerifier } from '@hideyukimori/nene2-framework';

const { app } = await createApp({
  tokenVerifier: await createJoseJwtVerifier({
    jwksUri: 'https://idp.example.com/.well-known/jwks.json',
    issuer: 'https://idp.example.com/',
    audience: 'my-api',
  }),
  machineApiKey: process.env['MACHINE_API_KEY'],
  bearerIncludePaths: ['/orders'],
});
```

Avoid accepting "API key OR Bearer" on the same path inside one middleware: keeping each scheme on its own paths makes it obvious which credential a route expects.

## References

- [composition-root.md](composition-root.md)
- [node-security-practices.md](node-security-practices.md)
