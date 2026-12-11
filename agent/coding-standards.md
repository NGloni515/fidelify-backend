# Coding Standards

Las reglas de dominio viven en `agent/features/*.md`; este archivo es sobre cómo
se escribe el código.

## TypeScript

- Modo estricto. Sin `any`: el tipo real o `unknown`. El linter **no** lo marca
  (`no-explicit-any` está apagado en `oxlint.json`), así que depende de quien
  escribe.
- **Proyecto ESM.** Todo import relativo lleva `.js`:
  `import { PassesService } from './passes.service.js'`.
- Inferencia donde es obvia, tipos explícitos donde ayudan.

## NestJS

- Módulos, controladores y servicios según las convenciones de Nest.
- Servicios con `@Injectable()`, inyectados por constructor.
- **Controladores delgados.** Reciben, validan con el DTO y delegan. La lógica va
  en el servicio.
- Un DTO con `class-validator` por cada body. El `ValidationPipe` global corre
  con `whitelist`, `forbidNonWhitelisted` y `transform`: un campo no declarado
  en el DTO es un 400.

## Este servicio es dueño de la lógica de negocio

La página pública y el panel capturan y muestran; **todo cálculo y toda regla
que decide si algo se puede guardar vive aquí**. Cuando un cliente muestra un
número, tiene que ser un número que produjo este servicio.

- **Se expone el resultado, no los ingredientes.** Si la caja necesita saber si
  el cliente acaba de ganar un premio, se devuelve `rewardEarned`; no se la deja
  deducirlo comparando saldos.
- **Toda regla se hace cumplir aquí**, aunque el cliente también la chequee. El
  chequeo del cliente es feedback; este es la garantía. Todo lo que se alcanza
  por HTTP termina siendo alcanzado sin el cliente.
- **Se rechaza con un mensaje útil.** Los dos frontends muestran el `message` de
  la respuesta tal cual: ese texto es interfaz. Ver `design-system.md`.
- Los textos y valores de configuración que ve el usuario (el texto de
  consentimiento, `stampsRequired`, `rewardText`) se sirven desde aquí. Una
  copia en un cliente se queda vieja en silencio.

## Reglas puras, aparte de la base de datos

Una regla de negocio que se puede expresar sin base de datos va en un archivo
propio de funciones puras, con su `*.spec.ts` al lado. El servicio lee, llama a
la función y guarda. El modelo es `src/passes/stamp-rules.ts`.

- Las funciones puras lanzan `Error`; **el servicio lo traduce** a una excepción
  HTTP de Nest. Un `Error` a secas que llega al controlador es un 500.
- Los valores esperados de un test se calculan a mano, nunca se pegan de una
  corrida. Un test que falla significa que cambió el comportamiento: se entiende
  qué se movió antes de tocar el número.

## Multi-negocio

- **Todo método de servicio que lee o escribe datos de un negocio recibe de qué
  negocio se trata y filtra por él.** En las rutas del panel recibe el
  `StaffSession` (`@CurrentStaff()`) y usa `staff.business.id`; en las públicas,
  el `slug` de la ruta. Nunca un `businessId` del body.
- Se acota por la columna más cercana. Si el modelo no tiene `businessId`
  propio, se filtra por el padre: `Pass` → `program: { businessId }`,
  `Transaction` → `pass: { program: { businessId } }`.
- Un registro de otro negocio es **no encontrado (404)**, nunca prohibido (403):
  quien pregunta no tiene por qué enterarse de que ese id existe en otro lado.
- `findFirst` con el filtro de negocio, no `findUnique` solo por id o por serial.

## Roles

- Una ruta solo para el dueño lleva `@UseGuards(StaffAuthGuard, OwnerGuard)`,
  en ese orden. Ocultarla en el panel no protege nada.
- El rol de un usuario nunca sale del body. Lo fija el servicio.

## Saldo y movimientos

- El saldo de un `Pass` se cambia **solo** a través del patrón de
  `PassesService.commit()`: `updateMany` condicionado al saldo que se leyó, más
  el `Transaction`, dentro de un `$transaction`.
- Nunca un `update` directo sobre `balance` o `rewardsReady`.
- Nunca se edita ni se borra un `Transaction`. Un error se corrige con otro
  movimiento (`ADJUST`).

## Servicios externos

- **Un servicio externo no hace fallar una operación que ya se guardó.** El
  aviso a la billetera va después del sello, con tope de tiempo, y su error se
  registra y se traga (`WalletNotifierService`).
- Se espera la llamada, no se lanza en segundo plano: en serverless el proceso
  puede congelarse al salir la respuesta.
- Una integración se activa sola cuando tiene todas sus variables, y sin ellas
  responde 501 en lo suyo sin tumbar el resto.
- En los tests no se llama a nadie: `fetch` se reemplaza con `vi.stubGlobal` y
  el cliente de APNs con `overrideProvider`.

## Base de datos

- Todo acceso pasa por Prisma.
- Cambios de schema con `prisma migrate dev` (`npm run db:migrate`), no con
  `db push`. Las migraciones se commitean.
- Producción corre `prisma migrate deploy` antes de arrancar la app.
- Todo modelo lleva `createdAt`. Los que se editan llevan además
  `updatedAt @updatedAt`.
- **Una regla que cuenta filas antes de insertar** (el freno de mensajes, el
  tope de usos de un cupón) va en una transacción `Serializable`, reintentada
  cuando `isWriteConflict()` reconoce el choque (`src/prisma/write-conflict.ts`).
  Con el aislamiento por defecto, dos peticiones a la vez cuentan lo mismo y
  pasan las dos (`NotificationsService.reserve`, `CouponsService.reserve`).
- **El choque no siempre llega como `P2034`.** Prisma lo traduce así cuando
  salta en una consulta; si salta al hacer `COMMIT`, llega como un
  `DriverAdapterError` del adaptador `pg`, de tipo `TransactionWriteConflict`.
  Revisar solo `P2034` convierte ese caso en un 500.

### Borrar un negocio

**Un `Business` con movimientos no se borra con un solo `delete`.** Postgres
rechaza el borrado con `Transaction_passId_fkey`, aunque todas las relaciones
estén en cascada. Cada `Transaction` cuelga del negocio por dos caminos que la
ponen en `NULL` (`staffId` y `branchId`) y por uno que la borra (`passId`): el
segundo `SET NULL` sobre la misma fila vuelve a validar `passId` cuando su
`Pass` ya no existe. Se borran antes los `Transaction` del negocio y después el
`Business`, en la misma transacción (`prisma/demo-data.ts`).

## Datos personales

- Teléfono, correo y fecha de nacimiento no se escriben en logs ni en mensajes
  de error, y no viajan en la URL. Una búsqueda que puede llevar un teléfono va
  por `POST`, en el body (`POST /customers/search`).
- Una respuesta lleva de `Customer` solo los campos que la pantalla necesita:
  `select` explícito, no la fila entera.
- `consentAt` y `consentText` se escriben al crear el cliente y no se
  sobrescriben.
- La tarjeta en la billetera lleva el nombre del cliente y nada más: ni
  teléfono ni correo.
- Borrar los datos de un cliente es borrar su `Customer`, no vaciar campos. Sus
  tarjetas quedan anuladas y sin dueño, con sus movimientos
  (`modulo_clientes.md`): toda consulta que pasa por `pass.customer` cuenta con
  que sea `null`.

## Validación y errores

- Toda entrada se valida con un DTO.
- Las excepciones de dominio extienden una excepción HTTP de Nest
  (`BadRequestException`, `NotFoundException`…), nunca `Error` a secas.
- En un `catch` de servicio, dejar pasar lo que ya es HTTP antes de envolver:
  `if (error instanceof HttpException) throw error;`. Si no, un 400 con un
  mensaje útil se vuelve un 500 genérico.
- Los mensajes de error van en español y dicen qué hacer. `class-validator`
  responde en inglés por defecto: los campos que el cliente final llena llevan
  `message` propio.

## Naming

- Archivos: kebab-case, con el sufijo del recurso de Nest (`passes.service.ts`).
- Funciones: camelCase. Constantes: SCREAMING_SNAKE_CASE.
- Tipos e interfaces: PascalCase, sin prefijo.
- El código va en inglés; los textos que ve el usuario, en español.

## Tests

Dos capas, las dos con **Vitest**:

- **Unitarios** — `*.spec.ts` junto al código que prueban, en `src/`. Sin base
  de datos. `npm test`.
- **E2E** — `test/*.e2e-spec.ts`, con Supertest sobre la app de Nest completa y
  una base Postgres real (`fidelify_test`). `npm run test:e2e`.
  - La app se arma con `createTestApp()` (`test/helpers/app.ts`), que aplica
    `configureApp()`: el mismo prefijo `/api` y el mismo `ValidationPipe` que
    producción.
  - Cada spec llama a `resetDatabase()` en su `beforeEach` y crea lo que
    necesita con `createBusiness()` (`test/helpers/fixtures.ts`).
  - **Toda ruta que toca datos de un negocio lleva un test con dos negocios**,
    que compruebe que el segundo no se ve ni se modifica.
  - **Un test de operaciones simultáneas llama al servicio, no a HTTP**: por
    Supertest cada petición llega cuando la anterior ya terminó. Y antes de la
    carrera abre una conexión por participante (`pg_sleep` en paralelo): si
    no, la primera termina antes de que las demás se conecten, y el test pasa
    aunque la regla no funcione (`test/notifications.e2e-spec.ts`,
    `test/coupons.e2e-spec.ts`).
  - **Los tests no dependen del `.env` de quien los corre.** `test/test-env.ts`
    fija cada variable que cambia el comportamiento, y deja en blanco las de
    Wallet para que las credenciales reales nunca firmen nada en un test.
  - La configuración se lee **cuando carga el módulo de la app**, no después.
    Un spec que necesita variables propias las pone en `process.env` y recién
    entonces importa la app, con `await import('./helpers/app.js')`
    (`test/wallet.e2e-spec.ts`). Cambiarlas después de un `import` estático no
    tiene efecto.

## Calidad

- Sin código comentado. Sin imports ni variables sin usar.
- Funciones de menos de 50 líneas cuando se pueda.

### Comentarios

- **Los comentarios se escriben en inglés**, aunque la documentación esté en
  español.
- Escribir el **mínimo**. Por defecto, ninguno.
- Nunca describir *qué* hace el código ni narrar los pasos: el código ya lo dice.
- Comentar solo un **porqué** no obvio: una decisión, un workaround, una
  restricción externa, o algo fácil de romper sin darse cuenta.
- Preferir un nombre claro a un comentario. Ante la duda, no comentar.

## Deuda

Se paga por arrastre: el archivo que se toca por otra razón sale cumpliendo. No
se abren PRs masivos de limpieza.

| Qué | Dónde |
|---|---|
| Comentarios en español y docstrings que narran | `src/public/`, `src/common/`, `src/config/` |
| `Branch` y `Customer` se editan y no tienen `updatedAt` | `prisma/schema.prisma` |
| `name` y `email` responden con el mensaje en inglés de `class-validator` | `src/public/join.dto.ts` |
| `Business.logoUrl` ya no se lee: el logo vive en `BusinessLogo`. Se borra la columna cuando se confirme que ninguna fila de producción tiene un valor | `prisma/schema.prisma` |

## Documentación de agente

- `agent/features/*.md` describen cómo funciona un módulo *hoy*: modelos,
  reglas, fórmulas, mapa de archivos. Nunca un changelog: nada de "antes de
  esto…", "se corrigió", ni referencias a un PR o a un bug pasado. Si una regla
  necesita justificarse, se explica la restricción, no su historia.
- Una regla que aplica a más de un módulo va en este archivo, no en el doc de
  una feature.
