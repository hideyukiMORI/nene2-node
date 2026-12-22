# Node security practices (framework application developers)

Node-specific guidance for applications built on `@hideyukimori/nene2-framework`.

## Cryptography

| Task               | Use                                                                                         |
| ------------------ | ------------------------------------------------------------------------------------------- |
| Secrets / tokens   | `crypto.randomBytes`, `crypto.randomUUID`                                                   |
| API key comparison | `crypto.timingSafeEqual` (the built-in `/machine/health` API-key check does this)           |
| JWT (production)   | IdP-backed verifier (`createJoseJwtVerifier`) — `LocalBearerTokenVerifier` is dev/test only |

Never use `Math.random()` for security-sensitive values.

## HTTP client (`fetch`)

`FetchMcpHttpClient` accepts an arbitrary `baseUrl` — **callers** must:

- Allowlist target hosts (no user-controlled URL passthrough).
- Use HTTPS in production.
- Avoid SSRF to metadata endpoints (`169.254.169.254`) and to `localhost` (unless intended). `checkUrlSafety()` / `assertSafeUrl()` reject private, loopback, link-local, shared (`100.64.0.0/10`), multicast and reserved targets, including IPv4 embedded in IPv6 (NAT64, 6to4, mapped); `checkUrlSafetyAsync()` can also check the resolved addresses.

## Logging

- Do not log `Authorization`, `X-NENE2-API-Key` (or any API key header), or JWT bodies.
- Request logging middleware logs method/path/status/duration/request id only — see [observability.md](observability.md).

## Input hardening

- Reject unknown JSON fields at the handler boundary when mass-assignment is a risk.
- `parsePaginationQuery` rejects `limit` above 100 (configurable with `maxLimit`) with a 422 — apply the same bound to new list endpoints.
- Avoid using `Object.assign` to copy raw `req` JSON into domain entities.

## Body size, auth prefixes and idempotency

- The body limit (`NENE2_NODE_REQUEST_MAX_BODY_BYTES`) applies to chunked bodies too: a body without `Content-Length` is counted as it is read and rejected with **413** once it exceeds the limit. In 0.3.1 and earlier, only `Content-Length` was checked, so put a proxy limit in front if you run that version.
- `bearerIncludePaths` entries match on path-segment boundaries: `/cart` protects `/cart` and `/cart/1`, not `/cartoons`. (0.3.1 and earlier: plain string prefix.)
- `idempotencyMiddleware` scopes stored responses to the caller (JWT `sub` by default, see [request-deduplication.md](../how-to/request-deduplication.md)). Mount it after the auth middleware — on a path under `bearerIncludePaths` — or every caller shares the anonymous scope. In 0.3.1 and earlier, records were not scoped, so use per-user keys there.

## Prototype pollution

Do not merge unvalidated user objects into prototypes or global objects. Prefer readonly DTOs and explicit field mapping.

## Environment leaks

- Read `process.env` once at startup into a typed settings object (as `loadAppSettings()` does) instead of reading it throughout your code.
- In tests, inject environment values with `loadAppSettings({ ... })`; never commit `.env`.
- Make sure your CI does not print secrets in logs.

## Throttle bypass

- Review `NENE2_NODE_THROTTLE_EXCLUDE_PATHS` — each entry (an exact path) skips rate limiting entirely.
- The default throttle key comes from the **first `X-Forwarded-For` entry**, which the client controls unless your proxy overwrites it. Without that header, every client shares one bucket (`ip:unknown`). Run the app behind a proxy that sets `X-Forwarded-For`, or pass your own `keyExtractor` to `throttleMiddleware`.
- For public deployments, prefer rate limits enforced at the edge proxy.

## Dependencies

Run `npm audit` before each release of your app and record why any finding you ignore is acceptable.

## References

- [integrations/mcp-boundary.md](../integrations/mcp-boundary.md)
- [throttle-storage-adapters.md](throttle-storage-adapters.md)
