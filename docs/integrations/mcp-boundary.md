# MCP boundary (nene2-node)

## Scope

| Component      | Role                                                                              |
| -------------- | --------------------------------------------------------------------------------- |
| **NENE2**      | MCP catalog authoring, PHP `LocalMcpServer`, OpenAPI                              |
| **nene-mcp**   | PHP **stdio** MCP server (framework-agnostic)                                     |
| **nene2-node** | `FetchMcpHttpClient` — HTTP transport for calling API tools from Node automations |

nene2-node does **not** ship a stdio MCP server. Use [nene-mcp](https://github.com/hideyukiMORI/nene-mcp) or NENE2's PHP local server for IDE integration.

## Node HTTP client

`FetchMcpHttpClient` mirrors NENE2's `LocalMcpHttpClientInterface`:

- `get` / `post` / `put` / `patch` / `delete` against a base URL, each returning `{ status, body, headers }` (`body` is the raw text; non-2xx statuses are returned, not thrown)
- Optional Bearer token (`bearerToken`) or API key (`apiKey`, sent as `X-NENE2-API-Key` unless you set `apiKeyHeader`)
- `hasAuthentication()` — use it to gate write tools

The tool catalog JSON and the stdio protocol stay in NENE2 / nene-mcp; this package only provides the HTTP client.

## Testing

- Inject `fetchImpl` to test automations without a network (see the example below).
- Do not point integration tests at production URLs; use a local `createApp()` server.

## Security notes

- Treat MCP client credentials like API keys — keep them in environment variables only, never in fixtures.
- `hasAuthentication()` should gate write tools in automations.
- **SSRF:** validate `baseUrl` before `FetchMcpHttpClient` calls (`checkUrlSafety()` / `assertSafeUrl()`) — see [node-security-practices.md](../development/node-security-practices.md).
- Do not pass end-user-supplied URLs into the client without an allowlist.
- The request URL is built with `new URL(path, baseUrl)`. A `path` starting with `/` replaces any path in `baseUrl` (`http://host/api` + `/health` → `http://host/health`), and an absolute URL in `path` replaces the host entirely. Never build `path` from user input; to keep a base path, pass relative paths (`health`, not `/health`).

## Example

```typescript
import { FetchMcpHttpClient } from '@hideyukimori/nene2-framework';

const client = new FetchMcpHttpClient({
  bearerToken: process.env['API_TOKEN'], // your own variable holding a token for the API
});

const health = await client.get('http://localhost:3000', '/health');
if (health.status === 200) {
  console.log(JSON.parse(health.body));
}

// In tests, replace the network:
const offline = new FetchMcpHttpClient({
  fetchImpl: async () => new Response('{"status":"ok"}', { status: 200 }),
});
```
