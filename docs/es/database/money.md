---
title: Dinero
---

# Dinero

En SoloBrand el dinero es **siempre un entero en unidades menores**: centavos para MXN, USD o EUR.
`$1,250.50` se guarda como `125050`. No hay columna `float` ni `decimal` para dinero, y cada capa —
la base, el modelo y la validación— rechaza un importe con decimales en vez de redondearlo.

## Por qué enteros

Los números de punto flotante no representan bien las fracciones decimales:

```ts
0.1 + 0.2;          // 0.30000000000000004
19.99 * 3;          // 59.97000000000001
```

Con centavos, sumar, restar y multiplicar por cantidades es aritmética entera exacta. SQLite (y por
tanto D1) no tiene un tipo decimal real, así que un entero es la única representación que no pierde
dinero en el camino. Por convención, las columnas de dinero terminan en `_cents`
(`total_cents`, `precio_cents`) para que nadie las confunda con pesos.

## Las piezas de dinero

El mismo tipo `money` existe en cada capa:

| Capa | Cómo se declara | Qué hace cumplir |
|---|---|---|
| `app.json` | `"precio_cents": "money"` | El generador escribe columna, cast, regla y pruebas. |
| Migración | `t.money('precio_cents')` | `INTEGER` con un `CHECK` de tipo entero: `19.99` o `'abc'` los rechaza la propia base. |
| Modelo | `casts = { precio_cents: 'money' }` | Sólo enteros seguros: `12.5`, `'1250'`, `NaN` → `validation_failed` (`db.errors.money_not_integer`). |
| Validación | `precio_cents: 'required\|money'` | Acepta un entero (o un texto entero) y lo convierte a `number`; si no, `validation.money`. |

```ts
// app/http/requests/StoreProductoRequest.ts (fragmento)
rules() {
  return {
    nombre: 'required|string|max:120',
    precio_cents: 'required|money|min:0',
  };
}
```

```ts
class Producto extends Model<ProductoAttrs> {
  static override table = 'productos';
  static override fillable = ['nombre', 'precio_cents'];
  static override casts = { precio_cents: 'money' } as const;
}

const total = lineas.reduce((suma, l) => suma + l.precio_cents * l.cantidad, 0); // exacto
```

Ver [Validación](../validation) para las demás reglas y [Migraciones](./migrations) para los tipos
de columna.

## Formatear <Badge type="warning" text="en construcción" />

El framework todavía no trae una función para mostrar importes (ni para convertir lo que escribe una
persona, `"1,250.50"`, a centavos). Hasta que exista, formatea en el frontend con la API estándar
`Intl.NumberFormat`, dividiendo **sólo al mostrar**:

```ts
function formatCents(cents: number, currency = 'MXN', locale = 'es-MX'): string {
  return new Intl.NumberFormat(locale, { style: 'currency', currency }).format(cents / 100);
}

formatCents(125050);              // '$1,250.50'
formatCents(125050, 'EUR', 'es'); // '1250,50 €'
```

Y al leer un campo de un formulario, convierte a centavos antes de enviarlo:

```ts
const cents = Math.round(Number(input.replace(/[^0-9.]/g, '')) * 100);
```

::: info
No todas las monedas tienen 2 decimales (el yen tiene 0). Si tu app maneja varias, guarda el código
de moneda junto al importe y usa sus decimales al convertir.
:::

## Trampas

- **No dividas al guardar.** `precio / 100` produce un flotante; el cast y la base lo rechazarán.
  Divide sólo para mostrar.
- **Porcentajes y repartos redondean.** Un 16 % de IVA sobre `999` centavos da `159.84`: decide la
  regla (`Math.round`, hacia abajo…) en un solo lugar y aplícala antes de guardar. Al repartir un
  total entre N partes, asigna el residuo a una de ellas para que la suma cuadre.
- **Enteros seguros.** Un `number` de JavaScript es exacto hasta `Number.MAX_SAFE_INTEGER`
  (≈ 90 billones de pesos en centavos). El cast `money` rechaza lo que pase de ahí.
- **JSON del cliente.** Un cliente que manda `"precio_cents": 12.5` recibe un 422, no un redondeo:
  asegúrate de que tu frontend envíe enteros.
