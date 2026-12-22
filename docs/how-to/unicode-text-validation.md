---
category: api-design
---

# How-to: Unicode-safe text validation

Text length limits must count **Unicode code points**, not bytes or UTF-16
code units, and null bytes must be rejected. `validateTextField` does both and
composes with the validation collector.

## The JavaScript pitfall

`string.length` counts **UTF-16 code units**, so an emoji outside the Basic Multilingual Plane has length 2:

```ts
'🎉'.length; // 2  ❌ — would reject a 50-emoji name under a 50-char limit
countCodePoints('🎉'); // 1  ✅
```

This is similar to the difference between `strlen` and `mb_strlen` in PHP. Always use
`countCodePoints` for character limits.

## Usage

```ts
import {
  createValidationCollector,
  parseJsonObjectBody,
  validateTextField,
} from '@hideyukimori/nene2-framework';

app.post('/profiles', async (c) => {
  // An empty, malformed or non-object body → 400 invalid-json.
  const body = await parseJsonObjectBody(c.req.raw);
  const v = createValidationCollector();

  validateTextField(v, 'name', body.name, { min: 1, max: 50 });
  // A missing value is not a string, so it fails with `invalid_type` even
  // without `min`. Skip the call for optional fields that were not sent.
  if (body.bio !== undefined) {
    validateTextField(v, 'bio', body.bio, { max: 500 }); // may be empty
  }
  v.throwIfAny(); // → 422 with every failure

  // … all text fields are within code-point limits and null-byte-free
});
```

## Rules and codes

| Condition                                | Code           |
| ---------------------------------------- | -------------- |
| not a string (including a missing field) | `invalid_type` |
| contains `U+0000`                        | `null_byte`    |
| empty and `min >= 1`                     | `required`     |
| fewer than `min` code points             | `too_short`    |
| more than `max` code points              | `too_long`     |

## Accepted input (no normalisation)

```ts
validateTextField(v, 'name', '田中太郎', { min: 1, max: 50 }); // ✅ Japanese
validateTextField(v, 'name', '🎉 Yuki 🎊', { min: 1, max: 50 }); // ✅ emoji
validateTextField(v, 'name', 'محمد علي', { min: 1, max: 50 }); // ✅ Arabic
validateTextField(v, 'name', 'André García 鈴木', { max: 100 }); // ✅ mixed
```

A ZWJ emoji like `👨‍👩‍👧` counts as **5 code points** (not 1 grapheme cluster) —
`countCodePoints` does not collapse grapheme clusters. Store and return text
verbatim; do not `normalize()` user input unless your domain requires it.

`validateTextField` does not trim: a name of three spaces passes `{ min: 1 }`.
Check `value.trim()` yourself if blank-looking input must be rejected.

## Why reject null bytes

`U+0000` can truncate strings in C-backed libraries and slip past some parsers —
a classic injection/validation-bypass vector. Reject it outright rather than
stripping it.

## What NOT to do

| Anti-pattern                          | Risk                                                               |
| ------------------------------------- | ------------------------------------------------------------------ |
| `value.length` for limits             | Counts UTF-16 code units, so valid text with emoji can be rejected |
| Strip null bytes instead of rejecting | Hidden truncation; the stored value differs from the sent value    |
| `normalize()` silently                | Changes the user's input; breaks round-trip equality               |
| Count bytes (`Buffer.byteLength`)     | Penalises non-ASCII scripts unfairly                               |
