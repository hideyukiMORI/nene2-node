---
category: security
---

# Pagination Boundary Attack Prevention

Strict integer-only parsing for `limit` and `offset` query parameters, blocking float
injection, signed/padded strings, hex literals, integer overflow, and ReDoS probes.

## Problem

`Number.parseInt("10.5", 10)` silently returns `10` — accepting a float that should be
rejected. Similar surprises:

| Input         | `parseInt` result | Correct response |
| ------------- | ----------------- | ---------------- |
| `"10.5"`      | `10`              | 422 invalid_type |
| `"1e2"`       | `1`               | 422 invalid_type |
| `"+10"`       | `10`              | 422 invalid_type |
| `" 10"`       | `10`              | 422 invalid_type |
| `"0x10"`      | `0`               | 422 invalid_type |
| `"10abc"`     | `10`              | 422 invalid_type |
| `"1".×50+"x"` | `1`               | 422, < 10 ms     |

These silent coercions allow clients to bypass range checks (e.g., `limit=0.5` passes
`>= 1` with `parseInt`) and leak parsing behaviour.

## Solution: digit-only O(n) check

Replace `parseInt` with a character-code loop before any numeric conversion. The framework's pagination helpers use this check internally; the function is shown here so you can apply the same rule to your own integer parameters:

```ts
/**
 * O(n) digit-only check — no regex, immune to ReDoS.
 * Rejects floats, signed, padded, hex, scientific notation, and empty strings.
 */
function isDigitString(value: string): boolean {
  if (value.length === 0) return false;
  for (let i = 0; i < value.length; i++) {
    const code = value.charCodeAt(i);
    if (code < 48 || code > 57) return false; // '0'..'9'
  }
  return true;
}
```

No backtracking, no catastrophic paths — guaranteed linear time regardless of input.

## parsePaginationQuery (built-in helper)

```ts
import { parsePaginationQuery } from '@hideyukimori/nene2-framework';

const { limit, offset } = parsePaginationQuery(new URL(c.req.url).searchParams);
// limit:  1–100 (default 20)
// offset: 0+    (default 0)
```

Throws `ValidationException` (HTTP 422) with:

- `code: 'invalid_type'` — non-digit strings (float, hex, signed, padded) and digit strings that are too long (overflow)
- `code: 'out_of_range'` — digit strings outside the allowed range

Multiple errors are collected into one exception (e.g., when both `limit` and `offset` are invalid).
An absent or empty parameter (`?limit=`) uses the default.

## Custom defaults

```ts
const { limit, offset } = parsePaginationQuery(searchParams, {
  defaultLimit: 10, // default when absent (default: 20)
  maxLimit: 50, // upper bound (default: 100)
});
```

## Overflow guard

Strings longer than 18 characters are rejected as `invalid_type` before parsing, so
`limit=9999999999999999999` never reaches `Number.parseInt`. Internally:

```ts
if (value.length > 18 || !isDigitString(value)) {
  return { ok: false }; // → invalid_type
}
```

The guard does not stop every imprecise value: `Number.MAX_SAFE_INTEGER` has 16 digits, so
a 17- or 18-digit `offset` is accepted but can lose precision when converted to a number.
`limit` is still capped by `maxLimit`. If precise large offsets matter to you, add your own
upper bound on `offset`.

## Attack vectors covered

| Attack             | Input example                | Result            |
| ------------------ | ---------------------------- | ----------------- |
| Float / scientific | `limit=10.5`, `limit=1e2`    | 422 invalid_type  |
| Signed / padded    | `limit=%2B10`, `limit=%2010` | 422 invalid_type  |
| Integer overflow   | `limit=9999999999999999999`  | 422 invalid_type  |
| Non-numeric / hex  | `limit=abc`, `limit=0x10`    | 422 invalid_type  |
| Large offset       | `offset=999999`              | 200 (passthrough) |
| ReDoS probe        | `"1"×50 + "x"`               | 422, < 10 ms      |

Large but valid offsets are allowed through — the DB returns an empty page, which
is the correct response.

## Error field names

The `ValidationException` always uses `"limit"` or `"offset"` as the field name:

```json
{
  "errors": [
    { "field": "limit", "message": "limit must be a non-negative integer.", "code": "invalid_type" }
  ]
}
```

## parseCursorQuery

`parseCursorQuery` uses the same `isDigitString` guard for `limit` (strict: throws on
invalid input) and applies it to `cursor` with a silent fallback — an invalid cursor degrades
to the first page rather than returning a 422. A cursor of `0` is also treated as "first page".

```ts
import { parseCursorQuery } from '@hideyukimori/nene2-framework';

const { cursor, limit } = parseCursorQuery(new URL(c.req.url).searchParams);
// cursor: number | undefined  (undefined = first page)
// limit:  1–100 (default 10)
```

## Framework features used

| Feature                  | Import                                   |
| ------------------------ | ---------------------------------------- |
| Offset pagination helper | `parsePaginationQuery`                   |
| Cursor pagination helper | `parseCursorQuery`                       |
| Validation errors        | `ValidationException`, `ValidationError` |
