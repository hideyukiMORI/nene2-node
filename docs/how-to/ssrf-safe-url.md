---
category: security
---

# How-to: SSRF-safe URL validation

When the server fetches a user-supplied URL (URL shortener, webhook target,
"import from URL"), an attacker can point it at internal infrastructure
(`169.254.169.254`, `127.0.0.1`, RFC 1918). `checkUrlSafety` rejects such URLs.

## Usage

```ts
import { assertSafeUrl, checkUrlSafety, parseJsonObjectBody } from '@hideyukimori/nene2-framework';

app.post('/links', async (c) => {
  const body = await parseJsonObjectBody(c.req.raw);
  const originalUrl = typeof body['original_url'] === 'string' ? body['original_url'] : '';
  assertSafeUrl(originalUrl, {}, 'original_url'); // throws ValidationException → 422 if unsafe
  // … safe to store / fetch
});

// or branch on the result
const { safe, reason } = checkUrlSafety(url); // reason: invalid_url | blocked_scheme | blocked_host
```

## What is blocked

| Category                            | Examples                                                                                                                                                     |
| ----------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Non-http(s) schemes                 | `javascript:`, `file:`, `ftp:`, `data:`                                                                                                                      |
| Loopback / localhost                | `127.0.0.1`, `localhost`, `*.localhost`, also with a trailing dot (`localhost.`)                                                                             |
| RFC 1918 private                    | `10.0.0.1`, `192.168.1.1`, `172.16–31.x.x`                                                                                                                   |
| Link-local / metadata / unspecified | `169.254.169.254` (cloud metadata), `0.0.0.0`                                                                                                                |
| Shared and special IPv4             | `100.64.0.0/10` (CGNAT), `192.0.0.0/24`, `198.18.0.0/15`                                                                                                     |
| Multicast / reserved IPv4           | everything from `224.0.0.0` up, including `255.255.255.255`                                                                                                  |
| Obfuscated IPv4                     | `2130706433` (decimal), `0x7f000001` (hex), `0177.0.0.1` (octal), `127.1` → 127.0.0.1                                                                        |
| IPv6 private and special            | `[::1]`, `[fe80::1]`, `[fc00::1]`, `[ff02::1]` (multicast), `[2001:db8::1]` (documentation), `[100::1]` (discard)                                            |
| IPv4 embedded in IPv6               | `[::ffff:127.0.0.1]`, `[::127.0.0.1]`, `[::ffff:0:127.0.0.1]`, NAT64 `[64:ff9b::7f00:1]`, 6to4 `[2002:7f00:1::]` — blocked when the embedded IPv4 is blocked |
| Tunnel and local prefixes           | Teredo `2001::/32`, local-use NAT64 `64:ff9b:1::/48`                                                                                                         |

IPv6 literals are parsed, not matched as text, so non-canonical spellings such
as `[0:0:0:0:0:0:0:1]` are classified the same as `[::1]`.

Public hosts/IPs (`https://example.com`, `https://8.8.8.8`,
`[2606:4700:4700::1111]`) pass, and so do NAT64 and 6to4 addresses that embed a
public IPv4 (`[64:ff9b::808:808]`).

## DNS rebinding

`checkUrlSafety` is **structural** — it does not resolve DNS, so a public
hostname that resolves to a private IP still passes. To catch that case, use the async
variant with a resolver:

```ts
import { checkUrlSafetyAsync } from '@hideyukimori/nene2-framework';
import { lookup } from 'node:dns/promises';

const { safe } = await checkUrlSafetyAsync(url, {
  resolve: async (host) => (await lookup(host, { all: true })).map((a) => a.address),
});
```

An error thrown by the `resolve` hook (for example `ENOTFOUND` for an unknown
host) propagates out of `checkUrlSafetyAsync`; catch it and treat the URL as
unsafe, or the request ends in a `500`.

> Even with resolution, full SSRF safety requires pinning the resolved IP for the
> actual connection (resolve-then-connect can race). Treat this as defence in
> depth, not a sole control.

## Custom schemes

```ts
checkUrlSafety('wss://example.com', { allowedSchemes: ['ws', 'wss'] }); // { safe: true }
```

## Related helpers for a URL shortener

| Concern               | Helper                                                  |
| --------------------- | ------------------------------------------------------- |
| Slug validation       | `validateTextField` (length) + an allowlist regex/check |
| Mass assignment       | `applyMergePatch` `allowed` / `immutable`               |
| ISO 8601 `expires_at` | `parseUtcIsoTimestamp` / UTC timestamp helpers          |
| Limit parsing         | `parsePaginationQuery` (ReDoS-safe)                     |

## What NOT to do

| Anti-pattern                          | Risk                                                     |
| ------------------------------------- | -------------------------------------------------------- |
| Allowlist by string prefix on the URL | `http://trusted.example@127.0.0.1` and encoding bypasses |
| Block only dotted IPs                 | Decimal/hex/IPv6-mapped forms slip through               |
| Forget `169.254.169.254`              | Cloud metadata credential theft                          |
| Resolve but connect by hostname again | DNS rebinding between check and fetch                    |
| Allow `file:`/`ftp:` schemes          | Local file read / protocol smuggling                     |
