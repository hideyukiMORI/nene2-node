# Middleware and Security Baseline Policy

HTTP cross-cutting behavior is explicit middleware with documented order. Adapted from NENE2 `docs/development/middleware-security.md`.

## Default pipeline order

Document and preserve this order in `createApp()` (`middleware-pipeline.md`):

```text
1. Error handling (outermost — converts failures to Problem Details)
2. Request id
3. Security headers
4. CORS
5. Request size limit
6. Authentication / authorization
7. Routing / handler dispatch
```

Route-specific body validation stays in **handlers**, not global middleware (see `request-validation.md`).

## Request ID

- Header: `X-Request-Id`
- Accept safe incoming value when configured; generate UUID v4 when missing.
- Attach to response and structured logs via `requestLoggingMiddleware`.

## Security headers (baseline)

At minimum:

- `X-Content-Type-Options: nosniff`
- `X-Frame-Options: DENY` or `SAMEORIGIN` (document choice in ADR)
- `Referrer-Policy: no-referrer` or `strict-origin-when-cross-origin`
- Conservative `Content-Security-Policy` for JSON APIs (often minimal)

## CORS

- Allowed origins from typed config — **no** `*` in production.
- Development origins must still be explicit lists in config (parity with nene2-python).
- `NENE2_NODE_CORS_ALLOW_CREDENTIALS=true` only with explicit origins (never `*`); browsers reject credential responses with wildcard origins.

## Request size

- Default body limit **1 MiB** unless OpenAPI documents otherwise.
- Reject oversized bodies with Problem Details before handler runs. The built-in limit checks `Content-Length` and counts the bytes of a chunked body; 0.3.1 and earlier checked `Content-Length` only.

## Authentication extension points

- **Bearer JWT** — `bearerTokenMiddleware` with default `includePaths`: `/examples/protected`, `/examples/notes`, `/examples/tags` (when examples enabled). `includePaths` entries match on path-segment boundaries (`/cart` does not cover `/cartoons`). Options also support `excludePaths` (exact paths) when `includePaths` is empty. Requires `NENE2_LOCAL_JWT_SECRET` (dev) or `createJoseJwtVerifier` (production). Verifier: `LocalBearerTokenVerifier` (HS256) or async JWKS.
- **API key** — `apiKeyAuthMiddleware` on `/machine/health`. Requires `NENE2_MACHINE_API_KEY` header `X-Api-Key`.
- Composite auth: public vs Bearer vs API key routes — see `composite-auth.md`.

Example routes `/examples/notes` and `/examples/tags` require **Bearer JWT** when `includeExamples` is enabled (v0.1.19+). List queries are scoped to JWT `sub`; cross-user access returns **403**. Disable example routes in production via `NENE2_NODE_INCLUDE_EXAMPLES=false` or `createApp({ includeExamples: false })`.

## Rate limiting

- In-memory store acceptable for dev/tests.
- Document that production should use Redis or edge proxy (parity with NENE2 throttle docs).

## References

- NENE2: `../NENE2/docs/development/middleware-security.md`
- Security prohibitions: `security-policy.md`
- Self-review: `../review/middleware-security.md`
