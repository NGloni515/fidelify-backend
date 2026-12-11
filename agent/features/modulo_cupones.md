# Módulo Cupones

El dueño crea un cupón con fechas ("2x1 en conos", del 10 al 14 de febrero), el
cupón aparece en la tarjeta de sus clientes, y cada cliente lo usa una vez
mostrando la tarjeta en la caja. Además, si el dueño lo activa, cada cliente
recibe un cupón el día de su cumpleaños. Sus contrapartes son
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
| `src/coupons/birthday-rules.ts` | Reglas puras del cumpleaños: qué cumpleaños caen hoy, cuánto dura y desde cuándo hay que estar inscrito |
| `src/coupons/birthday-rules.spec.ts` | Sus tests |
| `src/coupons/birthday-coupons.service.ts` | El regalo que configura el dueño, y la tarea que lo entrega cada hora |
| `src/coupons/coupons.controller.ts` | `/coupons`, detrás de `StaffAuthGuard` y `OwnerGuard` |
| `src/coupons/pass-coupons.controller.ts` | El canje en la caja, detrás de `StaffAuthGuard` |
| `src/coupons/dto/create-coupon.dto.ts` | Validación del alta |
| `src/coupons/dto/update-birthday-coupon.dto.ts` | Validación del regalo de cumpleaños |
| `src/common/time-zone.ts` | La zona horaria de los negocios |
| `src/prisma/write-conflict.ts` | Reconoce el choque que aborta una transacción `Serializable` |
| `test/coupons.e2e-spec.ts` | Roles, fechas, un uso por cliente, el tope, canjes simultáneos, fin, borrado del cliente y aislamiento |
| `test/birthdays.e2e-spec.ts` | El regalo del dueño, quién lo recibe, una vez por cumpleaños aunque la tarea corra dos veces, solo su cliente lo canjea, el 29 de febrero y el borrado del cliente |
| `test/wallet.e2e-spec.ts` | Que el cupón aparezca en Google y en Apple, y se vaya al usarlo; el saludo de cumpleaños |

---

## Modelo

**`Coupon`**: `title`, `details?`, `startsAt`, `expiresAt`, `maxUses?`,
`customerId?`.

- Dura **días enteros en la hora de Ecuador**. El dueño elige el primero y el
  último; `startsAt` es el inicio del primero y `expiresAt` el inicio del día
  siguiente al último. `expiresAt` es exclusivo.
- `maxUses` cuenta usos de **todos** los clientes ("para los primeros 50").
  `null`, sin tope.
- `customerId` es `null` en los cupones del dueño, que son para todos. Lleva
  un cliente solo en su **cupón de cumpleaños** (ver abajo), que nadie más ve
  ni puede canjear. Si el cliente pide borrar sus datos, el cupón se borra con
  él.

**`BirthdayCoupon`**: el regalo de cumpleaños del negocio. `title`, `details?`,
`active`. Uno por negocio; no existe hasta que el dueño lo guarda por primera
vez.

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

## El cupón de cumpleaños

El dueño configura **qué regala** (`BirthdayCoupon`) y lo activa. Cada día, a
cada cliente que cumple años le llega un cupón con eso, que solo él puede usar,
y un saludo que hace sonar su celular.

### Quién lo recibe

Un cliente cuyo cumpleaños es **hoy en Ecuador**, que:

- dejó su cumpleaños al inscribirse (`birthDate`, opcional en la página
  pública);
- se inscribió **al menos 30 días antes** (`MIN_DAYS_JOINED`). El cumpleaños lo
  escribe el cliente y nadie lo verifica: sin este plazo, alguien se inscribe
  con la fecha de hoy y se lleva el regalo en el acto;
- tiene una tarjeta activa, en un negocio activo con el regalo activo.

Quien cumple el **29 de febrero** lo recibe el 28 en los años que no son
bisiestos (`birthdaysOn`).

### El cupón

Es un `Coupon` con el `customerId` del cliente y una **copia** de `title` y
`details` del regalo: cambiar el regalo después no toca los ya entregados, y
desactivarlo no le quita el suyo a quien ya lo recibió.

- Vale **7 días** (`BIRTHDAY_COUPON_DAYS`), desde el cumpleaños.
- Se usa una vez, como cualquier cupón; sin tope, porque es de un solo cliente.
- Está en la tarjeta y en la caja con los demás, marcado `birthday: true`. En
  la tarjeta se lee "Por tu cumpleaños, hasta el 14 de marzo."
- No aparece en la lista del dueño ni se puede terminar: `GET /coupons` y
  `POST /coupons/:id/end` solo ven los cupones para todos.
- Si un cliente intenta canjear el cupón de cumpleaños de otro, 404 "Cupón no
  encontrado".

### El saludo

"¡Feliz cumpleaños, Camila! Tu regalo: 1 cono gratis. Muestra tu tarjeta en la
caja hasta el 14 de marzo." (`birthdayGreeting`, en `src/wallet/wallet-pass.ts`).
Va con el nombre de pila, tal como lo escribió el cliente.

- Queda como `lastMessage` de su tarjeta, y por eso **suena en Apple**. En
  Google va con `addMessage`, después de actualizar la tarjeta
  (`WalletNotifierService.announce`, ver [`modulo_wallet`](modulo_wallet.md)).
- **No cuenta para el freno de Mensajes** ni aparece en el historial de
  Mensajes: es uno al año por cliente y no lo manda el dueño.

### La tarea

`BirthdayCouponsService.giveAll()`, con `@nestjs/schedule`, **cada hora de 9:00
a 20:00** en Ecuador, dentro del mismo proceso de la API.

- A las 9 entrega casi todo. Las corridas siguientes recogen lo que un reinicio
  del servidor dejó pendiente, y lo que el dueño activó en el día.
- **Un cumpleaños se entrega una vez**, aunque la tarea corra dos veces a la
  vez: el índice único `(customerId, startsAt)` rechaza el segundo cupón, y esa
  corrida sigue con el siguiente cliente sin saludar.
- Si el servidor está caído todo el día del cumpleaños, ese cliente se queda
  sin regalo: la tarea solo mira los cumpleaños de hoy.
- **Necesita un servidor que no se duerma.** En Railway el servicio corre
  siempre (*Serverless* apagado); si se prendiera, la tarea dejaría de correr.
- En los e2e está apagada (`NODE_ENV=test`): los tests llaman a `giveAll()`
  ellos mismos.
- Un error con un cliente se registra solo con su código, sin datos personales,
  y la tarea sigue con los demás.

---

## En la tarjeta

La tarjeta muestra los cupones que el cliente **todavía puede usar**: vigentes o
programados, sin agotar y sin usar por él, más su cupón de cumpleaños si lo
tiene. El más próximo a terminar va primero.
Ver [`modulo_wallet`](modulo_wallet.md).

- **Crear o terminar un cupón actualiza todas las tarjetas activas del
  negocio**: se marca su `updatedAt` y se avisa a Google y a Apple
  (`WalletNotifierService.businessChanged`).
- **Canjearlo actualiza la tarjeta de ese cliente**, como un sello.
- **Ningún cupón del dueño hace sonar el celular.** Para avisar de uno está
  Mensajes, con su freno ([`modulo_mensajes`](modulo_mensajes.md)). El de
  cumpleaños sí, con su saludo.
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
terminados, el más reciente primero. Los cupones de cumpleaños no están.

### `POST /coupons` (dueño)

Body: `{ "title", "details"?, "startsOn", "endsOn", "maxUses"? }`. `title` de 1 a
40 caracteres; `details` hasta 120, y vacío es lo mismo que no mandarlo;
`maxUses` entero de 1 a 10.000. 201, con el mismo objeto de la lista.

### `GET /coupons/birthday` (dueño)

```json
{
  "active": true,
  "title": "1 cono gratis",
  "details": "De cualquier sabor.",
  "validDays": 7,
  "minDaysJoined": 30,
  "greetingHour": 9,
  "customers": 140,
  "withBirthday": 52,
  "lastYear": { "given": 14, "used": 9 }
}
```

Sin regalo guardado: `active: false`, `title` y `details` en `null`.
`withBirthday` es cuántos de sus `customers` dejaron su cumpleaños. `lastYear`
cuenta los cupones de cumpleaños de los últimos 365 días y cuántos se usaron.

### `PUT /coupons/birthday` (dueño)

Body: `{ "active", "title", "details"? }`. `active` booleano; `title` de 1 a 40
caracteres; `details` hasta 120, y vacío es lo mismo que no mandarlo. 200, con
lo mismo que `GET`.

### `POST /coupons/:id/end` (dueño)

Sin body. 204.

### `POST /passes/:serial/coupons/:couponId/redeem` (caja y dueño)

Sin body. 201: `{ "id": "…", "title": "2x1 en conos" }`.

La caja ve los cupones que puede canjear en `GET /passes/:serial`
([`modulo_sellos`](modulo_sellos.md)), solo los vigentes:

```json
"coupons": [
  { "id": "…", "title": "2x1 en conos", "details": "…", "endsOn": "2027-02-14", "birthday": false }
]
```

### Errores

| Caso | Respuesta |
|---|---|
| Sin sesión | 401 |
| Lista, alta o fin pedidos por una cajera | 403 |
| Tarjeta inexistente, anulada o de otro negocio | 404 "Tarjeta no encontrada" |
| Cupón inexistente, de otro negocio o de cumpleaños de otro cliente | 404 "Cupón no encontrado" |
| Fechas, nombre, condiciones o tope inválidos | 400, con el motivo |
| Regalo de cumpleaños sin nombre, o sin `active` | 400, con el motivo |
| No se puede canjear | 400, con el motivo (ver *El canje*) |
| Tres choques seguidos con otro canje | 409 "No se pudo canjear el cupón. Vuelve a intentarlo." |

---

## Sin resolver

- **Cupones para un grupo.** Hoy un cupón es para todos los clientes.
- **Editar un cupón.** Se termina y se crea otro.
- **El uso de un cupón no está en el historial del cliente**, que muestra solo
  sellos, canjes y ajustes.
- **Con miles de tarjetas, crear o terminar un cupón tarda**: la actualización
  de Google va dentro de la petición, de 10 en 10.
