# Composite authentication patterns

nene2-node ships separate authentication pieces; `createApp()` wires each one to its own set of paths rather than mixing schemes in one middleware.

## Patterns

| Pattern          | Routes                                                                    | Mechanism                                                                                                |
| ---------------- | ------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------- |
| Public           | `/`, `/health`, `/examples/ping`, anything not listed below               | No auth middleware match                                                                                 |
| Bearer           | `/examples/protected`, `/examples/notes`, `/examples/tags`, your prefixes | `bearerTokenMiddleware`; add your own path prefixes with `createApp({ bearerIncludePaths })`             |
| API key          | `/machine/health` only                                                    | Built-in API-key check: header `X-NENE2-API-Key` compared with `NENE2_MACHINE_API_KEY` / `machineApiKey` |
| OR / AND schemes | Custom                                                                    | Your own middleware or gateway rules                                                                     |

When `includeExamples` is `false` (production default), example routes are not registered. Notes/tags list and mutate operations scope rows to JWT `sub` (BOLA mitigation — see [resource-ownership.md](resource-ownership.md)).

Things to know:

- `bearerIncludePaths` entries are **prefixes** (`/orders` also covers `/orders/42` and `/orders-archive`). A route that reads `c.get('authClaims')` must be under one of them; otherwise the middleware never runs and `authClaims` is `undefined`.
- If a request hits a Bearer path and no verifier is configured (no `tokenVerifier` option and no `NENE2_LOCAL_JWT_SECRET`), the answer is **401** with detail `Bearer token authentication is required but not configured.`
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
