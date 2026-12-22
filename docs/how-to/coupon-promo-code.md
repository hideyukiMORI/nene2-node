---
category: product
---

# Coupon / Promo Code System

Admin-controlled coupon system with per-user usage limits, expiry, and admin RBAC. Demonstrates role-gated endpoints, state-check ordering, and UNIQUE-constraint idempotency.

## Endpoints

| Method   | Path                  | Auth  |
| -------- | --------------------- | ----- |
| `POST`   | `/coupons`            | Admin |
| `GET`    | `/coupons/:code`      | Any   |
| `POST`   | `/coupons/:code/use`  | User  |
| `GET`    | `/coupons/:code/uses` | Admin |
| `DELETE` | `/coupons/:code`      | Admin |

## Schema

```sql
CREATE TABLE coupons (
  id           INTEGER PRIMARY KEY AUTOINCREMENT,
  code         TEXT    NOT NULL UNIQUE,
  discount_pct INTEGER NOT NULL CHECK (discount_pct >= 1 AND discount_pct <= 100),
  max_uses     INTEGER NOT NULL DEFAULT 0,  -- 0 = unlimited
  use_count    INTEGER NOT NULL DEFAULT 0,
  is_active    INTEGER NOT NULL DEFAULT 1,
  expires_at   TEXT,                        -- ISO-8601 or NULL
  created_by   TEXT    NOT NULL,            -- JWT sub
  created_at   TEXT    NOT NULL
);

CREATE TABLE coupon_uses (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  coupon_id  INTEGER NOT NULL REFERENCES coupons(id),
  user_id    TEXT    NOT NULL,  -- JWT sub
  used_at    TEXT    NOT NULL,
  UNIQUE (coupon_id, user_id)   -- one use per user per coupon
);
```

## Wiring: bearer paths and error handlers

`authClaims` is only set on paths listed in `bearerIncludePaths` (every method under the prefix then requires a valid token). The coupon errors below are your own classes, so register a handler for each — an unregistered error is answered with 500:

```ts
import {
  createApp,
  createProblemDetailsFactory,
  createSimpleDomainHandler,
  DomainError,
  loadAppSettings,
} from '@hideyukimori/nene2-framework';

class CouponAlreadyUsedError extends DomainError {
  constructor() {
    super('You have already used this coupon.');
    this.name = 'CouponAlreadyUsedError';
  }
}

class CouponUnavailableError extends DomainError {
  constructor(reason: string) {
    super(reason); // e.g. "Coupon is inactive." / "Coupon has expired."
    this.name = 'CouponUnavailableError';
  }
}

const settings = loadAppSettings();
const problems = createProblemDetailsFactory(settings.problemDetailsBaseUrl);

const { app, database } = await createApp({
  settings,
  bearerIncludePaths: ['/coupons'],
  domainHandlers: [
    createSimpleDomainHandler(problems, {
      ExceptionClass: CouponAlreadyUsedError,
      problemType: 'coupon-already-used',
      title: 'Coupon Already Used',
      status: 409,
      detailFromError: (error) => error.message,
    }),
    createSimpleDomainHandler(problems, {
      ExceptionClass: CouponUnavailableError,
      problemType: 'coupon-unavailable',
      title: 'Coupon Unavailable',
      status: 422,
      detailFromError: (error) => error.message,
    }),
  ],
});
```

## Admin RBAC via JWT claims

Extract the `role` claim from `authClaims` set by the bearer middleware:

```ts
import type { Context } from 'hono';
import { ResourceAccessDeniedError } from '@hideyukimori/nene2-framework';

function requireAdmin(c: Context): void {
  const claims = c.get('authClaims');
  if (claims?.['role'] !== 'admin') {
    throw new ResourceAccessDeniedError('coupon admin', c.req.path); // → 403 (default handler)
  }
}

// In handler
app.post('/coupons', async (c) => {
  requireAdmin(c);
  // ...
});
```

## State-check ordering for coupon use

Always check in this order to avoid leaking information and to fail fast:

```ts
// 1. Coupon exists?
const coupon = await repo.findByCode(code);
if (!coupon) throw new ResourceNotFoundError('coupon', code); // 404 (default handler)

// 2. Active?
if (!coupon.isActive) throw new CouponUnavailableError('Coupon is inactive.'); // 422

// 3. Expired?
if (coupon.expiresAt && coupon.expiresAt < utcNowIso()) {
  throw new CouponUnavailableError('Coupon has expired.'); // 422
}

// 4. Already used by this user?
const alreadyUsed = await repo.findUse(coupon.id, userId);
if (alreadyUsed) throw new CouponAlreadyUsedError(); // 409

// 5. Record the use and claim a slot atomically. The conditional UPDATE is the
//    usage-limit check: it matches 0 rows once the limit is reached, even when
//    several users redeem the last slot at the same time.
await runTransaction(transactionManager, async (conn) => {
  await conn.insert('INSERT INTO coupon_uses (coupon_id, user_id, used_at) VALUES (?, ?, ?)', [
    coupon.id,
    userId,
    utcNowIso(),
  ]);
  const claimed = await conn.execute(
    'UPDATE coupons SET use_count = use_count + 1 WHERE id = ? AND (max_uses = 0 OR use_count < max_uses)',
    [coupon.id],
  );
  if (claimed === 0) {
    throw new CouponUnavailableError('Coupon usage limit reached.'); // 422, rolls back the insert
  }
});
```

`runTransaction` rethrows `DomainError` subclasses unchanged after rolling back, so the handler registered for `CouponUnavailableError` still applies. Other errors are wrapped in `TransactionAbortedError` (422, with the generic reason `The transaction was rolled back.`). `transactionManager` is `database.transactionManager` from `createApp()`.

## Preventing user_id injection

Never accept `user_id` from the request body. Always read it from the JWT:

```ts
const userId = authSubFromContext(c.get('authClaims')); // from JWT sub — cannot be spoofed
```

## Idempotency via UNIQUE constraint

`UNIQUE (coupon_id, user_id)` prevents double use at the DB level even when the step-4 check races. If two requests from the same user pass step 4 together, the second `INSERT` fails; the framework classifies that as a UNIQUE violation and answers **409 Conflict** with its generic detail. To return the coupon-specific 409 instead, classify the error yourself around the transaction (`classifyDatabaseError` returns `'unique'`, `'foreign_key'` or `undefined`, and also looks at the wrapped `cause`):

```ts
import { classifyDatabaseError } from '@hideyukimori/nene2-framework';

try {
  await runTransaction(transactionManager, async (conn) => {
    /* insert + conditional update as above */
  });
} catch (err) {
  if (classifyDatabaseError(err) === 'unique') {
    throw new CouponAlreadyUsedError(); // 409
  }
  throw err;
}
```

## Framework features used

| Feature                       | Import                                                                  |
| ----------------------------- | ----------------------------------------------------------------------- |
| JWT sub (user ID)             | `authSubFromContext`                                                    |
| Role check                    | `c.get('authClaims')`                                                   |
| 403 / 404                     | `ResourceAccessDeniedError`, `ResourceNotFoundError` (default handlers) |
| Custom errors → 409 / 422     | `DomainError`, `createSimpleDomainHandler`                              |
| Atomic use + count increment  | `runTransaction`                                                        |
| UNIQUE violation → 409        | `classifyDatabaseError`                                                 |
| UTC timestamps + expiry check | `utcNowIso`                                                             |
