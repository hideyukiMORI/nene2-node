---
category: security
---

# How-to: dynamic sort/filter with ORDER BY injection prevention

`ORDER BY` clauses **cannot** use parameterized bind values — the column name is
interpolated directly into SQL. So a sortable list endpoint must validate the
column and direction against a strict **allowlist** before interpolation.
`parseSortQuery` does exactly this.

## Endpoint

```
GET /articles?sort=created_at&order=desc&status=published&limit=20
```

| Param    | Allowed                               | Default      |
| -------- | ------------------------------------- | ------------ |
| `sort`   | `id`, `title`, `status`, `created_at` | `created_at` |
| `order`  | `asc`, `desc`                         | `desc`       |
| `status` | `draft`, `published`, `archived`      | (all)        |
| `limit`  | 1–100                                 | 20           |

## Usage

```ts
import {
  parsePaginationQuery,
  parseSortQuery,
  ValidationException,
} from '@hideyukimori/nene2-framework';

const STATUSES = ['draft', 'published', 'archived'];

app.get('/articles', async (c) => {
  const { searchParams } = new URL(c.req.url);

  const { column, order } = parseSortQuery(searchParams, {
    columns: ['id', 'title', 'status', 'created_at'],
    defaultColumn: 'created_at', // must be in columns
    // defaultOrder: 'desc'      // optional
  });
  const { limit, offset } = parsePaginationQuery(searchParams);

  const status = searchParams.get('status');
  if (status !== null && !STATUSES.includes(status)) {
    throw ValidationException.single(
      'status',
      `status must be one of: ${STATUSES.join(', ')}.`,
      'invalid_value',
    );
  }

  // column & order come from the allowlist → safe to interpolate.
  // WHERE values still use ? placeholders.
  const where = status !== null ? 'WHERE status = ?' : '';
  const params = status !== null ? [status, limit, offset] : [limit, offset];
  const items = await executor.fetchAll(
    `SELECT * FROM articles ${where} ORDER BY ${column} ${order} LIMIT ? OFFSET ?`,
    params,
  );
  return c.json({ items });
});
```

`parseSortQuery` throws `ValidationException` (→ 422) when `sort` or `order` is
present but not in the allowlist (both checks are case-sensitive, so `order=DESC`
is rejected too). A `defaultColumn` that is not in `columns` is a programming
error and throws a plain `Error`. `createApp`'s error handler renders the `ValidationException` as a
`validation-failed` Problem Details response automatically.

## Why allowlist, not regex

```ts
columns.includes(sort); // ✅ O(n), case-sensitive, no backtracking
```

- **`Array.includes` is O(n)** and compares strings exactly — no pattern matching, so
  no ReDoS risk however long the attacker's payload is.
- A character-class regex like `/^[a-z_]+$/` admits any identifier-shaped value,
  including columns you never meant to expose such as `password`; more elaborate
  patterns also invite backtracking bugs.
- The match is **case-sensitive by design**: the database would accept `ORDER BY CREATED_AT`,
  so the allowlist itself must reject `sort=Created_At`.

## Rejected payloads (all → 422)

| Vector              | Example                                    |
| ------------------- | ------------------------------------------ |
| SQL injection       | `sort='; DROP TABLE articles--`            |
| UNION               | `sort=id UNION SELECT 1,2,3`               |
| Subquery            | `sort=(SELECT name FROM sqlite_master)`    |
| Comment / null      | `sort=created_at--`, `sort=created_at%00`  |
| Whitespace bypass   | `sort=%20created_at`, `sort=created_at%09` |
| Column index        | `sort=1`                                   |
| Wrong case          | `sort=Created_At`                          |
| Direction injection | `order=asc; UNION SELECT 1,2--`            |
| Status filter       | `status=' OR '1'='1`                       |

The `status` filter value goes into a `WHERE status = ?` placeholder, but it
should still be allowlisted so only known states reach the query — validate it
the same way (an inline allowlist throwing `ValidationException`).

## What NOT to do

| Anti-pattern                          | Risk                                                |
| ------------------------------------- | --------------------------------------------------- |
| `ORDER BY ${sort}` with no validation | Full `ORDER BY` injection                           |
| Regex `/^[a-z_]+$/` only              | Admits unknown columns (`password`)                 |
| Case-insensitive compare              | `ORDER BY CREATED_AT` bypasses case-sensitive tests |
| Bind `ORDER BY ?`                     | Drivers treat it as a literal or throw              |
| Allowlist `sort` but not `order`      | `order=asc; UNION …` bypasses the column check      |
