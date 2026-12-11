# Módulo Cupones

El dueño crea un cupón con fechas ("2x1 en conos", del 10 al 14 de febrero), el
cupón aparece en la tarjeta de sus clientes, y cada cliente lo usa una vez
mostrando la tarjeta en la caja. Sus contrapartes son
`fidelify-backoffice/agent/features/modulo_cupones.md` (la pantalla del dueño)
y `modulo_caja.md` (el canje).

---

## Archivos

| Archivo | Qué |
|---|---|
| `src/coupons/coupon-rules.ts` | Reglas puras: los días del cupón, su estado y si se puede canjear |
| `src/coupons/coupon-rules.spec.ts` | Sus tests |
| `src/coupons/open-coupons.ts` | Los cupones que cada cliente todavía puede usar; los leen la caja y la tarjeta |
| `src/coupons/coupons.service.ts` | Lista, alta, fin y canje |
| `src/coupons/coupons.controller.ts` | `/coupons`, detrás de `StaffAuthGuard` y `OwnerGuard` |
| `src/coupons/pass-coupons.controller.ts` | El canje en la caja, detrás de `StaffAuthGuard` |
| `src/coupons/dto/create-coupon.dto.ts` | Validación del alta |
| `src/common/time-zone.ts` | La zona horaria de los negocios |
| `src/prisma/write-conflict.ts` | Reconoce el choque que aborta una transacción `Serializable` |
| `test/coupons.e2e-spec.ts` | Roles, fechas, un uso por cliente, el tope, canjes simultáneos, fin, borrado del cliente y aislamiento |
| `test/wallet.e2e-spec.ts` | Que el cupón aparezca en Google y en Apple, y se vaya al usarlo |

---

## Modelo

**`Coupon`**: `title`, `details?`, `startsAt`, `expiresAt`, `maxUses?`.

- Dura **días enteros en la hora de Ecuador**. El dueño elige el primero y el
  último; `startsAt` es el inicio del primero y `expiresAt` el inicio del día
  siguiente al último. `expiresAt` es exclusivo.
- `maxUses` cuenta usos de **todos** los clientes ("para los primeros 50").
  `null`, sin tope.

**`CouponRedemption`**: un uso. `couponId`, `customerId`, `staffId` (la cajera
que lo canjeó).

- **Único por `(couponId, customerId)`**: cada cliente usa cada cupón una vez.
- Si el cliente pide borrar sus datos, `customerId` queda en `null` y el uso
  **sigue contando** para `maxUses`. Una persona que se borra y vuelve a
  inscribirse es un cliente nuevo y puede volver a usarlo.

---

## Reglas

### Las fechas — `couponPeriod(startsOn, endsOn, now, timeZone)`

| Caso | Respuesta |
|---|---|
| Un día que no existe (`2027-02-30`) | 400 "Esa fecha no existe" |
| Empieza antes de hoy | 400 "El cupón no puede empezar en un día que ya pasó" |
| Termina antes de empezar | 400 "El cupón tiene que terminar el mismo día en que empieza o después" |
| Termina más de 365 días después de hoy | 400 "El cupón puede durar hasta un año desde hoy" |

"Hoy" es el día en Ecuador, no en UTC: a las 23:00 del 9 de febrero en
Guayaquil, en UTC ya es 10, y un cupón que empieza el 9 todavía vale.

### El estado — `couponStatus(coupon, uses, now)`

| `status` | Cuándo |
|---|---|
| `ENDED` | `now >= expiresAt`. Gana sobre los demás |
| `SOLD_OUT` | `uses >= maxUses` |
| `SCHEDULED` | `now < startsAt` |
| `ACTIVE` | el resto |

### El canje — `checkRedeem(status, usedByCustomer)`

| Caso | Respuesta |
|---|---|
| `ENDED` | 400 "Este cupón ya terminó" |
| `SOLD_OUT` | 400 "Este cupón ya se agotó" |
| `SCHEDULED` | 400 "Este cupón todavía no empieza" |
| El cliente ya lo usó | 400 "Este cliente ya usó este cupón" |

**Dos cajas a la vez no se llevan el último uso.** El conteo y el guardado van
en una transacción `Serializable` (ver *Base de datos* en
`agent/coding-standards.md`): Postgres aborta una, y su reintento ya ve el uso
de la otra. Tras tres intentos, 409.

### Terminar

- Un cupón **vigente o agotado** termina ahora: `expiresAt = now`. Sus usos se
  conservan.
- Uno **programado** se borra: nadie pudo usarlo.
- Uno ya terminado no cambia, y responde igual (204).

---

## En la tarjeta

La tarjeta muestra los cupones que el cliente **todavía puede usar**: vigentes o
programados, sin agotar y sin usar por él. El más próximo a terminar va primero.
Ver [`modulo_wallet`](modulo_wallet.md).

- **Crear o terminar un cupón actualiza todas las tarjetas activas del
  negocio**: se marca su `updatedAt` y se avisa a Google y a Apple
  (`WalletNotifierService.businessChanged`).
- **Canjearlo actualiza la tarjeta de ese cliente**, como un sello.
- **Ningún cambio de cupones hace sonar el celular.** Para avisar de un cupón
  está Mensajes, con su freno ([`modulo_mensajes`](modulo_mensajes.md)).
- **Lo que pasa con el tiempo no actualiza nada.** Cuando un cupón empieza,
  termina o se agota en otra tarjeta, la tarjeta se entera en su próxima
  actualización. Por eso el texto lleva siempre fechas y tope: "Hasta el 14 de
  febrero, para los primeros 50 clientes."

---

## Contrato

Bajo `/api`, con `Authorization: Bearer …`.

### `GET /coupons` (dueño)

```json
{
  "maxTitleLength": 40,
  "maxDetailsLength": 120,
  "maxUses": 10000,
  "today": "2027-02-09",
  "latestEnd": "2028-02-09",
  "coupons": [
    {
      "id": "…",
      "title": "2x1 en conos",
      "details": "Solo conos de una bola",
      "startsOn": "2027-02-10",
      "endsOn": "2027-02-14",
      "maxUses": 50,
      "uses": 12,
      "status": "ACTIVE"
    }
  ]
}
```

Los días van como `YYYY-MM-DD`, en Ecuador, y `endsOn` es el último en que vale.
`today` y `latestEnd` son los límites de las fechas que acepta el alta. Primero
los cupones sin terminar, por fecha de inicio; después los últimos 20
terminados, el más reciente primero.

### `POST /coupons` (dueño)

Body: `{ "title", "details"?, "startsOn", "endsOn", "maxUses"? }`. `title` de 1 a
40 caracteres; `details` hasta 120, y vacío es lo mismo que no mandarlo;
`maxUses` entero de 1 a 10.000. 201, con el mismo objeto de la lista.

### `POST /coupons/:id/end` (dueño)

Sin body. 204.

### `POST /passes/:serial/coupons/:couponId/redeem` (caja y dueño)

Sin body. 201: `{ "id": "…", "title": "2x1 en conos" }`.

La caja ve los cupones que puede canjear en `GET /passes/:serial`
([`modulo_sellos`](modulo_sellos.md)), solo los vigentes:

```json
"coupons": [
  { "id": "…", "title": "2x1 en conos", "details": "…", "endsOn": "2027-02-14" }
]
```

### Errores

| Caso | Respuesta |
|---|---|
| Sin sesión | 401 |
| Lista, alta o fin pedidos por una cajera | 403 |
| Tarjeta inexistente, anulada o de otro negocio | 404 "Tarjeta no encontrada" |
| Cupón inexistente o de otro negocio | 404 "Cupón no encontrado" |
| Fechas, nombre, condiciones o tope inválidos | 400, con el motivo |
| No se puede canjear | 400, con el motivo (ver *El canje*) |
| Tres choques seguidos con otro canje | 409 "No se pudo canjear el cupón. Vuelve a intentarlo." |

---

## Sin resolver

- **El cupón de cumpleaños.** Necesita una tarea que corra sola cada día, y hoy
  no hay ninguna.
- **Cupones para un grupo.** Hoy un cupón es para todos los clientes.
- **Editar un cupón.** Se termina y se crea otro.
- **El uso de un cupón no está en el historial del cliente**, que muestra solo
  sellos, canjes y ajustes.
- **Con miles de tarjetas, crear o terminar un cupón tarda**: la actualización
  de Google va dentro de la petición, de 10 en 10.
