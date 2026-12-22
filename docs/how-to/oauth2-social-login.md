---
category: auth
---

# OAuth2 Social Login (Authorization Code Flow)

OAuth2 Authorization Code Flow for social login, with CSRF prevention (state parameter), authorization code replay prevention, and session management. Provider ID tokens are verified with `createJoseJwtVerifier` (requires the optional peer dependency `jose`: `npm install jose`).

## Endpoints

| Method | Path                   | Auth     |
| ------ | ---------------------- | -------- |
| `POST` | `/auth/oauth/start`    | None     |
| `POST` | `/auth/oauth/callback` | None     |
| `POST` | `/auth/logout`         | Required |
| `GET`  | `/me`                  | Required |

## Schema

```sql
CREATE TABLE users (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  provider   TEXT    NOT NULL,  -- "google", "github", etc.
  subject    TEXT    NOT NULL,  -- OAuth provider user ID
  name       TEXT    NOT NULL,
  email      TEXT,
  created_at TEXT    NOT NULL,
  UNIQUE (provider, subject)
);

CREATE TABLE oauth_states (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  state      TEXT    NOT NULL UNIQUE,
  created_at TEXT    NOT NULL,
  expires_at TEXT    NOT NULL,
  used_at    TEXT    -- NULL = unused, NOT NULL = consumed (cannot reuse)
);

CREATE TABLE sessions (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id    INTEGER NOT NULL REFERENCES users(id),
  token      TEXT    NOT NULL UNIQUE,
  created_at TEXT    NOT NULL,
  expires_at TEXT    NOT NULL,
  revoked_at TEXT    -- NULL = active, NOT NULL = logged out
);

CREATE TABLE used_oauth_codes (
  id      INTEGER PRIMARY KEY AUTOINCREMENT,
  code    TEXT    NOT NULL UNIQUE,
  used_at TEXT    NOT NULL
);
```

`oauth_states.used_at` and `used_oauth_codes` are the core of CSRF and replay-attack prevention.

## Flow

```
1. POST /auth/oauth/start
   → Generate random state, store in oauth_states (TTL 10 min)
   → Return { authorization_url: "https://provider.com/auth?state=...&..." }

2. User authorizes at provider → redirected to client with ?code=...&state=...

3. POST /auth/oauth/callback { code, state }
   → Validate state (exists, not expired, not used) → mark used_at
   → Record code in used_oauth_codes (replay prevention)
   → Exchange code for token at provider (fetch)
   → Extract user info (ID token or userinfo endpoint)
   → Upsert user (UNIQUE provider+subject)
   → Issue session token → return { token }
```

## CSRF prevention (state parameter)

Consume the state with a single conditional UPDATE. A separate SELECT followed by an UPDATE lets two concurrent callbacks both pass the check; the conditional UPDATE lets exactly one of them change the row.

```ts
import { randomBytes } from 'node:crypto';

import { ValidationException, utcNowIso } from '@hideyukimori/nene2-framework';

// POST /auth/oauth/start
const state = randomBytes(32).toString('hex');
await executor.insert('INSERT INTO oauth_states (state, created_at, expires_at) VALUES (?, ?, ?)', [
  state,
  utcNowIso(),
  new Date(Date.now() + 10 * 60 * 1000).toISOString(),
]);
const authUrl = buildAuthorizationUrl(state);
return c.json({ authorization_url: authUrl });

// POST /auth/oauth/callback
const now = utcNowIso();
const consumed = await executor.execute(
  'UPDATE oauth_states SET used_at = ? WHERE state = ? AND used_at IS NULL AND expires_at > ?',
  [now, body.state, now],
);
if (consumed !== 1) {
  // unknown, already used, or expired → 422
  throw ValidationException.single('state', 'Invalid or expired state', 'invalid_state');
}
```

`execute()` returns the number of affected rows, which is what makes this check work. The framework maps `ValidationException` to `422`. If you want `400` instead, throw your own `DomainError` subclass and register it with `createSimpleDomainHandler` in `createApp({ domainHandlers })` (see [Errors](../reference/errors.md)); an unregistered error class becomes a `500`.

## Authorization code replay prevention

```ts
import {
  ValidationException,
  classifyDatabaseError,
  utcNowIso,
} from '@hideyukimori/nene2-framework';

try {
  await executor.insert('INSERT INTO used_oauth_codes (code, used_at) VALUES (?, ?)', [
    body.code,
    utcNowIso(),
  ]);
} catch (err) {
  if (classifyDatabaseError(err) === 'unique') {
    throw ValidationException.single('code', 'Authorization code already used', 'code_reused');
  }
  throw err;
}
```

`classifyDatabaseError()` returns `'unique'`, `'foreign_key'` or `undefined`.

## ID token verification

`createJoseJwtVerifier` checks the signature against the provider's JWKS and validates `iss` and `aud`. Build the verifier once at startup. It throws `TokenVerificationException` for an invalid token; the framework does not map that exception to a status when you call `verify()` yourself, so catch it; otherwise it becomes a `500`.

```ts
import { ValidationException, createJoseJwtVerifier } from '@hideyukimori/nene2-framework';

const googleIdTokenVerifier = await createJoseJwtVerifier({
  jwksUri: 'https://www.googleapis.com/oauth2/v3/certs',
  issuer: 'https://accounts.google.com',
  audience: GOOGLE_CLIENT_ID,
});

async function verifyIdToken(idToken: string) {
  let payload: Readonly<Record<string, unknown>>;
  try {
    payload = await googleIdTokenVerifier.verify(idToken);
  } catch {
    throw ValidationException.single('id_token', 'Invalid ID token', 'invalid_token');
  }
  const subject = payload['sub'];
  if (typeof subject !== 'string' || subject === '') {
    throw ValidationException.single('id_token', 'ID token has no subject', 'invalid_token');
  }
  return {
    subject,
    email: typeof payload['email'] === 'string' ? payload['email'] : undefined,
    name: typeof payload['name'] === 'string' ? payload['name'] : subject,
  };
}
```

## Upsert user (find-or-create)

```ts
const existing = await executor.fetchOne(
  'SELECT id FROM users WHERE provider = ? AND subject = ?',
  [provider, subject],
);

// insert() returns the new id. execute() returns the affected-row count
// (always 1 here), which would issue every new user a session for user 1.
const userId =
  existing !== undefined
    ? Number(existing['id'])
    : await executor.insert(
        'INSERT INTO users (provider, subject, name, email, created_at) VALUES (?, ?, ?, ?, ?)',
        [provider, subject, name, email ?? null, utcNowIso()],
      );
```

Two concurrent first logins for the same account can both miss the SELECT; the second INSERT then violates `UNIQUE (provider, subject)` and the framework responds with `409 Conflict`.

## Session token

```ts
const token = randomBytes(32).toString('hex');
const expiresAt = new Date(Date.now() + 30 * 24 * 60 * 60 * 1000).toISOString(); // 30 days

await executor.insert(
  'INSERT INTO sessions (user_id, token, created_at, expires_at) VALUES (?, ?, ?, ?)',
  [userId, token, utcNowIso(), expiresAt],
);

return c.json({ token });
```

## Security checklist

| Check                      | Pattern                                                                                |
| -------------------------- | -------------------------------------------------------------------------------------- |
| CSRF                       | state parameter: generate → store → verify → consume                                   |
| Code replay                | `UNIQUE code` in `used_oauth_codes`                                                    |
| State replay               | `used_at IS NULL` check + mark on use                                                  |
| State expiry               | TTL 10 min; checked in the same UPDATE that consumes the state                         |
| Provider user ID injection | Never trust `user_id` from the callback body; use only the `sub` claim of the ID token |
| Session revocation         | `revoked_at IS NULL` check on every authenticated request                              |

## Framework features used

| Feature               | Import                  |
| --------------------- | ----------------------- |
| ID token verification | `createJoseJwtVerifier` |
| UNIQUE violation      | `classifyDatabaseError` |
| UTC timestamps        | `utcNowIso`             |
| Validation            | `ValidationException`   |
