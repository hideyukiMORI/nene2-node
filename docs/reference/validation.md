# Validation

Types for reporting invalid input, a collector that gathers several errors into one response, and
Unicode-aware text checks.

Throwing a [`ValidationException`](#validationexception) from a route in an app built with
`createApp()` produces `422 Validation Failed` with the errors listed in `errors`:

```json
{
  "type": "https://nene2.dev/problems/validation-failed",
  "title": "Validation Failed",
  "status": 422,
  "detail": "The request contains invalid values.",
  "instance": "/orders",
  "errors": [{ "field": "items.0.quantity", "message": "must be >= 1", "code": "min_value" }]
}
```

See [Error handling](../development/error-handling.md) and
[Nested JSON validation](../how-to/nested-json-validation.md).

## `ValidationError`

```ts
class ValidationError {
  readonly field: string;
  readonly message: string;
  readonly code: string;
  constructor(field: string, message: string, code: string);
  toJSON(): ValidationErrorJSON;
}
```

One invalid field. This is a plain value object, not an `Error` subclass; throw a
`ValidationException` that contains it.

The constructor throws an `Error` when any argument is an empty string, or when `code` contains a
space. Use `snake_case` codes.

## `ValidationErrorJSON`

```ts
interface ValidationErrorJSON {
  readonly field: string;
  readonly message: string;
  readonly code: string;
}
```

The result of `ValidationError.toJSON()`, and the shape of each entry in the response `errors` array.

## `ValidationException`

```ts
class ValidationException extends Error {
  readonly errors: readonly ValidationError[];
  constructor(errors: readonly ValidationError[]);
  static single(field: string, message: string, code: string): ValidationException;
}
```

`message` is `'Validation failed'` and `name` is `'ValidationException'`. `single()` is a shortcut for
one error.

```ts
import { ValidationException } from '@hideyukimori/nene2-framework';

function requirePositive(field: string, value: number): void {
  if (value <= 0) {
    throw ValidationException.single(field, `${field} must be positive`, 'min_value');
  }
}
```

## `ValidationCollector`

```ts
interface ValidationCollector {
  add(field: string, message: string, code: string): void;
  scope(prefix: string): ValidationCollector;
  readonly errors: readonly ValidationError[];
  readonly hasErrors: boolean;
  throwIfAny(): void;
}
```

- `add()` records an error. The stored field is `prefix.field` inside a scope. It throws like the
  `ValidationError` constructor does for empty arguments or a code that contains a space.
- `scope(prefix)` returns a child collector that writes to the same list with `prefix.` in front of
  each field. Scopes nest.
- `errors` and `hasErrors` cover every scope.
- `throwIfAny()` throws `ValidationException` with all errors when there is at least one.

## `createValidationCollector`

```ts
function createValidationCollector(): ValidationCollector;
```

Creates a root collector with no prefix.

```ts
import { createValidationCollector } from '@hideyukimori/nene2-framework';

interface OrderInput {
  customer: string;
  items: { productId: number; quantity: number }[];
}

function validateOrder(input: OrderInput): void {
  const v = createValidationCollector();
  if (input.customer.trim() === '') v.add('customer', 'customer is required', 'required');
  input.items.forEach((item, i) => {
    const iv = v.scope(`items.${String(i)}`);
    if (!Number.isInteger(item.quantity) || item.quantity < 1) {
      iv.add('quantity', 'must be an integer >= 1', 'min_value');
    }
  });
  v.throwIfAny(); // fields such as "items.0.quantity"
}
```

## `countCodePoints`

```ts
function countCodePoints(value: string): number;
```

Counts Unicode code points, not UTF-16 units (`'🎉'.length` is `2`; `countCodePoints('🎉')` is `1`).
It does not count grapheme clusters: an emoji joined with zero-width joiners counts as several code
points.

## `hasNullByte`

```ts
function hasNullByte(value: string): boolean;
```

`true` when `value` contains `U+0000`.

## `TextFieldRule`

| Option | Type     | Default                                 |
| ------ | -------- | --------------------------------------- |
| `min`  | `number` | `0`. `min: 1` makes the field required. |
| `max`  | `number` | no upper limit                          |

Both limits are in code points.

## `validateTextField`

```ts
function validateTextField(
  collector: ValidationCollector,
  field: string,
  value: unknown,
  rule: TextFieldRule,
): void;
```

Checks one text value and records at most one error in `collector`. It does not throw on invalid
input and does not change or normalize the text.

| Code           | When                                       |
| -------------- | ------------------------------------------ |
| `invalid_type` | `value` is not a string                    |
| `null_byte`    | the string contains `U+0000`               |
| `required`     | the string is empty and `min` is 1 or more |
| `too_short`    | non-empty and shorter than `min`           |
| `too_long`     | longer than `max`                          |

```ts
import { createValidationCollector, validateTextField } from '@hideyukimori/nene2-framework';

const body: Record<string, unknown> = { name: '山田 🎉', bio: '' };
const v = createValidationCollector();
validateTextField(v, 'name', body['name'], { min: 1, max: 50 });
validateTextField(v, 'bio', body['bio'], { max: 500 });
v.throwIfAny();
```

See [Unicode text validation](../how-to/unicode-text-validation.md).
