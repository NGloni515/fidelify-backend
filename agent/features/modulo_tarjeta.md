# Módulo Mi tarjeta

El dueño cambia cómo se ve y qué promete su tarjeta: el nombre, el premio,
cuántos sellos pide, los colores y el logo. Lo que cambia llega solo a las
tarjetas que sus clientes ya guardaron. También le da el enlace de inscripción
que va en el QR del mostrador. Su contraparte es
`fidelify-backoffice/agent/features/modulo_tarjeta.md`.

---

## Archivos

| Archivo | Qué |
|---|---|
| `src/card/card-rules.ts` | Reglas puras: el logo, el mensaje del freno de sellos, el enlace de inscripción y la URL del logo |
| `src/card/card-rules.spec.ts` | Sus tests |
| `src/card/card.service.ts` | Lectura, cambios y logo |
| `src/card/card.controller.ts` | `/card`, detrás de `StaffAuthGuard` y `OwnerGuard` |
| `src/card/dto/update-card.dto.ts` | Validación de los cambios |
| `src/public/public.controller.ts` | `GET /public/businesses/:slug/logo.png`, el logo para todos |
| `src/wallet/touch-cards.ts` | Marca como cambiadas las tarjetas activas de un negocio |
| `test/card.e2e-spec.ts` | Roles, validación, el freno de sellos, colores, logo y aislamiento |
| `test/wallet.e2e-spec.ts` | Que un cambio llegue a Google y a Apple, con el logo |

---

## Modelo

Lo que se edita vive donde ya estaba: `Program.name`, `Program.rewardText`,
`Program.stampsRequired` y `Business.colors`. El programa es el activo más
antiguo del negocio, el mismo que muestra la página pública.

**`BusinessLogo`**: el PNG del logo, en la base (`png`, `Bytes`), uno por
negocio. Va en una tabla aparte para que la imagen se lea solo donde se sirve.
Su `updatedAt` versiona la URL.

**El `slug` no se edita.** Está impreso en el QR del mostrador.

---

## Endpoints

Todos bajo `/api/card`, solo para el dueño. Una cajera recibe 403. Los cuatro
responden la tarjeta completa, como `GET`.

### `GET /card`

```json
{
  "business": { "name": "Heladería Demo", "slug": "heladeria-demo" },
  "program": { "name": "Tarjeta de sellos", "stampsRequired": 8, "rewardText": "1 helado gratis" },
  "colors": { "background": "#C2185B", "foreground": "#FFFFFF", "label": "#FCE4EC" },
  "logoUrl": "/api/public/businesses/heladeria-demo/logo.png?v=1796998327995",
  "joinUrl": "https://fidelify-web.vercel.app/join/heladeria-demo",
  "printable": false,
  "limits": { "maxProgramNameLength": 30, "maxRewardLength": 40, "minStamps": 1, "maxStamps": 20, "minLogoSide": 100, "maxLogoBytes": 512000 }
}
```

- `colors` son los que usa la tarjeta: si falta alguno, el de respaldo
  (`parseBrandColors`).
- `logoUrl` es relativa: el panel llega a la API por su propio origen. `null`
  sin logo.
- `joinUrl` es `PUBLIC_WEB_URL` + `/join/<slug>`. `null` si la variable no
  está.
- `printable` dice si el QR se puede imprimir: solo con `https` y un dominio
  propio. Con `localhost`, `*.vercel.app`, `*.workers.dev` o `*.railway.app`
  es `false`: un QR impreso con el dominio de una plataforma deja de servir al
  pasar a `fidelifyec.com`.

### `PATCH /card`

Todos los campos son opcionales; se cambia solo lo que llega.

| Campo | Regla |
|---|---|
| `programName` | texto, 1 a 30 caracteres, sin espacios a los lados |
| `rewardText` | texto, 1 a 40 caracteres, sin espacios a los lados |
| `stampsRequired` | entero de 1 a 20 |
| `backgroundColor`, `foregroundColor`, `labelColor` | `#RRGGBB`; se guarda en mayúsculas |

Un color que no llega conserva el que había.

### `PUT /card/logo`

`multipart/form-data`, con el archivo en el campo `logo`.

| Caso | Respuesta |
|---|---|
| Sin archivo | 400 "Elige una imagen PNG" |
| No es PNG (se mira la firma del archivo, no su nombre) | 400 "El logo tiene que ser una imagen PNG" |
| Más de 500 KB | 400 "El logo no puede pasar de 500 KB. Prueba con una versión más liviana" |
| Menos de 100 × 100 píxeles | 400 "El logo tiene que medir al menos 100 × 100 píxeles" |

Multer corta antes, en 5 MB, para no cargar en memoria un archivo enorme; el
límite real, con su mensaje, es el de `checkLogo`.

### `DELETE /card/logo`

Quita el logo. Sin logo, responde igual.

### `GET /public/businesses/:slug/logo.png`

Abierta. El PNG del negocio, para la página pública y para Google, que lo baja
por su cuenta. 404 si el negocio no existe, está inactivo o no tiene logo.

- Con `?v=`, que es como la API siempre entrega la URL, se cachea un año
  (`immutable`): la URL cambia cada vez que cambia el logo.
- Sin `?v=`, `no-cache`.

La URL absoluta (`PUBLIC_API_URL` + la ruta) es la que lleva la página
pública. Google solo la recibe si `PUBLIC_API_URL` es `https`.

---

## El freno de los sellos

**Bajar los sellos se rechaza si alguna tarjeta activa ya tiene esa cantidad o
más.** Quedaría en el final o pasada de una tarjeta que ahora pide menos.

> 400 "No puedes bajar a 6 sellos: 2 tarjetas ya tienen 6 o más. Tienen que
> completar su premio primero"

- Subirlos siempre se puede.
- El chequeo y el cambio son **un solo `updateMany`**, condicionado a que no
  exista esa tarjeta. Si no cambió nada, se cuentan las tarjetas para el
  mensaje.
- Se rechaza **todo el cambio**, no solo los sellos: el premio y los colores
  que venían con él tampoco se guardan.
- **Queda una carrera**: un sello que se confirma en ese mismo instante puede
  dejar una tarjeta justo en el límite nuevo. No se rompe nada:
  `applyStamp` trabaja con el módulo de `stampsRequired`, y el siguiente sello
  de esa tarjeta la convierte en premio.
- Las tarjetas anuladas no cuentan.

---

## Las tarjetas guardadas se enteran

Todo cambio que se guarda marca el `updatedAt` de las tarjetas activas del
negocio, en la misma transacción (`touchActiveCards`), y después avisa a las
dos billeteras (`WalletNotifierService.businessChanged`), igual que un cupón
([`modulo_wallet`](modulo_wallet.md)).

- **No hace sonar el celular.**
- Google recibe en el `PATCH` el nombre del negocio, el de la tarjeta, el color
  de fondo y el logo.
- Apple vuelve a pedir el pase, que se arma con los datos nuevos.

---

## El contraste no se valida aquí

Un dueño puede elegir un texto que no se lea sobre su fondo. El panel le avisa
y lo deja guardar; esta API no lo rechaza.
