# Timestamps (UTC)

Store and exchange instants in **UTC** ISO-8601 (`…Z`). Do not rely on the server's local time zone.

| Helper                  | Use                          |
| ----------------------- | ---------------------------- |
| `utcNowIso()`           | Current instant for columns  |
| `parseUtcIsoTimestamp`  | Validate client/API input    |
| `formatUtcIsoTimestamp` | Serialize for JSON responses |

`parseUtcIsoTimestamp` accepts strings ending in `Z` or `±HH:MM` and returns a `Date`. On bad input it throws a plain `Error`, which a route would turn into a **500** — convert it to a validation error when parsing client input:

```ts
import { parseUtcIsoTimestamp, ValidationException } from '@hideyukimori/nene2-framework';

function parseStartsAt(value: string): Date {
  try {
    return parseUtcIsoTimestamp(value);
  } catch {
    throw ValidationException.single(
      'starts_at',
      'starts_at must be an ISO-8601 timestamp with Z or an offset.',
      'invalid_format',
    );
  }
}
```

MySQL `TIMESTAMP` and session time zones are the responsibility of your app and DDL — the framework does not set `time_zone`.

Example note/tag repositories store **`created_at`** as UTC ISO-8601 (`utcNowIso()`) in TEXT/VARCHAR columns and expose `created_at` in JSON responses.
