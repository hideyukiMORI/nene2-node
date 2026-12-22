# Read replica URL

Set **`NENE2_NODE_DATABASE_READ_URL`** alongside **`NENE2_NODE_DATABASE_URL`** to expose a second pool on `Nene2App.database.readExecutor`.

## Behaviour

| Backend    | `readExecutor` when read URL set                                                 |
| ---------- | -------------------------------------------------------------------------------- |
| MySQL      | Separate pool (must be `mysql://…`; size from `NENE2_MYSQL_POOL_MAX`)            |
| PostgreSQL | Separate pool (`NENE2_POSTGRES_READ_POOL_MAX` optional)                          |
| SQLite     | Same handle as `queryExecutor` — the read URL value is ignored (no real replica) |

Use `database.queryExecutor` for writes and transactions; route read-only queries to `database.readExecutor` in app repositories:

```typescript
import { createApp } from '@hideyukimori/nene2-framework';

const { database } = await createApp();
const reader = database?.readExecutor ?? database?.queryExecutor;
const rows = await reader?.fetchAll('SELECT id, name FROM products ORDER BY id LIMIT ?', [20]);
```

## Friction

- The framework does not auto-route — apps must choose an executor per query.
- Replication lag is yours to handle: read-your-own-writes flows should read from `queryExecutor`.
- A backend mismatch between the primary URL and the read URL throws at boot.
- The read pool is not covered by the `database` health check (it probes the primary only).
