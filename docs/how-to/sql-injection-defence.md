---
category: security
---

# How-to: SQL injection defence

Three injection surfaces, three defences.

## 1. Value injection → parameterized queries

The executors (`SqliteQueryExecutor`, `MysqlQueryExecutor`,
`PostgresQueryExecutor`) bind `?` placeholders as typed parameters — the value
is never interpolated into the SQL string.

```ts
// ❌ interpolation — injectable
await exec.fetchOne(`SELECT * FROM products WHERE id = ${id}`);

// ✅ parameterized — driver binds the value
await exec.fetchOne('SELECT * FROM products WHERE id = ?', [id]);
```

`id = "1; DROP TABLE products; --"` is bound as a single literal value; the
table is untouched and the row simply does not match.

## 2. LIKE wildcard injection → escape `%` / `_`

Parameterizing a `LIKE` value stops SQL injection, but the bound value's `%`/`_`
are still **active wildcards** inside the pattern — `search=%` would match every
row. Escape the term with `escapeLikePattern` and an `ESCAPE` clause:

```ts
import { escapeLikePattern } from '@hideyukimori/nene2-framework';

// '!' as the escape character: '%' → '!%', '_' → '!_', '!' → '!!'
const term = escapeLikePattern(userInput, '!');
await exec.fetchAll("SELECT * FROM products WHERE name LIKE ? ESCAPE '!'", [`%${term}%`]);
```

Now `search=%` matches only rows literally containing `%`. `escapeLikePattern`
is O(n) with no regex (ReDoS-immune); use the same escape character in the helper and
the SQL `ESCAPE` clause.

Build the `%…%` pattern in JavaScript and bind it as one value. This works on
SQLite, MySQL and PostgreSQL alike. Two things that look equivalent are not
portable: `'%' || ? || '%'` is string concatenation in SQLite and PostgreSQL but
a logical OR in MySQL's default SQL mode, and the SQL text `ESCAPE '\'` (the
helper's default escape character, backslash; written `"ESCAPE '\\'"` in a
JavaScript string) is an unterminated string literal in MySQL's default mode,
where a backslash escapes the closing quote. Binding the whole pattern and escaping with a character such as `!` avoids both problems.

## 3. ORDER BY injection → allowlist

`ORDER BY` cannot be parameterized, so the column/direction must be validated
against an allowlist. Use `parseSortQuery`:

```ts
import { parseSortQuery } from '@hideyukimori/nene2-framework';

const { column, order } = parseSortQuery(searchParams, {
  columns: ['id', 'name', 'category', 'price'],
  defaultColumn: 'id', // default order: 'desc'
});
const sql = `SELECT * FROM products ORDER BY ${column} ${order} LIMIT ?`;
```

`sort=id; DROP TABLE products` → `422`; only allowlisted columns reach the SQL,
and `order` is always `asc` or `desc`.

## Related defences (already in the framework)

| Concern                 | Helper                                              |
| ----------------------- | --------------------------------------------------- |
| Mass assignment         | `applyMergePatch` `allowed` / `immutable`           |
| Pagination overflow     | `parsePaginationQuery` (ReDoS-safe integer parsing) |
| ORDER BY injection      | `parseSortQuery`                                    |
| LIKE wildcard injection | `escapeLikePattern`                                 |

## What NOT to do

| Anti-pattern                        | Risk                                     |
| ----------------------------------- | ---------------------------------------- |
| String-interpolate any user value   | Classic SQL injection                    |
| Parameterize LIKE but skip escaping | Wildcard injection leaks the whole table |
| Interpolate `ORDER BY ${sort}`      | ORDER BY injection                       |
| Bind `ORDER BY ?`                   | Drivers treat it as a literal or throw   |
