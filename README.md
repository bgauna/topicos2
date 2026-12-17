# Ticketera virtual

Trabajo Final de Tópicos II — 2026. Responsables: **Briant + Fernando**.

Proyecto de una plataforma de venta de entradas para eventos. El Cliente consulta eventos, reserva y compra tickets. El Event Owner administra y publica sus eventos. El Administrador gestiona usuarios, roles y operaciones autorizadas. El objetivo es mantener la integridad del inventario bajo concurrencia y ampliar el sistema con recomendaciones, devoluciones y venta masiva.

**Estado actual.** La Fase 0 está cerrada y la planificación de la Etapa I está aprobada e integrada en `stage/core-ticketing` mediante el PR documental #3. El change activo es `core-ticketing`. Las fundaciones del monorepo y su cierre están integrados mediante los PR #4 y #5. G02 incorpora la infraestructura local de PostgreSQL y NATS JetStream y los objetos piloto por propietario. Las etapas II y III corresponden a incrementos posteriores. [Cierre de Fase 0](docs/preparation/closure.md) · [Verificación del entorno](docs/preparation/environment.md)

## Arquitectura y etapas

La arquitectura aceptada separa responsabilidades por servicio. La Web consume APIs a través del Gateway. Identity gestiona identidad y roles. Catalog administra eventos. Ticketing es propietario de inventario, reservas y compras, con PostgreSQL como fuente de verdad. Los servicios persistentes usan bases propias. Los casos asíncronos usan NATS JetStream y Transactional Outbox según el diseño.

| Etapa | Change previsto | Alcance |
| --- | --- | --- |
| I · Core | `core-ticketing` | Web Vue, Gateway, Identity, Catalog y Ticketing. Identidad, eventos, inventario, reservas, compra y observabilidad. |
| II · Recomendaciones y caché | `recommendations-cache` | Recommendations, preferencias, proyecciones, Redis y vistas de recomendaciones. [Guía de demostración](docs/preparation/recommendations-closure.md) · [Acta académica](docs/preparation/acta-recommendations.md). |
| III · Escalabilidad | `scalable-sales` | Waiting Room, colas y SSE. Devoluciones en Ticketing, búsqueda avanzada en Catalog y pruebas de estrés. |

Cada etapa se gestiona como un solo change de OpenSpec. Consulta el [panorama de arquitectura](docs/architecture/overview.md), los [ADR aceptados](docs/architecture/adr/README.md) y los [controles de auditoría](docs/architecture/review-controls.md).

## Stack aprobado

- JavaScript vanilla ES6+ con ESM, Node.js **24.22.3 LTS**, Express, Vue 3 y Vite.
- PostgreSQL, Sequelize, NATS con JetStream, Redis desde II, Docker y Docker Compose.
- JWT, bcrypt, Zod, OpenAPI, Swagger UI, Pino y Server-Sent Events desde III.
- Vitest, Supertest, Testcontainers y k6 en III. npm y npm Workspaces, Git, GitHub, GitHub Actions, ESLint, Prettier y OpenSpec.

## Estructura

**Presente:** `docs/` contiene la consigna, requisitos, arquitectura, bitácora y preparación. [OpenSpec](openspec/) contiene la configuración, el [archivo de `core-ticketing`](openspec/changes/archive/2026-12-07-core-ticketing/) y las [especificaciones principales](openspec/specs/). [.agents/skills/](.agents/skills/) contiene la integración de Codex. En la raíz están esta guía, las instrucciones y la configuración básica de desarrollo.

**Objetivo conceptual** según [ADR-002](docs/architecture/adr/ADR-002.md):

| Rutas previstas | Etapa o finalidad |
| --- | --- |
| `apps/api-gateway/`, `apps/web/` | I · Entrada de APIs y Web. |
| `services/identity/`, `services/catalog/`, `services/ticketing/` | I · Servicios del Core. |
| `services/recommendations/` | II · Recomendaciones. |
| `services/waiting-room/` | III · Sala de espera. |
| `packages/contracts/`, `infra/` | Contratos y configuración de infraestructura a medida que se autoricen. |
| `.github/workflows/`, `tests/load/` | Automatización de CI en el incremento correspondiente y cargas completas en III. |

Estas rutas futuras se materializarán mediante tareas autorizadas. G01 materializa los seis workspaces del Core. Su implementación funcional corresponde a los grupos de cada componente.

## Preparar el entorno

1. Desde la raíz, activa **Node.js 24.22.3** con tu gestor de versiones o con la distribución oficial disponible para tu sistema. [.nvmrc](.nvmrc) fija la versión, y su lectura depende del gestor. Con un gestor compatible que ya tenga la versión instalada, usa `nvm use` si reconoce `.nvmrc`; en Windows con nvm-windows, indica la versión explícitamente con `nvm use 24.22.3`. El archivo por sí solo no instala ni cambia Node.js.
2. Comprueba la versión efectiva en una terminal convencional. En PowerShell, `Get-Command node` y `where.exe node` ayudan a identificar qué ejecutable tiene prioridad. La instalación de Node.js 24.22.3 se comprobó en I-005. La disponibilidad de Docker se comprueba por equipo antes de iniciar el trabajo con contenedores. [Registro de I-005](docs/preparation/environment.md#i-005--verificación-de-solo-lectura)
3. Comprueba Git, npm, Docker CLI, Docker Compose, el motor de Docker y OpenSpec 2.2.0 con los comandos de abajo. Usa `openspec.cmd` si Windows restringe el shim de PowerShell. La guía de contribución explica cómo usar las skills y la configuración existente.

```text
node --version
npm --version
git --version
docker --version
docker compose version
docker info
docker ps
openspec --version
openspec list
```

El manifiesto raíz y el workflow de CI usan la versión de Node.js fijada en `.nvmrc`. [.nvmrc](.nvmrc) · [Distribución oficial Node.js 24.22.3 LTS](https://nodejs.org/en/download/archive/v24.22.3) · [Contribución y uso de OpenSpec](CONTRIBUTE.md)

## Comandos de desarrollo de G01

| Comando | Comprobación |
| --- | --- |
| `npm ci` | Instala las dependencias a partir del lockfile y enlaza los workspaces. |
| `npm run lint` | Comprueba los archivos JavaScript de G01. |
| `npm run format:check` | Comprueba formato de código, manifiestos y configuración de CI. |
| `npm run config:check` | Verifica la coincidencia entre `.nvmrc`, el manifiesto raíz y Node.js en ejecución. |
| `npm test` | Ejecuta las pruebas unitarias de los contratos de configuración. |
| `npm run openspec:check` | Valida estrictamente las especificaciones, los changes activos y las tareas de los changes archivados con OpenSpec 2.2.0. |

[Bitácora de G01](docs/bitacora/I-006.md)

## Infraestructura local de G02

G02 incorpora PostgreSQL y NATS JetStream en Docker Compose, con volúmenes separados, red privada y bases propietarias para Identity, Catalog y Ticketing. Consulta el [procedimiento comprobado](infra/README.md) para arrancar, migrar, verificar aislamiento y retomar el entorno conservando sus datos.

## Frontera HTTP de G03

API Gateway, Identity, Catalog y Ticketing exponen `GET /health/live` y `HEAD /health/live`. La sonda comprueba que el proceso HTTP responde. Los puertos locales por defecto son 3000, 3001, 3002 y 3003, respectivamente. Cada proceso escucha en `127.0.0.1` y admite `PORT` validado al arrancar.

```bash
npm start --workspace @ticketera/api-gateway
curl -i http://127.0.0.1:3000/health/live
npm run contracts:check
```

`@ticketera/contracts` conserva la validación de configuración y exporta los esquemas de transporte y el adaptador Express común por rutas de importación separadas. Los componentes crean sus propias aplicaciones. El listener queda separado para probarlas mediante Supertest. Los casos de uso de negocio y las fronteras de confianza entre componentes corresponden a grupos posteriores.

El adaptador valida parámetros, query, cuerpo y cabeceras declarados por cada ruta mediante Zod. En rutas con cuerpo JSON, el límite inicial de **16 KiB** acota memoria de parsing; para G03 se prueba con fixtures. El adaptador rechaza tipos de contenido distintos de JSON, cuerpos comprimidos y JSON inválido con HTTP 400 y códigos diferenciados. El límite de 16 KiB es inclusivo. Un cuerpo que lo supera devuelve HTTP 413 con el código `BODY_TOO_LARGE`. Los errores devuelven únicamente `code`, `message` y `requestId`, con mensajes de catálogo.

La recepción captura `process.hrtime.bigint()`. Se registra en Pino una vez por solicitud convencional después de serializar su JSON y antes de `writeHead` y `end`. `durationMs` convierte la diferencia de nanosegundos a milisegundos. El registro incluye servicio, método, nombre seguro de ruta, estado, resultado, duración, clasificación y los dos identificadores. Los cuerpos, URLs originales y credenciales quedan fuera del registro. Los puntos de entrada crean UUID v4 propios. Solo una llamada explícitamente configurada como salto confiable puede aceptar los identificadores válidos que le entregue otro componente.

El [contrato OpenAPI](packages/contracts/openapi/core-liveness.json) describe liveness, los estados 200 y 400 y las cabeceras de trazabilidad. `npm run contracts:check` ejecuta Redocly y prueba los esquemas, ejemplos negativos y respuestas reales. Los escenarios de autenticación, autorización, propagación y errores de negocio residen en fixtures de prueba.

## Identity en G04

En la red privada de desarrollo, ejecutar el aprovisionamiento y el piloto de G02 según [infraestructura](infra/README.md). Desde un entorno Node con acceso privado a PostgreSQL, establecer `IDENTITY_DB_HOST` y, si corresponde, `IDENTITY_DB_PORT` (5432 por defecto). La base es `identity_db`. Inyectar las credenciales mediante el mecanismo de configuración del entorno.

| Operación | Comando | Variables específicas |
| --- | --- | --- |
| Comprobar adopción del piloto | `npm run migrate -w @ticketera/identity -- --pilot-only` | `IDENTITY_MIGRATION_PASSWORD`, para `identity_migrator`. |
| Aplicar migraciones de negocio | `npm run migrate -w @ticketera/identity` | `IDENTITY_MIGRATION_PASSWORD`. |
| Inicializar Administrador | `npm run seed -w @ticketera/identity` | `IDENTITY_RUNTIME_PASSWORD`, `IDENTITY_SEED_EMAIL` y `IDENTITY_SEED_PASSWORD`. |
| Iniciar Identity | `npm start -w @ticketera/identity` | `IDENTITY_RUNTIME_PASSWORD`, configuración JWT e interna. `PORT` admite un puerto local; por defecto escucha en `127.0.0.1:3001`. |
| Probar Identity contra PostgreSQL | `npm run test:integration` | Docker accesible. Crea y detiene contenedores exclusivos con un puerto efímero de loopback. |
| Verificar contratos | `npm run contracts:check` | Herramientas del repositorio instaladas con `npm ci`. |

El ejecutor Sequelize consulta `migration."SequelizeMeta"` y comparte la guarda transaccional del piloto. Las migraciones de negocio residen en [business-migrations](services/identity/business-migrations), fuera del recorrido G02. El listener comprueba conectividad y esquema al arrancar. Usa `identity_runtime`; la migración y el seed se ejecutan explícitamente. El seed preserva una cuenta ADMIN compatible y rechaza colisiones o cambios de contraseña.

Identity monta registro y login en `/api/v1/auth`, promoción en `PATCH /api/v1/admin/users/{id}/role` y autorización en `GET /internal/v1/users/{id}/authorization`. El [contrato OpenAPI](packages/contracts/openapi/identity.json) distingue las credenciales de usuario e internas. El registro asigna CLIENT, aplica trim y minúsculas al email y PostgreSQL garantiza su unicidad. bcrypt usa costo 12 y acepta de 1 a 72 bytes UTF-8 de contraseña, incluidos los espacios que el usuario entregue. El JWT RS256 dura 15 minutos con 30 segundos de tolerancia. `auth_version` se representa como cadena decimal exacta de PostgreSQL a JWT y JSON.

La configuración JWT requiere `IDENTITY_JWT_ISSUER`, `IDENTITY_JWT_AUDIENCE`, `IDENTITY_JWT_KID`, `IDENTITY_JWT_PRIVATE_KEY` (PEM privado) y `IDENTITY_JWT_PUBLIC_KEYS` (objeto JSON de kid a PEM público). Distribuir la clave pública nueva antes de activarla para firma y mantener la anterior hasta que venzan sus tokens y la tolerancia. El material privado permanece en Identity.

`IDENTITY_INTERNAL_CLIENTS` es un arreglo JSON de registros `id`, `token` y `permissions`. Identity deniega por defecto. Configurar `api-gateway` con los permisos correspondientes `identity:register`, `identity:login` e `identity:promote`. Los consumidores autorizados de privilegios usan sus propias credenciales y el permiso `identity:authorization:read`. Cada par origen/destino requiere un token distinto y rotación coordinada. El salto usa `X-Identity-Service-Id` y `X-Identity-Service-Token`. Mantener los tokens fuera de URLs, repositorio y logs.

## Gateway en G05

`npm start -w @ticketera/api-gateway` inicia el Gateway local en `127.0.0.1` y usa `PORT` o 3000. Configurar `GATEWAY_IDENTITY_ORIGIN`, `GATEWAY_IDENTITY_SERVICE_TOKEN`, `GATEWAY_JWT_ISSUER`, `GATEWAY_JWT_AUDIENCE` y `GATEWAY_JWT_PUBLIC_KEYS`. El último valor es un objeto JSON de IDs de clave a PEM públicos. El token de servicio corresponde a la entrada `api-gateway` de Identity. HTTP interno se admite en loopback para desarrollo. Para destinos fuera de loopback se requiere HTTPS con certificados confiables.

| Ruta pública | Autenticación de usuario | Destino |
| --- | --- | --- |
| `GET /health/live` y `HEAD /health/live` | Visitante | Gateway |
| `POST /api/v1/auth/register` | Visitante | Identity |
| `POST /api/v1/auth/login` | Visitante | Identity |
| `PATCH /api/v1/admin/users/{id}/role` | JWT; Identity verifica el privilegio ADMIN vigente | Identity |

Gateway crea los identificadores al recibir cada solicitud pública, asigna un Request ID a cada intento HTTP y mantiene el Correlation ID en los saltos autenticados. Los receptores solo adoptan trazas internas después de autenticar al servicio emisor. La consulta `GET /internal/v1/users/{id}/authorization` pertenece a Identity y requiere la credencial de un consumidor autorizado.

El presupuesto global es 3000 ms. Conexión y lectura interna quedan limitadas a 300 y 800 ms, truncadas al remanente. Identity aplica límites locales de guarda y ejecución SQL de 300 y 700 ms. Registro, login y promoción se envían una sola vez. Una escritura enviada cuyo resultado queda sin confirmar devuelve `504 RESULT_UNKNOWN`. Una dependencia indisponible antes de confirmar o enviar una operación devuelve `503 DEPENDENCY_UNAVAILABLE` según el contrato.

Consultar el [contrato OpenAPI público](packages/contracts/openapi/gateway.json) y el [contrato de Identity](packages/contracts/openapi/identity.json). `npm run test:integration` ejecuta las suites de Identity y el recorrido Gateway–Identity con listeners HTTP separados y PostgreSQL en contenedores temporales.

## Catalog en G06

Aprovisionar el entorno G02 y aplicar su piloto antes de ejecutar `npm run migrate -w @ticketera/catalog`. El comando usa `CATALOG_DB_HOST`, `CATALOG_DB_PORT` (5432 por defecto) y `CATALOG_MIGRATION_PASSWORD`. Adopta `migration."SequelizeMeta"` y aplica la migración comercial mediante Sequelize. Mantener separados los roles migrator y runtime.

`npm start -w @ticketera/catalog` escucha en loopback con `PORT` o 3002. El proceso requiere `CATALOG_DB_HOST`, `CATALOG_DB_PORT`, `CATALOG_RUNTIME_PASSWORD`, `CATALOG_JWT_ISSUER`, `CATALOG_JWT_AUDIENCE` y `CATALOG_JWT_PUBLIC_KEYS`. Configurar `CATALOG_IDENTITY_ORIGIN` y `CATALOG_IDENTITY_SERVICE_TOKEN` para el cliente `catalog` con `identity:authorization:read`. Catalog configura los consumidores en `CATALOG_INTERNAL_CLIENTS` con el arreglo JSON de credenciales y permisos. El Gateway usa `GATEWAY_CATALOG_ORIGIN` y `GATEWAY_CATALOG_SERVICE_TOKEN`, distintos de su credencial para Identity. Asignar al emisor `api-gateway` los permisos de Catalog adecuados: `catalog:event:create`, `catalog:event:edit`, `catalog:event:list` y `catalog:event:detail`.

El Event Owner crea borradores propios. Un administrador vigente puede consultar y editar borradores existentes conforme a sus facultades; la creación en nombre de otro propietario requiere una definición explícita. Las fechas se reciben con offset y una zona IANA de presentación. Se guardan como `timestamptz(3)` y se devuelven en UTC con milisegundos. Las ediciones requieren revisión esperada; un cambio semánticamente equivalente conserva la revisión y el outbox. Los listados privados se ordenan por fecha e ID, traen participantes ordenados y paginan por un cursor anclado y ligado al actor y su rol. El límite es 25 por defecto, hasta 100 y sujeto al tamaño máximo de respuesta. Una modificación concurrente del ancla puede invalidar un cursor.

El outbox guarda un `CatalogEventRevised v1` validado en el mismo commit de cada alta o edición material. El subject previsto es `core.catalog.event.revised.v1`; su [esquema JSON](packages/contracts/schemas/catalog-event-revised.v1.json) documenta la estructura y Zod verifica además la coherencia entre revisiones, acción y estado. El payload usa solo identidad, título, categoría, ubicación, presentación temporal, revisión y estado comerciales. Una evolución aditiva requiere desplegar lectores compatibles antes de emitir campos nuevos; una ruptura requiere otra versión del subject.

La API de preparación gestiona estado DRAFT, mientras que la coordinación comercial se implementa en grupos posteriores. Las fases persistentes de intención en G06 representan únicamente ciclo de vida: ACTIVE ocupa el cupo único del evento; COMPLETED y REJECTED son terminales. Las fases de comandos se concretarán con el coordinador. Los registros del outbox quedan PENDING incluso con NATS detenido. El job de Calidad ejecuta la integración real vía `npm run test:integration`. [Contrato interno de Catalog](packages/contracts/openapi/catalog.json)

## Ticketing en G07

Aprovisionar el piloto G02 y ejecutar `npm run migrate -w @ticketera/ticketing` con `TICKETING_DB_HOST`, `TICKETING_DB_PORT` (5432 por defecto) y `TICKETING_MIGRATION_PASSWORD`. Sequelize adopta `migration."SequelizeMeta"`. El runtime utiliza `TICKETING_RUNTIME_PASSWORD` y escucha en loopback en `PORT` o 3003 al ejecutar `npm start -w @ticketera/ticketing`.

Ticketing verifica JWT con `TICKETING_JWT_ISSUER`, `TICKETING_JWT_AUDIENCE` y `TICKETING_JWT_PUBLIC_KEYS` (JSON de claves públicas). Configurar `TICKETING_IDENTITY_ORIGIN` y `TICKETING_IDENTITY_SERVICE_TOKEN` para el permiso `identity:authorization:read`. Para Catalog, usar `TICKETING_CATALOG_ORIGIN` y `TICKETING_CATALOG_SERVICE_TOKEN` y registrar Ticketing con el permiso exclusivo `catalog:inventory:authority` en Catalog. Gateway usa `GATEWAY_TICKETING_ORIGIN` y `GATEWAY_TICKETING_SERVICE_TOKEN`; la entrada `api-gateway` en `TICKETING_INTERNAL_CLIENTS` necesita `ticketing:inventory:write`. Cada salto usa credenciales propias.

El `PUT /api/v1/owner/events/{id}/inventory` configura las zonas indicadas. Las demás permanecen intactas. Una lista de asientos incluida representa los asientos deseados de la zona; al omitirla se preservan. Los asientos que mantienen su código conservan su UUID. Un cambio de modalidad preactivo reemplaza la zona solo si está libre de compromisos y referencias. La configuración inicial exige revisión `"0"` y deja la puerta cerrada. Cada PUT confirmado consume una revisión de configuración. Solo un cambio efectivo de precio incrementa la revisión de precio de la zona existente. Ambas revisiones son cadenas decimales exactas. El precio se recibe y devuelve como cadena de dos decimales, de `0.01` a `92233720368547758.07` ARS.

Los cambios estructurales de inventario activo devuelven `409 CRITICAL_CHANGE_REQUIRES_OPERATION`, incluso si la puerta está cerrada. Al editar un borrador, la capacidad general sigue siendo al menos la suma comprometida y los asientos HELD y SOLD se preservan. Los conflictos con compromisos devuelven `409 CONFLICT`. Las ocupaciones se leen dentro de la guarda exclusiva de puerta y de los asientos, que excluye otros escritores que cumplan DT-I-003. Un timeout de escritura potencialmente aplicada devuelve `504 RESULT_UNKNOWN`. El PUT no reenvía la escritura.

La evidencia de reservas, intentos y compras de G07 procede de fixtures relacionales del migrator. Sirve para probar restricciones y conservación de compromisos. La coordinación de apertura, las reservas, la expiración y la compra se implementarán en etapas posteriores. [OpenAPI de Ticketing](packages/contracts/openapi/ticketing.json) · [OpenAPI público](packages/contracts/openapi/gateway.json)

## Publicación coordinada en G08

Ejecutar las migraciones de Catalog y Ticketing antes de iniciar ambos procesos. Configurar en Catalog `CATALOG_TICKETING_ORIGIN` y `CATALOG_TICKETING_SERVICE_TOKEN` para habilitar el reanudador. El token pertenece al cliente `catalog` en `TICKETING_INTERNAL_CLIENTS` y requiere `ticketing:command:write`, `ticketing:command:read` y `ticketing:sale:read`. En `CATALOG_INTERNAL_CLIENTS`, agregar `catalog:command:authorize` al cliente `ticketing` y `catalog:publication:write` y `catalog:publication:read` al cliente `api-gateway`. Cada sentido de comunicación usa su propia credencial.

### Devoluciones por ticket

Instalar las migraciones `005-refund-date.sql` de Catalog y `008-refunds.sql` de Ticketing antes de habilitar las rutas. El entorno Compose configura los permisos. Para un arranque manual, asignar `ticketing:refund-date:gate` y `ticketing:refund-date:fence` al cliente Catalog, y `catalog:refund-date:read` al cliente Ticketing. Gateway requiere `ticketing:refund:request`, `ticketing:refund:history`, `ticketing:refund:list` y `ticketing:refund:decide`. Ticketing comprueba identidad vigente, rol y titularidad.

Cliente solicita mediante `POST /api/v1/tickets/{id}/refunds` con `Idempotency-Key` y consulta por `GET` en el mismo recurso. Administrador lista mediante `GET /api/v1/admin/refunds` y resuelve mediante `POST /api/v1/admin/refunds/{id}/decision`. Catalog cerca las admisiones antes de publicar una nueva fecha y reanuda la coordinación por identidad estable. Si falta una fecha verificable o hay una transición pendiente, Ticketing rechaza la admisión con `503`. Una solicitud ya registrada conserva su fecha de evaluación.

`npm run infra -- provision-stream` provisiona también `REFUND_EVENTS`. El hecho [RefundConfirmed v1](packages/contracts/schemas/refund-confirmed.v1.json) se publica con Event ID estable y ACK en ese stream. La compra y sus importes históricos se conservan para auditoría y Recommendations. El reintegro se simula dentro de la misma transacción que invalida el ticket y repone una unidad.

### Búsqueda avanzada

Ejecutar `006-event-search.sql` mediante el migrador de Catalog antes de exponer la ruta. La migración verifica PostgreSQL UTF-8 con la colación ICU raíz y materializa las columnas indexadas para los registros existentes. Para catálogos grandes, planificar una ventana de mantenimiento para el backfill. Una actualización de Unicode o ICU requiere revisar la normalización y regenerar las columnas y los índices. El cliente Gateway necesita el permiso interno `catalog:public:search`, incluido en el entorno Compose.

`GET /api/v1/events/search?category=musica&organizer=pena&limit=20` busca eventos publicados, incluso con venta cerrada. Combina filtros con AND. El inicio temporal es inclusivo y el fin exclusivo. Ambos requieren offset explícito. Catalog devuelve la puntuación y, cuando hay más resultados, un cursor autenticado para continuar con los mismos filtros. El cursor mantiene la paginación determinista sobre datos estables. El estado efectivo de venta se consulta desde el detalle.

El `PUT /api/v1/owner/events/{id}/operations/{operationId}` admite `PUBLISH`, la revisión comercial esperada en formato decimal y un objeto `payload` vacío. Conservar el UUID de operación para consultar el estado con GET o repetir el PUT con los mismos datos. Un 202 acredita la aceptación persistida. Un 200 en PUT devuelve un resultado terminal. Un 504 `RESULT_UNKNOWN` permite consultar la misma identidad. El resultado diferencia los acuses históricos de la puerta actual. Las consultas y repeticiones públicas requieren privilegios vigentes.

Ticketing prepara bajo guarda exclusiva cuando el evento conserva al menos una unidad libre y habilitada en el conjunto de zonas. Catalog confirma `PUBLISHED`, la revisión y el outbox en su propia transacción. Ticketing abre después de contrastar el acuse de preparación y la evidencia persistida de publicación. El reanudador retoma fases pendientes después de un reinicio. El envío del outbox a JetStream corresponde a G13.

[Contrato público](packages/contracts/openapi/gateway.json) · [Catalog](packages/contracts/openapi/catalog.json) · [Ticketing](packages/contracts/openapi/ticketing.json)

## Circuito de venta del Core

Aplicar las migraciones de Ticketing antes de arrancar su servidor. El servidor ejecuta expiración y limpieza de claves con `TICKETING_EXPIRATION_BATCH` (50) y `TICKETING_EXPIRATION_INTERVAL_MS` (1000). `TICKETING_RESERVATION_TTL_SECONDS` fija la vigencia de reservas nuevas (600). PostgreSQL determina los instantes efectivos.

Agregar a las ACL existentes de Catalog los permisos `catalog:public:list`, `catalog:public:detail` y `catalog:sale:read` para Gateway, y `catalog:sale:read` para Ticketing. En Ticketing, Gateway requiere `ticketing:inventory:read`, `ticketing:inventory:public`, `ticketing:reservation:create`, `ticketing:reservation:read`, `ticketing:confirmation:create`, `ticketing:attempt:read`, `ticketing:purchase:read`, `ticketing:tickets:list` y `ticketing:tickets:detail` conforme a las operaciones habilitadas.

El catálogo público consulta únicamente eventos PUBLISHED. La disponibilidad es orientativa. Para reservar se envían líneas con cantidad, zona, asiento cuando aplica, precio ARS y revisión de precio de la misma consulta. La confirmación académica acepta `APPROVAL_PATH` o `DECLINE_PATH`, `contractVersion: 1`, un UUID `attemptRef` y `Idempotency-Key`. Con un resultado incierto se conservan ambos identificadores para la consulta o repetición compatible. La compra, los tickets y el hecho pendiente `PurchaseConfirmed v1` se confirman juntos. El despacho a JetStream corresponde a G13.

[OpenAPI del Gateway](packages/contracts/openapi/gateway.json) · [Contrato PurchaseConfirmed v1](packages/contracts/schemas/purchase-confirmed.v1.json)

## Integración y operación del Core

Aplicar las migraciones de ambos propietarios y ejecutar `npm run infra -- provision-stream <proyecto>` desde la red de infraestructura. Configurar `CATALOG_NATS_URL` y `CATALOG_NATS_PASSWORD` en Catalog, y `TICKETING_NATS_URL` y `TICKETING_NATS_PASSWORD` en Ticketing. Si se omiten ambas variables de un servicio, los hechos siguen persistiendo y quedan pendientes de despacho. Una vez configurados, los publicadores reclaman lotes por token y lease, conservan el Event ID como `Nats-Msg-Id` y marcan `SENT` solo tras un ACK válido con lease vigente.

El stream `CORE_EVENTS` recibe `core.catalog.event.revised.v1` y `core.ticketing.purchase.confirmed.v1`. Si el broker falla o alcanza el límite de almacenamiento, observar el volumen y la antigüedad de pendientes desde el diagnóstico administrativo. Tras restablecer capacidad o conexión, los publicadores retoman los pendientes y los leases vencidos. Un ACK perdido puede producir otra entrega fuera de la ventana de deduplicación. El consumidor de integración coteja las identidades. Cualquier consumidor con efectos de negocio debe deduplicar en su propia transacción.

La ruta de operaciones del propietario admite también `TEMPORARY_CLOSE`, `FINISH`, `CANCEL`, `REOPEN` y `CRITICAL_INVENTORY_CHANGE`. El cambio crítico recibe en `payload` el cuerpo de configuración de inventario y su revisión esperada. Si su preparación es incompatible, se revierte la configuración y la puerta queda cerrada. Una cancelación con compras confirmadas devuelve el rechazo durable `409 EVENT_HAS_CONFIRMED_SALES`; la misma identidad permite consultar el rechazo. Cerrar o reabrir conserva los compromisos y los precios congelados.

Administración expone `GET /api/v1/admin/users`, `GET /api/v1/admin/users/{id}`, `GET /api/v1/admin/events`, `GET /api/v1/admin/sales` y `GET /api/v1/admin/operations`. La promoción mantiene su ruta y reglas. Agregar a la credencial de Gateway los permisos `identity:admin:users`, `identity:admin:user`, `identity:admin:diagnostics`, `catalog:admin:events`, `catalog:admin:diagnostics`, `ticketing:admin:sales` y `ticketing:admin:diagnostics` en el propietario correspondiente. El diagnóstico exige autorización vigente de Identity y devuelve `PARTIAL` con el propietario inaccesible en `null` si falla Catalog o Ticketing. Las ventas e historial se consultan por API y mantienen sus reglas de integridad.

Swagger UI se sirve en `/docs` del Gateway con recursos locales, JWT para las rutas protegidas y el OpenAPI público. Las credenciales internas se configuran únicamente entre servicios. Durante una actualización, aplicar primero las migraciones incrementales, desplegar los propietarios y Gateway, y conceder sus permisos antes de habilitar las operaciones nuevas. Los flujos anteriores de publicación mantienen su forma durante el solapamiento.

## Documentación

### Web y comprobación de la Etapa I

`npm run build:web` genera las vistas funcionales y los mockups. Para desarrollo, ejecutar `npm run dev -w @ticketera/web` y configurar `CORE_GATEWAY_ORIGIN` si Gateway escucha fuera de `http://127.0.0.1:3000`. La navegación pública empieza en `/eventos` y los [mockups](docs/evidence/core/README.md) se abren en `/mockups/`.

Gateway necesita `identity:session` en la credencial de su salto a Identity. La vista consulta `GET /api/v1/auth/session` para presentar el rol vigente. Tras recargar se requiere iniciar sesión nuevamente. Si se perdió la respuesta a un pago, la reserva permite consultar o repetir el mismo intento mientras se conserven sus referencias. Una consulta sin resultado mantiene la incertidumbre. El historial de entradas representa únicamente compras confirmadas.

`npm run test:core` requiere Docker Linux, Compose, OpenSSL y Chromium. Genera un proyecto aislado, aprovisiona PostgreSQL y JetStream, aplica las migraciones, siembra el Administrador y verifica los tres recorridos en el navegador. La suite reconstruye únicamente Catalog, comprueba la continuidad de Identity y la recuperación de la ruta dependiente. Los diagnósticos de Testcontainers verifican ambos motores. El resultado y las capturas funcionales se guardan en el artefacto de CI `core-verificacion`; localmente las capturas aparecen en `reports/core` o en `CORE_EVIDENCE_DIR`.

El perfil de despliegue [base y Core](infra/core.compose.yaml) utiliza una CA para los saltos HTTPS entre servicios. Mantener las claves privadas y las credenciales de servicios fuera de Git. El ensayo prepara identidades efímeras, abre Web y Gateway en puertos de loopback y detiene los recursos de su proyecto al terminar. Las instrucciones y el estado de cierre académico están en el [acta de la Etapa I](docs/preparation/acta-core.md).

- [Consigna académica](docs/sources/trabajo-final-topicos-ii-2026.pdf) y [requisitos consolidados](docs/requirements.md).
- [Guía de contribución](CONTRIBUTE.md) e [instrucciones para agentes](AGENTS.md).
- [Índice de bitácora](docs/bitacora/indice.md) y [plantilla](docs/bitacora/plantilla.md).
