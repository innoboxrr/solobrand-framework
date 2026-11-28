---
title: Money
---

# Money

In SoloBrand, money is always an **integer number of minor units**: cents for USD or MXN, the smallest unit of whatever currency you use. `$12.50` is stored, validated, sent and received as `1250`. The framework enforces this at every layer, from the request rules through the model cast to a `CHECK` constraint in D1. A floating-point amount can't get into your database.

## Why integers

Binary floating point can't represent most decimal fractions exactly:

```ts
0.1 + 0.2;          // 0.30000000000000004
19.99 * 100;        // 1998.9999999999998
```

Sums drift, rounding differs between the client and the server, and a total that should be zero ends up as `-0.000001`. Integers don't have this problem: `1999 + 1` is always `2000`. SQLite has no decimal type either, so `REAL` columns would inherit the same errors. That's why the schema builder has no `float` or `decimal` column.

JavaScript integers are exact up to `Number.MAX_SAFE_INTEGER` (about 9 × 10¹⁵), which is roughly 90 trillion dollars in cents. Values beyond that are refused rather than silently rounded.

## The money helpers

The same name works at each layer.

### In `app.json`

```json
{
  "models": {
    "Product": {
      "fields": { "name": "string|max:120", "price": "money" }
    }
  }
}
```

`sb generate` turns a `money` field into a `t.money()` column, a `money` cast and a `money` rule (see [The generator](../generator)).

### The column: `t.money()`

```ts
schema.create('products', (t) => {
  t.id();
  t.money('price');                  // INTEGER NOT NULL CHECK (typeof("price") IN ('integer', 'null'))
  t.money('discount').nullable();
});
```

The `CHECK` constraint means D1 itself refuses `19.99` or `'abc'`, even from raw SQL.

### The validation rule: `money`

```ts
override rules(): RuleSet {
  return { price: 'required|money|min:0|max:10000000' };
}
```

`money` accepts a safe integer, or a string of digits such as `"1250"`, and casts it to a number. `12.5` and `"12.50"` fail with `validation.money` ("Must be an amount in minor units"). Because the field has `money`, `min`, `max` and `between` compare the **amount**, not the length of the text. See [validation](../validation#money).

### The model cast: `'money'`

```ts
class Product extends Model<ProductAttrs> {
  static override table = 'products';
  static override fillable = ['name', 'price'];
  static override casts = { price: 'money' } as const;
}

await Product.create(db, { name: 'Mug', price: 1250 });   // ok
await Product.create(db, { name: 'Mug', price: 12.5 });   // AppError('validation_failed'), db.errors.money_not_integer
```

On write, the cast accepts only a safe integer **number**. It refuses `12.5`, `NaN`, unsafe integers and even the string `'1250'`, because the rule should already have cast that. On read, it returns a number.

## Formatting

The framework doesn't ship a money formatting helper in this version. Format amounts where people read them, usually in the frontend, with the platform's `Intl.NumberFormat`. Divide by the currency's minor units only at the very end, for display:

```ts
function formatMoney(minor: number, currency: string, locale: string): string {
  const digits = new Intl.NumberFormat(locale, { style: 'currency', currency }).resolvedOptions().maximumFractionDigits ?? 2;
  return new Intl.NumberFormat(locale, { style: 'currency', currency }).format(minor / 10 ** digits);
}

formatMoney(1250, 'MXN', 'es-MX');   // "$12.50"
formatMoney(1250, 'USD', 'en-US');   // "$12.50"
formatMoney(1250, 'JPY', 'ja-JP');   // "￥1,250" (yen has no minor unit)
```

To go the other way, from a form input to minor units, parse the text and round once:

```ts
const minor = Math.round(Number(input.replace(',', '.')) * 100); // "12.50" → 1250
```

Send `minor` to the API, never the decimal.

## Pitfalls

- **Don't divide in the backend.** Keep every computation (totals, taxes, discounts) in minor units. Round a percentage once, explicitly: `Math.round(subtotal * 16 / 100)`.
- **Don't send decimals from the frontend.** `{ "price": 12.5 }` gets a 422. Convert before posting.
- **Store the currency if you have more than one.** An amount means nothing without its currency. Add a `currency` column (`string|max:3`) next to it; `money` stores only the number.
- **Decide how to round splits.** Splitting `1000` three ways gives `333 + 333 + 334`. Assign the remainder deliberately.
- **Name columns honestly.** A `money` field holds minor units. A name such as `total_cents` makes that obvious to anyone who reads raw SQL.
