# Módulo Inscripción pública

Los dos endpoints abiertos que usa la página pública: mostrar el programa de un
negocio e inscribir a un cliente. Su contraparte es
`fidelify-web/agent/features/modulo_inscripcion.md`.

---

## Archivos

| Archivo | Qué |
|---|---|
| `src/public/public.controller.ts` | Rutas bajo `/public/businesses` |
| `src/card/card-rules.ts` | `logoUrl()`: la URL del logo |
| `src/public/public.service.ts` | Lectura del programa, inscripción, `CONSENT_TEXT` |
| `src/public/join.dto.ts` | Validación del formulario |
| `src/common/serial.ts` | Genera `serialNumber` y `authToken` de la tarjeta nueva |
| `test/public.e2e-spec.ts` | Inscripción, teléfono repetido y consentimiento |

---

## Quién llama

Un cliente final **anónimo**, desde su celular, después de escanear el QR del
mostrador. No hay sesión ni token: el `slug` de la URL dice de qué negocio se
trata, y es lo único que acota la consulta.

---

## `GET /api/public/businesses/:slug`

Lo que la página necesita para pintarse:

```json
{
  "business": { "name": "…", "slug": "…", "logoUrl": null, "colors": { "background": "#…", "foreground": "#…", "label": "#…" } },
  "program": { "id": "…", "name": "…", "type": "STAMPS", "stampsRequired": 8, "rewardText": "1 helado gratis" },
  "consentText": "…"
}
```

404 "Negocio no encontrado" en tres casos que **no se distinguen** hacia
afuera: el `slug` no existe, el negocio está inactivo, o no tiene ningún
programa activo.

Si el negocio tiene varios programas activos se devuelve el **más antiguo**.

`logoUrl` es `null` si el negocio no subió logo. Si subió uno, es
`PUBLIC_API_URL` + `/api/public/businesses/:slug/logo.png?v=…`, y cambia cada
vez que cambia el logo. Sin `PUBLIC_API_URL` la URL es relativa, que solo sirve
en desarrollo, con el proxy de Vite. Ver [`modulo_tarjeta`](modulo_tarjeta.md).

`consentText` viaja en la respuesta a propósito: el texto que el cliente lee y
el que queda guardado como evidencia son el mismo, porque los dos salen de la
constante `CONSENT_TEXT`.

---

## `POST /api/public/businesses/:slug/join`

### Body

| Campo | Regla |
|---|---|
| `name` | texto, 2 a 80 caracteres |
| `phone` | solo dígitos, con `+` opcional al inicio, 9 a 15 dígitos |
| `email` | opcional, correo válido |
| `birthDate` | opcional, fecha ISO 8601 |
| `consent` | **tiene que ser `true`** |

Un campo que no esté en esta tabla es un 400.

### Qué hace

Crea juntos al cliente, con `consentAt = ahora` y `consentText = CONSENT_TEXT`, y
su tarjeta, con saldo 0 y un `serialNumber` y un `authToken` nuevos.

Si ese teléfono ya está inscrito en el negocio responde **409** "Ese celular ya
tiene una tarjeta. Acércate al mostrador y te ayudan a guardarla otra vez.", sin
cambiar ni devolver nada de la tarjeta que existe.

### Respuesta (201)

```json
{
  "serialNumber": "FL-…",
  "balance": 0,
  "stampsRequired": 8,
  "appleWalletUrl": "/api/wallet/apple/FL-…",
  "googleWalletUrl": "/api/wallet/google/FL-…"
}
```

Las dos URLs son **rutas relativas de esta API**; la página les antepone el
host. La de una plataforma sin credenciales llega en `null`, y la página no
muestra su botón (ver `modulo_wallet.md`).

---

## Reglas

### El teléfono es la identidad

Un cliente es único por `(businessId, phone)`. El teléfono dice **de quién** es la
tarjeta, pero no prueba **quién lo escribió**: con el código se canjean los
premios. Por eso inscribirse con un teléfono que ya está no devuelve la tarjeta
ni cambia el nombre o el correo.

Quien perdió su tarjeta o cambió de celular la recupera en el mostrador: el dueño
abre su ficha y le muestra un QR para guardarla otra vez
([`modulo_clientes`](modulo_clientes.md)).

Si el cliente pidió borrar sus datos ([`modulo_clientes`](modulo_clientes.md)),
su teléfono ya no está: inscribirse otra vez crea un cliente nuevo, con otra
tarjeta en cero.


### El teléfono no se normaliza

Se guarda tal como llega, validando solo el formato. `0991234567` y
`+593991234567` son **dos clientes distintos** con dos tarjetas. La página quita
espacios y guiones antes de mandar, y nada más.

### Consentimiento

`consent: false` o ausente es un 400 con "Debes aceptar el uso de tus datos para
inscribirte". No existe un camino que cree un `Customer` sin `consentAt`.

---

## El `slug`

Es la identidad pública del negocio y va **impreso en el QR del mostrador**.
Cambiarlo deja todos los letreros apuntando a un 404.

---

## Sin resolver

- **Normalización del teléfono**, para que el mismo número escrito de dos formas
  no produzca dos clientes.
- **Abuso.** No hay límite de intentos: cualquiera puede inscribir teléfonos
  ajenos, o probar números para saber cuáles ya están inscritos en un negocio.
- **Cambio del texto de consentimiento.** Si `CONSENT_TEXT` cambia, los clientes
  ya inscritos conservan el anterior y no se les vuelve a pedir.
