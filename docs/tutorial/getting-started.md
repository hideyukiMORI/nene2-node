# Getting started

By the end of this page you will have a new TypeScript project that runs a NENE2-compatible API server on Node.js, with a working `/health` endpoint and your first route.

The tutorial builds one sample project, a small "bookshelf" API, across five pages. Each page continues from the previous one.

## Prerequisites

- Node.js 24 (the package declares `"node": ">=24 <25"`)
- npm 11
- `curl` for trying the endpoints

Check your versions:

```bash
node -v
npm -v
```

## Create the project

The framework is published as an ES module, so the project must use `"type": "module"`.

```bash
mkdir my-api && cd my-api
npm init -y
npm pkg set type=module
npm install @hideyukimori/nene2-framework @hono/node-server
npm install -D typescript tsx @types/node
```

These pages were written against `@hideyukimori/nene2-framework` 0.3.1. Later pages use `parseJsonObjectBody()`, which needs 0.3.1 or newer; `npm ls @hideyukimori/nene2-framework` shows the version you have.

`@hono/node-server` provides `serve()`, which runs the app on Node's HTTP server. The framework does not re-export it, so you install it yourself.

`tsx` runs TypeScript directly, so there is no build step during development.

Add a `tsconfig.json` so your editor and `tsc` understand the project:

```json
{
  "compilerOptions": {
    "target": "ES2024",
    "module": "NodeNext",
    "moduleResolution": "NodeNext",
    "strict": true,
    "noUncheckedIndexedAccess": true,
    "skipLibCheck": true,
    "noEmit": true,
    "types": ["node"]
  },
  "include": ["src"]
}
```

With `"moduleResolution": "NodeNext"`, relative imports between your own files end in `.js` (for example `import { buildApp } from './app.js'`), even though the files on disk are `.ts`.

## A minimal server

Create `src/main.ts`:

```typescript
import { serve } from '@hono/node-server';
import { createApp, loadAppSettings } from '@hideyukimori/nene2-framework';

const { app } = await createApp({ settings: loadAppSettings() });

app.get('/hello', (c) => c.json({ message: 'Hello from NENE2' }));

serve({ fetch: app.fetch, port: 3000 }, (info) => {
  console.log(`Listening on http://localhost:${String(info.port)}`);
});
```

`createApp()` is async. It reads settings, opens the database when one is configured (page 3), and returns a [Hono](https://hono.dev/) app that already has the framework's middleware, error handling and system routes. You add your own routes to `app` with the usual Hono methods.

Start it:

```bash
npx tsx src/main.ts
```

```text
Listening on http://localhost:3000
```

## Try it

In another terminal:

```bash
curl -i http://localhost:3000/health
```

```text
HTTP/1.1 200 OK
content-security-policy: default-src 'self'
content-type: application/json; charset=utf-8
referrer-policy: no-referrer-when-downgrade
x-content-type-options: nosniff
x-frame-options: SAMEORIGIN
x-request-id: 99498720059a34672a958d25b1ac1935

{"status":"ok","service":"NENE2"}
```

The security headers and `x-request-id` come from the default middleware. Your own route works the same way:

```bash
curl http://localhost:3000/hello
```

```json
{ "message": "Hello from NENE2" }
```

A path that does not exist returns an [RFC 9457](https://www.rfc-editor.org/rfc/rfc9457) Problem Details body with `Content-Type: application/problem+json`:

```bash
curl http://localhost:3000/nope
```

```json
{
  "type": "https://nene2.dev/problems/not-found",
  "title": "Not Found",
  "status": 404,
  "detail": "The requested resource was not found.",
  "instance": "/nope"
}
```

Every error in this tutorial uses the same shape. See [API error responses](../development/api-error-responses.md) for the full policy.

The server also writes one JSON log line per request to standard output:

```json
{
  "event": "request.completed",
  "requestId": "e2f4b15d40f2f90ade2cb52fe1d40fe5",
  "method": "GET",
  "path": "/nope",
  "status": 404,
  "durationMs": 0.3
}
```

`/health` is excluded from the request log by default.

## What `createApp()` gives you

| Route / feature | Behavior                                                                     |
| --------------- | ---------------------------------------------------------------------------- |
| `GET /`         | Service name and status                                                      |
| `GET /health`   | `200` with `{"status":"ok"}`; `503` with `"degraded"` when a check fails     |
| Unknown paths   | `404` Problem Details                                                        |
| Uncaught errors | `500` Problem Details; no stack trace in the body                            |
| Middleware      | Request id, security headers, CORS, body size limit (1 MiB), request logging |
| `/examples/*`   | Reference routes, registered unless you turn them off (see below)            |

The middleware order is described in [Middleware pipeline](../development/middleware-pipeline.md).

## Configuration

`loadAppSettings()` reads environment variables once and returns a typed `AppSettings` object. The ones you will use in this tutorial:

| Variable                  | Default  | Used on |
| ------------------------- | -------- | ------- |
| `NENE2_NODE_APP_ENV`      | `local`  | here    |
| `NENE2_NODE_SERVICE_NAME` | `NENE2`  | here    |
| `NENE2_NODE_DATABASE_URL` | unset    | page 3  |
| `NENE2_LOCAL_JWT_SECRET`  | unset    | page 4  |
| `NENE2_NODE_OPENAPI_PATH` | see docs | page 5  |

The full list is in [Environment variables](../development/environment-variables.md).

Put the first two in a `.env` file:

```bash
NENE2_NODE_APP_ENV=local
NENE2_NODE_SERVICE_NAME=bookshelf
```

Then pass it to Node with `--env-file`:

```bash
npx tsx --env-file=.env src/main.ts
```

Now `/health` reports your service name:

```json
{ "status": "ok", "service": "bookshelf" }
```

Keep `.env` out of version control once it holds secrets.

::: warning The `/examples/*` routes
`NENE2_NODE_INCLUDE_EXAMPLES` defaults to `true` whenever `NENE2_NODE_APP_ENV` is not `production`. That registers reference routes such as `/examples/notes`. They are useful for reading the framework's own code, but you do not want them in your API. From the next page on, the tutorial passes `includeExamples: false` to `createApp()`.
:::

## npm scripts

Add scripts so you do not have to remember the flags:

```bash
npm pkg set scripts.dev="tsx watch --env-file=.env src/main.ts"
npm pkg set scripts.start="tsx --env-file=.env src/main.ts"
npm pkg set scripts.type-check="tsc --noEmit"
```

`npm run dev` restarts the server when a file changes. `npm run type-check` runs the TypeScript compiler without emitting files.

## Next

[Your first resource](first-resource.md): add a `/books` resource with a use case, a repository and validation.
