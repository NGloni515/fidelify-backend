# Módulo Wallet

Entregar la tarjeta a la billetera del celular —Apple Wallet y Google Wallet—,
mantenerla al día después de cada sello y hacer llegar los mensajes del dueño.

> **Los tests usan llaves de prueba**: firman con un certificado autofirmado y
> una llave RSA generada al vuelo, y simulan a Google y a APNs. Con el
> certificado real de Apple la tarjeta se genera y su firma valida contra la
> raíz de Apple. Falta lo que solo se ve en un teléfono: instalarla, y que se
> actualice sola tras un sello.

---

## Archivos

| Archivo | Qué |
|---|---|
| `src/wallet/wallet.controller.ts` | Los dos enlaces que abre el cliente |
| `src/wallet/wallet-pass.ts` | `WalletPass`: lo que la tarjeta muestra, y sus textos |
| `src/wallet/wallet-pass.service.ts` | Carga un `WalletPass` de la base |
| `src/wallet/wallet-links.service.ts` | Los enlaces de una tarjeta, `null` el de una plataforma sin credenciales |
| `src/wallet/wallet-notifier.service.ts` | Avisa a las dos billeteras tras un sello, un canje o un borrado, y reparte los mensajes del dueño |
| `src/wallet/secrets.ts` | `readSecret()`: lee un certificado o una llave de una variable |
| `src/wallet/google/google-pass.ts` | Arma la clase y el objeto de Google (puro) |
| `src/wallet/google/google-wallet.service.ts` | Firma el enlace de guardado; actualiza por REST |
| `src/wallet/apple/apple-pass.ts` | Arma los campos del pase de Apple (puro) |
| `src/wallet/apple/apple-wallet.service.ts` | Firma el `.pkpass`; pide los push |
| `src/wallet/apple/apple-web-service.controller.ts` | El web service que llama Apple Wallet |
| `src/wallet/apple/apns-client.ts` | El push a APNs, por HTTP/2 |
| `src/wallet/apple/default-icon.ts` | Ícono de respaldo, embebido |
| `test/wallet.e2e-spec.ts` | Todo lo anterior, con llaves de prueba |

---

## Sin credenciales no se rompe nada

Cada plataforma se activa sola cuando tiene **todas** sus variables. Mientras
falte alguna:

- su enlace responde 501 "… todavía no está configurado", y ni la inscripción
  ni la ficha del cliente lo ofrecen: llega en `null`;
- dar sellos y canjear funcionan igual: el aviso a esa billetera se omite.

Las dos son independientes: puede estar Google y no Apple.

---

## Los dos enlaces

| Ruta | Qué hace |
|---|---|
| `GET /api/wallet/apple/:serial` | Devuelve el `.pkpass` firmado (`application/vnd.apple.pkpass`) |
| `GET /api/wallet/google/:serial` | Redirige (302) al enlace de guardado de Google |

**Estas rutas son un contrato.** La inscripción las devuelve como
`appleWalletUrl` y `googleWalletUrl`, y la página pública las pone tal cual en
sus enlaces. El panel las pone en un QR, desde la ficha del cliente
([`modulo_clientes`](modulo_clientes.md)). Las abre el navegador del cliente con
una navegación normal: sin cabeceras, sin token, sin sesión. Lo único que
identifica la tarjeta es el serial en la URL.

Una tarjeta inexistente, anulada o de un negocio inactivo responde 404.

---

## Qué lleva la tarjeta

Las dos plataformas muestran lo mismo, tomado de `WalletPass`:

| En la tarjeta | Sale de |
|---|---|
| Nombre del negocio | `Business.name` |
| Colores | `Business.colors`; si falta o está mal formado alguno, el respaldo |
| Logo | `BusinessLogo`, si el dueño subió uno ([`modulo_tarjeta`](modulo_tarjeta.md)) |
| Nombre de la tarjeta | `Program.name` |
| Cliente | `Customer.name` |
| Sellos | "3 de 8" |
| Premios | "Ninguno todavía" · "1 por canjear" · "2 por canjear" |
| Al completar | `Program.rewardText` |
| Mensajes (reverso de Apple) | `Pass.lastMessage`; sin mensajes, "Aquí verás los mensajes de …" |
| Código QR | `Pass.serialNumber`, **solo**, sin URL |

**Nunca lleva el teléfono ni el correo del cliente.**

Una tarjeta anulada porque el cliente pidió borrar sus datos
([`modulo_clientes`](modulo_clientes.md)) tampoco lleva su nombre ni sus
mensajes, porque el saludo de cumpleaños lo menciona: Apple la recibe con
`voided: true`, y Google en `INACTIVE` (pasa a las tarjetas vencidas), con
"Tarjeta anulada" de título y la lista de mensajes vacía.

---

## Google Wallet

Un pase **genérico**: una clase por programa y un objeto por tarjeta.

| Id | Forma |
|---|---|
| Clase | `<issuerId>.fidelify_program_<programId>` |
| Objeto | `<issuerId>.fidelify_pass_<passId>` |

### Guardar

El enlace es `https://pay.google.com/gp/v/save/<jwt>`. El JWT va firmado con la
llave de la cuenta de servicio (RS256) y **lleva adentro la clase y el objeto
completos**: Google los crea cuando el cliente guarda la tarjeta. No se llama a
la API al inscribir, y no queda nada creado por enlaces que nadie abrió.

### Actualizar

Tras un sello, un canje o un borrado, `PATCH …/genericobject/<id>` con todo lo
que puede cambiar (`buildGoogleUpdate`): los textos del saldo, del premio y de
los cupones, el nombre del cliente, el del negocio y el de la tarjeta, el color
de fondo, el logo y el estado. Un `PATCH` no hace sonar el celular.

Google baja el logo por su cuenta, así que solo lo recibe con una URL pública
`https`: la de `GET /public/businesses/:slug/logo.png` sobre `PUBLIC_API_URL`.
Sin esa variable, la tarjeta de Google va sin logo.

- **404 es normal**: el cliente nunca guardó la tarjeta en Google. Se ignora.
- Si completó la tarjeta, además `POST …/addMessage` con
  `messageType: TEXT_AND_NOTIFY`, que es lo que le hace sonar el celular. Lo
  mismo con el saludo de cumpleaños, con id `birthday-<id del cupón>`.

Un mensaje del dueño ([`modulo_mensajes`](modulo_mensajes.md)) es solo ese
`addMessage`, con id `message-<id del mensaje>`, a cada tarjeta del grupo. Un
404 quiere decir que esa tarjeta no está en Google y no cuenta como recibida.

Cada llamada tiene 10 segundos de tope. El token se pide una sola vez aunque un
mensaje lance varias llamadas a la vez.

El token de acceso se pide con la cuenta de servicio y se guarda en memoria
hasta un minuto antes de vencer.

---

## Apple Wallet

Un pase `storeCard` firmado con `passkit-generator`.

| Campo | Contenido |
|---|---|
| Cabecera | Sellos |
| Principal | Al completar |
| Secundarios | Cliente · Premios |
| Auxiliar | Cupón: el nombre del cupón, o "3 cupones". Solo si hay |
| Reverso | Mensajes · Cupones (si hay) · Cómo funciona · Código de la tarjeta · "Tarjeta digital por Fidelify" |

Los cupones son los que el cliente todavía puede usar, con sus fechas y su tope
([`modulo_cupones`](modulo_cupones.md)). **No llevan `changeMessage`**: un
cupón nuevo aparece sin hacer sonar el celular. El de cumpleaños suena por el
saludo, que llega como mensaje.

Sellos, premios y mensajes llevan `changeMessage`: es el texto que iOS muestra
en la pantalla bloqueada cuando ese valor cambia. En mensajes es el mensaje
mismo (`%@`). El campo va en toda tarjeta activa, con un texto de espera si
todavía no hay mensajes: así el primero es un cambio de valor y suena. Una
anulada no lo lleva, para que perder su último mensaje no haga sonar el celular.
El saludo de cumpleaños se guarda ahí mismo (`Pass.lastMessage`), y por eso
suena igual.

El ícono es obligatorio para Apple. Se usa uno de respaldo. El logo del
negocio se lee de la base (`BusinessLogo`) y va como `logo.png` y
`logo@2x.png`; sin logo, la tarjeta muestra solo el nombre.

### Actualizar

Apple no recibe el contenido nuevo: recibe un push vacío y **vuelve a pedir el
pase**. Para eso el pase lleva `webServiceURL` y `authenticationToken`
(`Pass.authToken`), y Apple Wallet llama por su cuenta a estas rutas, todas bajo
`/api/wallet/apple/v1`:

| Ruta | Para |
|---|---|
| `POST devices/:device/registrations/:passType/:serial` | El dispositivo se anota para recibir avisos de esa tarjeta |
| `GET devices/:device/registrations/:passType?passesUpdatedSince=` | Qué tarjetas de ese dispositivo cambiaron |
| `GET passes/:passType/:serial` | El pase al día (o 304 si no cambió) |
| `DELETE devices/:device/registrations/:passType/:serial` | El cliente borró la tarjeta |
| `POST log` | Errores que reporta el dispositivo; van al log |

Las rutas, los códigos de respuesta y la cabecera `Authorization: ApplePass
<token>` **los define Apple**, no las convenciones de esta API.

- Las que tocan una tarjeta exigen el `authToken` de **esa** tarjeta.
- **Atienden también tarjetas anuladas**: es la forma en que el celular se
  entera de que se anuló. Los dos enlaces de descarga, no.
- `passesUpdatedSince` y `lastUpdated` son el `updatedAt` de la tarjeta en
  milisegundos.
- **`webServiceURL` solo se incluye si `PUBLIC_API_URL` es `https://`.** Sin
  eso la tarjeta se instala pero queda congelada con el saldo del día en que se
  bajó.
- Si APNs responde 410, ese dispositivo ya no tiene la tarjeta: se borra su
  registro.
- Cada push tiene 10 segundos de tope. Si la conexión con APNs falla o se corta,
  el aviso se registra como perdido y la API sigue.

---

## El aviso tras un sello

`PassesService` llama a `WalletNotifierService.passChanged()` después de guardar
el sello o el canje, `CouponsService` después de canjear un cupón, y
`CustomersService` después de borrar los datos de un cliente.

- **Nunca falla y nunca tarda más de 4 segundos.** El sello ya está guardado y
  hay una cajera esperando: si Google o Apple no responden, se registra el error
  y se sigue.
- **Se espera, no se lanza en segundo plano.** En un hosting serverless el
  proceso puede congelarse apenas sale la respuesta, y el aviso se perdería.

`announce(passId, message)` hace lo mismo y además hace sonar el celular con
ese mensaje. Lo usa la tarea del cupón de cumpleaños
([`modulo_cupones`](modulo_cupones.md)). Como nadie espera, no tiene el tope de
4 segundos.

## Un cambio en todas las tarjetas

`CouponsService` llama a `WalletNotifierService.businessChanged()` después de
crear o terminar un cupón, y `CardService` después de cambiar la tarjeta o el
logo ([`modulo_tarjeta`](modulo_tarjeta.md)). Antes, en la misma transacción
del cambio, marcan el `updatedAt` de las tarjetas activas del negocio
(`touchActiveCards`).

- **Google**: el `PATCH` de cada tarjeta activa, de 10 en 10.
- **Apple**: un push a cada iPhone que tiene una tarjeta del negocio.
- **Nunca falla y no tiene tope de tiempo total**, como un mensaje. Lo que no
  llegó se registra.

## Un mensaje a muchas tarjetas

`NotificationsService` llama a `WalletNotifierService.broadcast()` con las
tarjetas del grupo, después de guardar el mensaje en cada una.

- **No tiene tope de tiempo total**: el dueño espera para saber a cuántos llegó.
  Lo acotan los 10 segundos por llamada a Google y por push a Apple.
- **Nunca falla**: el mensaje ya está guardado. Lo que no llegó se registra y no
  cuenta.
- Devuelve las tarjetas que lo recibieron en al menos una billetera. En Apple,
  las que tienen un iPhone que aceptó el push; un iPhone con varias de esas
  tarjetas recibe un solo push.

---

## Variables

| Variable | Qué |
|---|---|
| `PUBLIC_API_URL` | URL pública `https://` de esta API |
| `GOOGLE_WALLET_ISSUER_ID` | Id del issuer en la consola de Google Pay & Wallet |
| `GOOGLE_WALLET_SERVICE_ACCOUNT` | El JSON de la cuenta de servicio |
| `APPLE_PASS_TYPE_ID` | El Pass Type ID (`pass.…`) |
| `APPLE_TEAM_ID` | El Team ID de la cuenta de Apple Developer |
| `APPLE_PASS_CERT` | Certificado del Pass Type ID, en PEM |
| `APPLE_PASS_KEY` | Su llave privada, en PEM |
| `APPLE_PASS_KEY_PASSPHRASE` | Solo si la llave tiene contraseña |
| `APPLE_WWDR_CERT` | Certificado intermedio WWDR de Apple, en PEM |

Los secretos aceptan tres formas (`readSecret`): **la ruta de un archivo**, el
valor tal cual, o su **base64**. En local se usan rutas dentro de `secrets/`,
que está en `.gitignore`. En un hosting se usa base64, porque los paneles de
variables suelen romper los saltos de línea de un PEM.

---

## Instalar o renovar el certificado de Apple

El certificado del Pass Type ID **vence cada 13 meses**. Se renueva creando uno
nuevo para el mismo Pass Type ID; las tarjetas ya instaladas siguen sirviendo.

```bash
# 1. Llave privada y solicitud. La llave nunca sale de secrets/.
openssl genrsa -out secrets/apple/pass.key 2048
openssl req -new -key secrets/apple/pass.key -out secrets/apple/pass.csr \
  -subj "/CN=Fidelify Wallet/O=Fidelify/C=EC"

# 2. Subir pass.csr en developer.apple.com (Certificates → + → Pass Type ID
#    Certificate) y guardar el pass.cer que devuelve en secrets/apple/.

# 3. Pasarlo a PEM, igual que el intermedio WWDR G4 de apple.com/certificateauthority.
openssl x509 -inform DER -in secrets/apple/pass.cer -out secrets/apple/pass.pem
openssl x509 -inform DER -in secrets/apple/AppleWWDRCAG4.cer -out secrets/apple/wwdr.pem

# 4. Comprobar que el intermedio firma el certificado. Tiene que decir OK.
openssl verify -CAfile secrets/apple/wwdr.pem -partial_chain secrets/apple/pass.pem
```

El intermedio tiene que ser de la **misma generación** que dice el emisor del
certificado (`OU=G4`). Con otro, la tarjeta se genera igual y el teléfono la
rechaza sin dar explicación.

---

## Sin resolver

- **Probar en teléfonos reales.** Sobre todo el push de Apple: se manda sin la
  cabecera `apns-push-type`, y eso no se pudo comprobar contra APNs.
- **Modo demo de Google.** Una cuenta de issuer nueva solo deja guardar
  tarjetas a sus administradores y a las cuentas de prueba. Para clientes
  reales hay que pedir acceso de publicación.
- **Los sellos son texto.** No hay una imagen con los círculos llenos.
- **Cambiar el nombre del negocio.** No hay pantalla para hacerlo. Si se
  cambia en la base, las tarjetas se enteran en su próxima actualización.
- **Un botón por plataforma.** La página pública muestra a cualquier celular los
  de las plataformas configuradas, sea iPhone o Android.
