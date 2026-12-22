---
category: getting-started
---

# Quickstart — new Node API project

Install `@hideyukimori/nene2-framework` when you **build and run** a NENE2-compatible API server on Node.js. If you only **call** an existing API, use [nene2-js](https://github.com/hideyukiMORI/nene2-js) instead.

## Prerequisites

- Node.js **24** (the package declares `node >=24 <25`)
- npm **11** (`npm >=11 <12`)

## Steps

```bash
mkdir my-api && cd my-api
npm init -y
npm pkg set type=module
npm install @hideyukimori/nene2-framework @hono/node-server
npm install -D typescript tsx @types/node
```

`@hono/node-server` is required to call `serve()` — it is not re-exported from the framework package.

## Minimal server (`src/main.ts`)

```typescript
import { serve } from '@hono/node-server';
import { createApp, loadAppSettings } from '@hideyukimori/nene2-framework';

const { app } = await createApp({ settings: loadAppSettings() });

app.get('/hello', (c) => c.json({ message: 'ok' }));

serve({ fetch: app.fetch, port: 3000 }, (info) => {
  console.log(`http://localhost:${String(info.port)}`);
});
```

```bash
npx tsx src/main.ts
curl -s http://localhost:3000/health
```

## Environment

`loadAppSettings()` reads `process.env`; the framework does not load `.env` files, so export the variables in your shell or process manager (or use `node --env-file=.env`). The full list is in [environment-variables.md](../development/environment-variables.md). Example:

```bash
NENE2_NODE_APP_ENV=local
# No database is used unless NENE2_NODE_DATABASE_URL is set. SQLite:
# NENE2_NODE_DATABASE_URL=file:./var/app.sqlite
# MySQL: mysql://user:pass@localhost:3306/dbname
# PostgreSQL: postgresql://user:pass@localhost:5432/dbname
```

The listen port is whatever you pass to `serve()`; `createApp()` does not read a port variable.

`createApp()` is **async** — when `NENE2_NODE_DATABASE_URL` is set it connects to the database, creates the example `notes` and `tags` tables if they do not exist (this happens even when the example routes are disabled), and registers the database health check.

**Example routes:** `/examples/notes` and `/examples/tags` require a Bearer JWT and scope rows to the JWT `sub` when examples are enabled. Examples are **enabled by default** unless `NENE2_NODE_APP_ENV=production`; turn them off explicitly with `NENE2_NODE_INCLUDE_EXAMPLES=false` or `createApp({ includeExamples: false })` in any deployed environment — see [production-deployment.md](../development/production-deployment.md).

**App-owned tables:** reuse the same pool via `nene2.database.queryExecutor` (do not call `createDatabaseRuntime()` again with the same URL):

```typescript
const settings = loadAppSettings();
const nene2 = await createApp({ settings });
const executor = nene2.database?.queryExecutor;
// run your DDL / repositories, then mount routes on nene2.app
await nene2.database?.transactionManager?.transactional(async (tx) => {
  // multi-statement business write (MySQL / SQLite / PostgreSQL)
});
await nene2.shutdown?.();
```

**Bearer on business routes:** pass extra path prefixes:

```typescript
const nene2 = await createApp({
  settings,
  bearerIncludePaths: ['/orders'],
});
```

**Production schema:** use your own migration tool for business tables — see [database-migrations.md](../development/database-migrations.md). The example bootstrap is not a migrator.

## References

- [environment-variables.md](../development/environment-variables.md)
- [composition-root.md](../development/composition-root.md)
- [production-deployment.md](../development/production-deployment.md)
