---
title: Autorización (gates y políticas)
outline: deep
---

# Autorización (gates y políticas)

Autenticar dice **quién** llama; autorizar dice **qué puede hacer**. SoloBrand lo hace como Laravel, con un *gate* y *políticas*, con una diferencia importante: **todo está cerrado por defecto**. Una habilidad que nadie definió, un modelo sin política o una comprobación que lanza un error se niegan.

El proveedor de auth registra un gate por app en `authTokens.gate`:

```ts
interface Gate {
  define(ability: Ability, check: PolicyCheck): void;
  policy<S>(subjectName: string, policy: Policy<S>): void;
  allows(user: Principal | null, ability: Ability, subject?: { readonly __subject: string } & object): Promise<boolean>;
  /** Lanza AppError('forbidden') — o 'not_found' con `hide`, para no revelar que existe. */
  authorize(user: Principal | null, ability: Ability, subject?: object, options?: { hide?: boolean }): Promise<void>;
}

type PolicyCheck<S = unknown> = (user: Principal, subject: S) => boolean | Promise<boolean>;
type Policy<S = unknown> = Partial<Record<Ability, PolicyCheck<S>>>;
```

## Gates

Un *gate* es una habilidad suelta, sin modelo. Defínelas en el `boot()` de un proveedor:

```ts
// app/providers/AuthServiceProvider.ts
import { authTokens, guest } from '@solobrand/auth';
import type { Application, ServiceProvider } from '@solobrand/core';

export class AuthServiceProvider implements ServiceProvider {
  readonly name = 'app.auth';

  register(): void {}

  boot(app: Application): void {
    const gate = app.make(authTokens.gate);

    gate.define('reports.view', (user) => user.emailVerifiedAt !== null);
    gate.define('feed.view', guest(() => true)); // también para invitados
  }
}
```

Y pregúntale:

```ts
const gate = ctx.container.make(authTokens.gate);

if (await gate.allows(ctx.user, 'reports.view')) {
  // …
}

await gate.authorize(ctx.user, 'reports.view'); // lanza si no
```

`authorize` lanza `unauthenticated` (401) si no hay usuario, `forbidden` (403) si lo hay, y `not_found` (404) para cualquier causa si pasas `{ hide: true }`.

### Ganchos `before`

Para un «los administradores pueden todo», el gate concreto (`PolicyGate`) tiene `before`. Es opcional y explícito:

```ts
import { authTokens, type PolicyGate } from '@solobrand/auth';

const gate = app.make(authTokens.gate) as PolicyGate;
const stop = gate.before((user) => (admins.has(user.id) ? true : undefined));
```

`true` permite, `false` niega, `undefined` deja decidir a la comprobación normal. Un `before` **no puede inventar** una habilidad que nadie definió, y nunca salta un alcance exigido (ver abajo). Devuelve una función para quitarlo.

## Políticas

Una política es un mapa de habilidades para un tipo de fila. Se registra con un **nombre de sujeto**:

```ts
import type { Policy } from '@solobrand/auth';
import type { Principal } from '@solobrand/http';

type OrderRow = { id: number; user_id: number; status: string };

const owns = (user: Principal, row: Partial<OrderRow>): boolean => row.user_id === user.id;

export const OrderPolicy: Policy<Partial<OrderRow>> = {
  index: () => true,
  show: (user, row) => owns(user, row),
  store: () => true,
  update: (user, row) => owns(user, row) && row.status === 'draft',
  destroy: (user, row) => owns(user, row),
};

gate.policy('Order', OrderPolicy);
```

El gate elige la política por la propiedad `__subject` del objeto que le pasas:

```ts
const order = await Order.query(db).where('id', id).firstOrFail();
await gate.authorize(ctx.user, 'update', { ...order, __subject: 'Order' }, { hide: true });
```

### Lo que genera `sb generate`

Por cada modelo de `app.json`, el generador escribe `app/policies/<Model>Policy.ts` y los registra en `app/policies/index.ts`; el `AuthServiceProvider` de la plantilla los conecta:

```ts
// app/policies/index.ts (generado)
export function registerPolicies(gate: Gate): void {
  gate.policy('Booking', BookingPolicy);
  gate.policy('DiningTable', DiningTablePolicy);
}
```

Las acciones generadas usan los nombres `index`, `show`, `store`, `update` y `destroy`, y preguntan al gate con `{ hide: true }` (otro usuario recibe 404, no 403).

### `ownerPolicy`

Para el caso más común, «sólo el dueño»:

```ts
import { ownerPolicy } from '@solobrand/auth';

gate.policy('Note', ownerPolicy('user_id', {
  extra: { index: () => true, store: () => true },
}));
```

Da al dueño `show`, `view`, `update`, `destroy` y `delete` (o las de `abilities`) cuando `row[column] === user.id`. La columna tiene que existir en la fila y ser un número o un texto estrictamente numérico; `null`, ausente o raro nunca coincide. `extra` añade (o sustituye) habilidades.

## Cerrado por defecto

Las reglas del gate, cada una con su prueba:

1. **Niega por defecto.** Una habilidad que ninguna `define()` ni política lista se niega. Un sujeto cuyo `__subject` no tiene política se niega (nunca cae a una `define`). Claves heredadas como `toString` o `constructor` nunca son habilidades. Sólo un `true` literal permite: `1`, `'yes'` o una promesa de algo truthy no.
2. **Los invitados se niegan** antes de ejecutar nada, salvo que la comprobación esté envuelta en `guest()`.
3. **Los alcances van primero.** Una habilidad puede exigir un alcance de token; un token sin él se niega aunque la política o un `before` dijeran que sí. Las sesiones llevan `*`.
4. **Una comprobación que lanza se niega** y se registra (`auth.gate_check_failed`, sólo con ids).
5. **`hide`** convierte toda negación en el mismo `404`, sea cual sea la causa: no se puede averiguar si la fila existe.

Exigir alcances desde el gate:

```ts
import { createGate } from '@solobrand/auth';

// Al construir un gate propio:
const gate = createGate({ scopes: { 'Order.update': 'orders:write' } });

// O sobre el del proveedor:
(app.make(authTokens.gate) as PolicyGate).requireScope('update', 'orders:write', 'Order');
```

::: tip Como en Laravel
Laravel deja pasar a quien no tiene política si usas `Gate::before` o `Gate::guessPolicyNamesUsing` mal configurados. Aquí no hay adivinanzas: o hay una política registrada con ese nombre y una entrada con esa habilidad que devuelve `true`, o se niega.
:::

## Usar en FormRequests

`authorize()` de un FormRequest es **`false` por defecto**: una petición que se olvida de autorizar está cerrada, no abierta. La forma corta es `authorizeWith`:

```ts
import { authorizeWith } from '@solobrand/auth';
import { FormRequest, type HttpContext } from '@solobrand/http';

const orderOf = async (ctx: HttpContext) => {
  const row = await Order.query(db).where('id', Number(ctx.params.id)).first();
  return row ? { ...row, __subject: 'Order' } : null; // null = no existe → 404
};

export class UpdateOrderRequest extends FormRequest {
  override authorize(ctx: HttpContext) {
    return authorizeWith(null, 'update', orderOf, { hide: true })(ctx);
  }

  override rules() {
    return { status: 'required|in:draft,sent' };
  }

  async handle(ctx: HttpContext, input: Readonly<Record<string, unknown>>) {
    // …
  }
}
```

`authorizeWith(gate, habilidad, sujeto?, { hide? })`:

- `gate`: `null` para usar el del contenedor;
- `sujeto`: un objeto o una función de la petición; si devuelve `null`/`undefined`, la fila no existe;
- sin `hide`, una negación devuelve `false` y el kernel responde `403`; con `hide`, lanza `404`.

## Usar en rutas

El middleware `can(habilidad, sujeto?, { hide?, gate? })` hace lo mismo delante de cualquier acción:

`can()` devuelve un `Middleware`, no un nombre; para usarlo en `.middleware('…')` regístralo con nombre en tu kernel:

```ts
// app/kernel.ts
import { can } from '@solobrand/auth';

// … dentro de createKernel({ … })
middleware: {
  'can:reports.view': can('reports.view'),
},
```

```ts
router.get('/api/reports', IndexReportRequest).middleware('auth', 'can:reports.view');
```

| Caso | Respuesta |
|---|---|
| Sujeto que no existe | `404` |
| Invitado negado | `401` |
| Usuario negado | `403` (o `404` con `hide`) |

::: warning Autorizar la fila no basta para listar
Una política decide sobre **una** fila. En un listado filtra también la consulta por dueño (`ownedBy`), o devolverás filas ajenas: el generador lo hace en cada consulta de un modelo con dueño. Ver [Modelos](./database/models).
:::
