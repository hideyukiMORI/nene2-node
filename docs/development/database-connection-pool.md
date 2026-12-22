# Database connection pools (MySQL / PostgreSQL)

Framework pools are created inside `createDatabaseRuntime()` and `createApp()` when `NENE2_NODE_DATABASE_URL` uses `mysql://` or `postgresql://` / `postgres://`.

## Defaults

| Backend                 | Driver   | Default max connections | Env override                                                             |
| ----------------------- | -------- | ----------------------- | ------------------------------------------------------------------------ |
| MySQL                   | `mysql2` | 10 (`connectionLimit`)  | `NENE2_MYSQL_POOL_MAX` (also used for the read-replica pool)             |
| PostgreSQL              | `pg`     | 10 (`max`)              | `NENE2_POSTGRES_POOL_MAX`                                                |
| PostgreSQL read replica | `pg`     | same as primary         | `NENE2_POSTGRES_READ_POOL_MAX` (falls back to `NENE2_POSTGRES_POOL_MAX`) |

Invalid or empty env values fall back to the defaults above. Values must be integers ≥ 1.

These variables are read from `process.env` when the pool is created, not through `loadAppSettings()` — passing `createApp({ settings })` does not change them.

## One pool per process

`createApp()` opens **one** pool for the example note/tag repositories and the database health check. Business apps should do one of the following:

1. Call **`await createApp()`** (preferred) and use `nene2.database.queryExecutor` for custom repositories, **or**
2. Call `createDatabaseRuntime(url)` once and pass its `executor` to your own repositories, **without** setting `NENE2_NODE_DATABASE_URL` (advanced).

```typescript
import { createApp } from '@hideyukimori/nene2-framework';

const nene2 = await createApp();
const executor = nene2.database?.queryExecutor; // undefined when no DB URL is set
```

Opening two pools against the same URL (e.g. `createDatabaseRuntime` + `createApp` with the same env) wastes connections and can complicate shutdown — avoid it.

## Serverless and small containers

- Size `NENE2_*_POOL_MAX` to **(expected concurrent requests per instance) + some headroom**, not “as high as possible”.
- In serverless, prefer **one connection per invocation** or an external pooler (PgBouncer, RDS Proxy) — the framework does not manage the pool lifecycle per request; it only provides `shutdown()`.
- Call `await nene2.shutdown?.()` on process exit (SIGTERM) so pools close cleanly, or use `registerProcessShutdown(nene2.shutdown)`.

## SQLite

`:memory:` and `file:` URLs use a single `node:sqlite` handle — no pool env vars apply.

## References

- [database-read-replica.md](database-read-replica.md)
- [database-migrations.md](database-migrations.md)
