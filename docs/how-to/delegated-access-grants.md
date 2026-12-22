---
category: auth
---

# Delegated Access Grants

Time-limited, revocable, scoped access delegation: a grantor gives a grantee access to a named resource. Grants are multi-party and managed by a state machine (`active → revoked`), with expiry computed at query time.

## Schema

```sql
CREATE TABLE grants (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  grantor_id TEXT    NOT NULL,  -- JWT sub
  grantee_id TEXT    NOT NULL,  -- JWT sub
  resource   TEXT    NOT NULL,  -- opaque resource identifier
  scope      TEXT    NOT NULL DEFAULT 'read'
               CHECK (scope IN ('read', 'write', 'admin')),
  expires_at TEXT    NOT NULL,
  revoked_at TEXT,              -- NULL = active, NOT NULL = revoked
  used_count INTEGER NOT NULL DEFAULT 0,
  created_at TEXT    NOT NULL,
  UNIQUE (grantor_id, grantee_id, resource),
  CHECK (grantor_id != grantee_id)  -- no self-grants
);
```

`CHECK (grantor_id != grantee_id)` ensures at the DB level that the grantor and the grantee are different users.

## Endpoints

| Method | Path                 | Auth     |
| ------ | -------------------- | -------- |
| `POST` | `/grants`            | Required |
| `GET`  | `/grants`            | Required |
| `GET`  | `/grants/:id`        | Grantor  |
| `POST` | `/grants/:id/revoke` | Grantor  |
| `POST` | `/grants/check`      | Grantee  |

## Wiring

All routes read the caller's JWT `sub` via `authSubFromContext(c.get('authClaims'))`, so the prefix must be covered by the bearer middleware. `GrantAlreadyRevokedError` is an application error and needs a handler; `ResourceNotFoundError` is handled by default:

```ts
import {
  createApp,
  createProblemDetailsFactory,
  createSimpleDomainHandler,
  DomainError,
  loadAppSettings,
} from '@hideyukimori/nene2-framework';

class GrantAlreadyRevokedError extends DomainError {
  constructor(readonly grantId: number) {
    super(`Grant ${String(grantId)} is already revoked.`);
    this.name = 'GrantAlreadyRevokedError';
  }
}

const settings = loadAppSettings();
const problems = createProblemDetailsFactory(settings.problemDetailsBaseUrl);

const { app, database } = await createApp({
  settings,
  bearerIncludePaths: ['/grants'],
  domainHandlers: [
    createSimpleDomainHandler(problems, {
      ExceptionClass: GrantAlreadyRevokedError,
      problemType: 'grant-already-revoked',
      title: 'Grant Already Revoked',
      status: 409,
      detailFromError: (error) => error.message,
    }),
  ],
});
```

## Create grant

```ts
async create(grantorId: string, granteeId: string, resource: string, scope: string, expiresAtInput: string): Promise<Grant> {
  if (grantorId === granteeId) {
    throw new ValidationException([
      new ValidationError('grantee_id', 'cannot grant access to yourself', 'invalid_value'),
    ]);
  }
  // Normalise to utcNowIso()'s format so string comparisons order correctly
  let expiresAt: string;
  try {
    expiresAt = formatUtcIsoTimestamp(parseUtcIsoTimestamp(expiresAtInput));
  } catch {
    throw ValidationException.single('expires_at', 'expires_at must be an ISO-8601 timestamp with an offset', 'invalid_format');
  }
  if (expiresAt <= utcNowIso()) {
    throw new ValidationException([
      new ValidationError('expires_at', 'expires_at must be in the future', 'invalid_value'),
    ]);
  }

  // insert() returns the new row id (execute() would return the affected-row count)
  const id = await executor.insert(
    'INSERT INTO grants (grantor_id, grantee_id, resource, scope, expires_at, created_at) VALUES (?, ?, ?, ?, ?, ?)',
    [grantorId, granteeId, resource, scope, expiresAt, utcNowIso()],
  );
  return { id, grantorId, granteeId, resource, scope, expiresAt, revokedAt: null, usedCount: 0 };
}
```

A second grant for the same `(grantor_id, grantee_id, resource)` violates the UNIQUE constraint; the framework's error handler classifies it with `classifyDatabaseError` and answers **409 Conflict**. To return your own problem type instead, catch the error and test `classifyDatabaseError(err) === 'unique'` (the function returns `'unique'`, `'foreign_key'` or `undefined`).

## Effective status (computed)

Status is computed from `revoked_at` and `expires_at` — not stored:

```ts
function grantStatus(grant: {
  revokedAt: string | null;
  expiresAt: string;
}): 'active' | 'revoked' | 'expired' {
  if (grant.revokedAt !== null) return 'revoked';
  if (grant.expiresAt < utcNowIso()) return 'expired';
  return 'active';
}
```

## Revoke

```ts
async revoke(id: number, requesterId: string): Promise<void> {
  const grant = await repo.findById(id);
  if (!grant || grant.grantorId !== requesterId) throw new ResourceNotFoundError('grant', id); // 404 — IDOR safe

  if (grant.revokedAt !== null) throw new GrantAlreadyRevokedError(id); // 409
  if (grant.expiresAt < utcNowIso()) {
    throw ValidationException.single('id', 'grant has already expired', 'grant_expired'); // 422
  }

  // `revoked_at IS NULL` makes a concurrent second revoke match 0 rows
  const affected = await executor.execute(
    'UPDATE grants SET revoked_at = ? WHERE id = ? AND revoked_at IS NULL',
    [utcNowIso(), id],
  );
  if (affected === 0) throw new GrantAlreadyRevokedError(id);
}
```

IDOR: returning 404 (not 403) when the requester is not the grantor hides the grant's existence.

## Check access

```ts
async check(granteeId: string, resource: string, scope: string): Promise<boolean> {
  const grant = await executor.fetchOne(
    `SELECT * FROM grants
     WHERE grantee_id = ? AND resource = ? AND scope = ?
       AND revoked_at IS NULL AND expires_at > ?`,
    [granteeId, resource, scope, utcNowIso()],
  );
  if (!grant) return false;

  // Record usage
  await executor.execute('UPDATE grants SET used_count = used_count + 1 WHERE id = ?', [Number(grant['id'])]);
  return true;
}
```

## Security checklist

| Check           | Pattern                                                                 |
| --------------- | ----------------------------------------------------------------------- |
| Self-grant      | `CHECK (grantor_id != grantee_id)` at DB level + application validation |
| Expired grant   | `expires_at > utcNowIso()` in every access check                        |
| IDOR            | 404 for non-grantor access (not 403)                                    |
| Duplicate grant | `UNIQUE (grantor_id, grantee_id, resource)` → automatic 409             |

## Framework features used

| Feature                | Import                                                       |
| ---------------------- | ------------------------------------------------------------ |
| JWT sub                | `authSubFromContext`                                         |
| UNIQUE violation → 409 | automatic (`classifyDatabaseError`)                          |
| Custom error → 409     | `DomainError`, `createSimpleDomainHandler`                   |
| 404                    | `ResourceNotFoundError`                                      |
| UTC timestamps         | `utcNowIso`, `parseUtcIsoTimestamp`, `formatUtcIsoTimestamp` |
| Validation             | `ValidationException`, `ValidationError`                     |
