# Design

## Context

I-003 diseña el Core sobre [proposal](proposal.md) y las nueve especificaciones aprobadas en `2d533b3ed1209e6fd8cf6da5365da334e85d4c03`. El repositorio parte sin aplicación ni datos. La [consigna](../../../../docs/sources/trabajo-final-topicos-ii-2026.pdf), los [requisitos](../../../../docs/requirements.md) y los [ADR aceptados](../../../../docs/architecture/adr/README.md) conservan autoridad. AP-021 a AP-026 aprueban la línea base y autorizan este diseño. Las decisiones DT-I son propuestas para revisión, las PN-I-001 a PN-I-005 fueron aprobadas mediante AP-027 a AP-031 y están consolidadas en este diseño y las garantías aprobadas permanecen vigentes.

## Goals / Non-Goals

**Goals:** Diseñar contratos, datos, transacciones, recuperación, seguridad, observabilidad, Web, entorno y verificación de I. CA-RNF-002-02 y CA-RNF-004-01 requieren evidencia de diseño. Cada OBS conserva la verificación pendiente.

**Non-Goals:** Implementación, tareas, nuevos ADR, pagos reales, recomendaciones y caché, Redis, proyecciones de producto, cola, SSE, devoluciones, búsqueda avanzada y estrés de III. Se preserva la concurrencia obligatoria del Core.

## Decisions

### DT-I-001 · Componentes, workspaces y propiedad

Se conservan ADR-001 a ADR-005, ADR-012, DF-011, DF-012 y AMB-005. JavaScript ES6+ ESM sobre Node.js 24.22.3. Express para APIs, Sequelize y migraciones versionadas para persistencia propietaria, Vue 3 con Vite para Web. Se conserva el monorepo npm Workspaces por trazabilidad y contratos, con despliegues independientes. Alternativas descartadas para I: procesos con bases compartidas, servicios separados de pago o reserva, y modelos de dominio en paquetes compartidos.

| Ruta futura | Responsabilidad |
| --- | --- |
| apps/api-gateway | HTTP público, autenticación, encaminamiento, correlación, adaptación de errores, composición de lecturas y bitácora. Sin datos transaccionales. |
| apps/web | Vistas y cliente HTTP al Gateway. |
| services/identity | Usuarios, credenciales, roles, seed y verificación vigente. Escribe identity_db. |
| services/catalog | Metadatos, propiedad, ciclo comercial y coordinación. Escribe catalog_db. |
| services/ticketing | Inventario, precios, puerta efectiva, reservas, pagos, compras, tickets e idempotencia. Escribe ticketing_db. |
| packages/contracts | Contratos versionados, validación Zod y tipos de error de transporte en JS. Sin modelos, conexiones o lógica de dominio. |
| infra, docs/mockups, .github/workflows | Compose y configuración, evidencia visual y CI, respectivamente. |

Cada workspace Node separa adaptadores HTTP, casos de uso y repositorios. Modelos y migraciones viven en el servicio propietario, como sus suites unitarias, HTTP e integración. Variables y secretos se inyectan por proceso. En la misma instancia PostgreSQL, cada servicio recibe credenciales y permisos de su base, con rol de migración separado del de ejecución. Se revoca el acceso por defecto a bases ajenas. Referencias externas son UUID, sin FK entre bases. Evidencia CA-RNF-004-01: esta asignación, matriz HTTP y ER por servicio. CA-RNF-014-01 se prueba tras implementación.

### DT-I-002 · Modelo relacional y conservación

UUID generados por el servicio emisor y transmitidos de forma opaca. PK UUID salvo indicación. Columnas enumeradas obligatorias salvo marca «?». Instantes `timestamptz` comparados en PostgreSQL, fecha del evento ingresada con offset y zona IANA de presentación, API ISO 8601 UTC. PostgreSQL conserva la precisión temporal. Cantidades enteras positivas, sumas con tipos suficientemente amplios y dominio acotado antes de escribir. Dinero en centavos ARS, escala fija dos, `bigint`/BigInt interno y decimal textual en JSON según DT-I-006. NUMERIC se evaluó para escalas variables, innecesarias en el Core.

| Base / entidad | Campos esenciales, restricciones e índices propuestos |
| --- | --- |
| Identity · user | id, email normalizado único, password_hash bcrypt, role enum CLIENT/EVENT_OWNER/ADMIN, enabled boolean, auth_version bigint, created_at, updated_at. Índice de listado por fecha/id. Rol y credencial como atributos para un rol y una credencial por cuenta. |
| Catalog · event | id, owner_id externo, title, description, category, organizer, venue, starts_at, display_tz, state enum DRAFT/PUBLISHED/CANCELLED/FINISHED, revision bigint positiva. Índices owner_id/id y state/starts_at/id. |
| Catalog · participant | PK event_id/position, nombre, FK local event. DOM identificable en revisión, sin servicio separado. |
| Catalog · event_intent | PK operation_id UUID del solicitante, event_id FK, generation candidata, expected_revision, operation, requester_id, rol y versión verificados, authorized_at, payload/digest, phase, next_attempt_at?, last_error?, command_ids y resultados. Índice phase/next_attempt_at y una intención activa por evento. La secuencia técnica del evento es monotónica y distinta de su revisión comercial y la generación efectiva. |
| Ticketing · event_sale | PK event_id externo, generation no nula, gate CLOSED/OPEN no nula, prepared_revision?, authorized_revision?, open_evidence?, owner_id externo. OPEN exige las dos revisiones expresamente no nulas e iguales y evidencia no nula de publicación y habilitación para esa generación. |
| Ticketing · sale_command | PK command_id, event_id FK, generation, phase, digest, result, applied_at. Índice por event_id/generation. Un comando de fase por generación. |
| Ticketing · zone | PK id, event_id FK, zone_code, mode, price_minor de 1 a 9223372036854775807 centavos, currency ARS, scale 2, price_revision no nulos. Único event_id/zone_code. GENERAL requiere capacity, reserved_count y sold_count no nulos, no negativos, suma exacta dentro de capacidad. NUMBERED exige los tres nulos y usa ocupaciones. |
| Ticketing · seat | id, zone_id FK, seat_code, enabled, reservado/vendido derivado de la ocupación exclusiva. Único zone_id/seat_code. Consistencia de modalidad y evento por claves locales compuestas. |
| Ticketing · reservation | id, event_id FK, customer_id externo, state HELD/CONFIRMED/EXPIRED, created_at, expires_at, transitioned_at?. Índice parcial expires_at/id para HELD. CHECK expires_at > created_at. |
| Ticketing · reservation_line | PK id, reservation_id/event_id/zone_id/mode, quantity, price_revision, unit_minor, currency ARS, scale 2 no nulos, seat_id opcional. Claves locales compuestas verifican evento de la reserva, pertenencia y modalidad de zona, y asiento de la misma zona cuando se exige. NUMBERED exige asiento no nulo y quantity=1. GENERAL exige asiento nulo y quantity>0. |
| Ticketing · seat_occupancy | PK seat_id FK, reservation_line_id único FK no nulo, estado HELD/SOLD no nulo, purchase_line_id único opcional. HELD exige compra nula, SOLD exige compra no nula. FK compuestas aseguran que la línea reservó el mismo asiento y que la línea vendida corresponde a dicho compromiso. |
| Ticketing · payment_attempt | PK id, reserva local, attempt_ref UUID, digest semántico, contract_version, simulation_case, outcome APPROVED/REJECTED y decided_at, todos no nulos. Único reservation_id/attempt_ref. Identidad, digest y resultado inmutables, conservados con el historial de la reserva incluso después de podar la clave HTTP. |
| Ticketing · purchase | PK id, reservation_id único, approved_attempt_id único, event_id, customer_id, total_minor, currency ARS, scale 2 y confirmed_at, todos no nulos. FKs compuestas comprueban mismo evento y Cliente que la reserva, y correspondencia del intento con la reserva. La aprobación del intento se comprueba en la transacción. Índices customer_id/confirmed_at/id y event_id/confirmed_at/id. |
| Ticketing · purchase_line / ticket | purchase_line con id, purchase_id y reservation_line_id único, quantity, unit_minor, line_minor, currency, scale y descripción histórica. Ticket con id, purchase_line_id, unit_ordinal y estado ACTIVE, único purchase_line_id/unit_ordinal. Se preserva identidad histórica aun si cambian datos comerciales. |
| Ticketing · idempotency | PK actor_id/operation/key, digest, created_at, completed_at?, retain_until?, state, result_code?, result_ref?, result_snapshot?. Índice retain_until. La fila de compra persiste después de la poda de la clave. |
| Catalog y Ticketing · outbox | PK event_id, tipo, versión, aggregate_id, revision?, occurred_at, correlation_id, causation_id?, payload, state, next_attempt_at, attempts, claim_token?, lease_until?, sent_at?. Índice parcial state/next_attempt_at/event_id para pendientes. |

Idempotencia COMPLETED exige código, resultado sanitizado o referencia, completed_at y retain_until, posteriores al inicio y con retención coherente. La reclamación se mantiene dentro de la transacción. Outbox CLAIMED exige token y lease no nulos y sent_at nulo. PENDING carece de token, lease y despacho. SENT exige sent_at y confirmación de JetStream, sin token ni lease activo. Los CHECK se expresan por fila con ramas de nulabilidad explícitas. FKs compuestas necesitan claves únicas referenciables y evitan escapes por columnas opcionales salvo ramas donde la referencia queda intencionalmente ausente. La correspondencia de cantidades entre filas, resultado APPROVED, aplicación de guardas e inmutabilidad se verifican en la transacción. [Restricciones de PostgreSQL](https://www.postgresql.org/docs/current/ddl-constraints.html)

AP-038 aplica el mismo dominio unitario de zona a reservation_line.unit_minor y purchase_line.unit_minor. Validar cantidades, subtotales, acumulado y total con BigInt antes de persistir. La capa de persistencia también exige precio unitario positivo.

Se limita cada reserva a un evento, una moneda y escala coherentes, con varias unidades según inventario. Los datos referenciados por historial se conservan. Retiro de configuración mediante deshabilitación donde haya referencias. Sin purga automática de usuarios, compras, tickets, intentos ni comandos recientes. Outbox no despachado se conserva hasta publicar o reparar; retención operativa de despachados se revisa antes de introducir poda. Los datos privados nunca salen en eventos salvo referencia opaca indispensable. Las transacciones de Ticketing verifican invariantes entre filas y los CHECK/UNIQUE/FK protegen las invariantes representables en PostgreSQL.

```mermaid
erDiagram
    IDENTITY_USER {
      uuid id PK
      string email UK
      string role
      boolean enabled
      bigint auth_version
    }
```

```mermaid
erDiagram
    EVENT ||--o{ PARTICIPANT : contiene
    EVENT ||--o{ EVENT_INTENT : coordina
    EVENT ||--o{ CATALOG_OUTBOX : publica
```

```mermaid
erDiagram
    EVENT_SALE ||--o{ SALE_COMMAND : aplica
    EVENT_SALE ||--o{ ZONE : configura
    ZONE ||--o{ SEAT : contiene
    EVENT_SALE ||--o{ RESERVATION : admite
    RESERVATION ||--|{ RESERVATION_LINE : aparta
    ZONE ||--o{ RESERVATION_LINE : referencia
    SEAT ||--o| SEAT_OCCUPANCY : ocupa
    RESERVATION_LINE ||--o| SEAT_OCCUPANCY : origina
    RESERVATION ||--o{ PAYMENT_ATTEMPT : intenta
    RESERVATION ||--o| PURCHASE : confirma
    PURCHASE ||--|{ PURCHASE_LINE : registra
    PURCHASE_LINE ||--|{ TICKET : emite
    PURCHASE ||--o{ TICKETING_OUTBOX : publica
```

Las relaciones con outbox en los diagramas son asociación lógica por agregado. Identity y las referencias externas de Catalog y Ticketing se mantienen separadas.

### Estados y transiciones

| Propietario / estado inicial | Operación, guarda y resultado durable | Repetición o rechazo |
| --- | --- | --- |
| Catalog DRAFT | Propietario o Administrador autorizado prepara inventario. Con preparación confirmada, publica PUBLISHED en transacción local con outbox y solicita habilitación. | Si preparación falla conserva DRAFT; si apertura es incierta puede verse PUBLISHED sin compra. |
| Catalog PUBLISHED | Cierre temporal conserva PUBLISHED y cierra puerta. FINISH o CANCEL finalizan tras acuse autorizado. Cambios críticos mantienen puerta cerrada hasta coordinar revisión preparada. | Cancelación con ventas registra rechazo terminal, deja puerta, estado y compromisos intactos y libera la intención activa. DRAFT puede cancelarse si no existen ventas y se confirma cierre. |
| Ticketing CLOSED / OPEN | Preparar mantiene CLOSED. Abrir solo generación y revisión preparadas, después de publicación comercial. Cerrar muta bajo guarda exclusiva y avanza generación. | Comando repetido devuelve registro durable. La revisión vieja no reabre. |
| Reserva HELD | Compra válida antes del límite convierte a CONFIRMED. Expiración al alcanzar límite pasa a EXPIRED y libera una vez. | Estados terminales. Releer bajo guarda. Vencida sin procesar puede ocupar temporalmente capacidad. |
| Intento ausente | Simulador local decide APPROVED o REJECTED dentro de la transacción de confirmación. Se registra resultado, y en aprobación válida se confirma en la misma transacción. | Reenvío recupera outcome, nuevo intento requiere identidad distinta y vigencia. |
| Compra inexistente | Inserción con restricción única por reserva, historial monetario y tickets ACTIVE en mismo commit. | Lectura por titular o rol autorizado. La compra confirmada es inmutable en Core. |
| Idempotencia ausente | Reclamada dentro de transacción, pasa a COMPLETED con resultado sanitizado al commit. | Reclamación en curso es transitoria y se revierte si aborta. Retención expirada permite nueva reclamación sin quitar unicidad de compra. |
| Outbox PENDING | Publicador reclama con token y lease, pasa a CLAIMED. ACK positivo de JetStream permite SENT con el token vigente. | Fallo o lease vencido vuelve a pendiente elegible. Un ACK repetido no recrea el hecho. |

### DT-I-003 · Matriz transaccional y alternativas (OBS-001)

Ticketing usa READ COMMITTED y guarda las filas hasta commit. Orden global de recursos, saltando los que no aplican: **puerta → clave idempotente → reserva → zonas → asientos y ocupaciones → intento → compra, tickets y outbox**. Los recursos del mismo tipo se toman ordenados por UUID, dentro de cada transacción. Se preleen solo IDs de pertenencia inmutable y luego se revalidan bajo guardas. Las escrituras de coordinación toman primero la puerta y después el registro de comando. El publicador y la limpieza de idempotencia solo toman sus propias filas y jamás piden una puerta o reserva.

Puerta `FOR SHARE` para reserva, compra y expiración. Compras compatibles pueden compartir puerta y zonas numeradas, con exclusión solo en el asiento o zona GENERAL que comparten. Preparación, cambios críticos, apertura y cierre usan `FOR UPDATE` directo sobre puerta, incluso si la actualización ordinaria adquiriría un modo menor. `FOR SHARE` es compatible consigo mismo y entra en conflicto con `FOR UPDATE` y `FOR NO KEY UPDATE`. `FOR KEY SHARE` sería insuficiente ante una actualización de atributos no clave. Reserva usa `FOR UPDATE`, zona numerada `FOR SHARE`, zona GENERAL `FOR UPDATE`, asientos y ocupaciones mutadas `FOR UPDATE`. Evitar promover una guarda compartida a exclusiva. [Matriz de conflictos de PostgreSQL](https://www.postgresql.org/docs/current/explicit-locking.html#LOCKING-ROWS).

| Operación y propietario | Guardas, condición y punto efectivo | Efecto, rollback y alternativa |
| --- | --- | --- |
| Preparar inventario · Ticketing | Puerta exclusiva, comando y recursos modificados ordenados. Revisar generación, configuración, propietario y compromisos. | Guardar preparación, puerta cerrada y resultado durable localmente. Rollback conserva configuración anterior. Versión optimista sola no serializa venta. |
| Reservar asiento · Ticketing | Puerta compartida OPEN para revisión publicada preparada, zona compartida, asiento y ocupación exclusivos. Verificar habilitación, propiedad del inventario y precio, medir reloj tras guarda. | Crear reserva y ocupación con PK seat_id. Conflicto real de cupo/asiento es rechazo definitivo. Lectura previa más inserción sin cerco no protege cierre. |
| Reservar cupo o varias unidades · Ticketing | Puerta compartida y guardas de todas las zonas/asientos en orden. Actualización de contadores condicionada a capacidad, modalidad y cantidades. | Una sola transacción admite todas las unidades o revierte todas. CHECK protege no negativos y suma. Actualización condicional sola no coordina cambios de configuración y otros recursos. |
| Recuperación / intento nuevo · Ticketing | Puerta compartida, clave y reserva exclusiva; leer intento existente bajo la guarda de reserva, sin mutarlo. Si es recuperación, no exigir puerta abierta ni vigencia. Si es nuevo, adquirir las guardas de inventario en orden, comprobar estado y reloj efectivo, luego insertar el intento. | Rechazo persiste intento y resultado sin convertir compromiso. Aprobación cambia reserva, ocupa venta, crea compra única y tickets, resultado y outbox. Rollback revierte todo. Repetición no simula ni escribe inventario. |
| Expirar · Ticketing | Puerta compartida, incluso CLOSED, reserva exclusiva, zonas y asientos. Revalidar HELD y reloj después de bloqueos. | EXPIRED y liberar solo su compromiso. No tocar SOLD. Lote con candidatas sin guardas previas evita invertir el orden. |
| Cambiar configuración, capacidad o precio · Ticketing | Puerta exclusiva primero, luego zonas y asientos afectados. Capacidad nueva ≥ compromiso. Precio avanza revisión. Cambios críticos pasan por cierre y preparación. | Rechazar cambios incompatibles. No mutar líneas reservadas o compradas con instantánea acordada. CHECK y versión impiden divergencias. Bloquear solo zona permitiría carreras con reconfiguración global. |
| Abrir / cerrar · Ticketing | Puerta exclusiva y comando. Abrir exige generación vigente, preparación y prueba de publicación. CANCEL comprueba ventas bajo la misma guarda antes de tocar puerta o generación efectiva. | Un rechazo durable conserva estado, generación y compromisos. El cierre válido serializa respecto de reserva y compra. Acuse histórico no concede permiso. |
| Reclamación / limpieza · Ticketing | Compra toma fila de clave tras puerta. Inserción por unicidad o lectura bloqueada de fila existente. Limpieza toma únicamente claves completadas vencidas y revalida retención bajo bloqueo. | Si existe el resultado compatible se reproduce. Si diferente y retenida devuelve 409. No hay estado huérfano. La poda no altera compra. Lease previo fue descartado para compra porque el pago es local y exigiría un cerco adicional. |
| Mutación comercial y outbox · Catalog | Fila event exclusiva, intención vigente y revisión esperada. Publicación pendiente se inserta antes de commit en la misma base. | El estado previo queda si revierte. Reintento de coordinación consulta la intención. No abrir transacción durante HTTP. |
| Compra y outbox · Ticketing | Guardas de confirmación. Inserción de outbox como parte de la compra, sin llamadas a JetStream. | Sin commit no existe un hecho publicable. Publicación diferida aunque NATS esté caído. |
| Reclamar/despachar outbox · ambos | READ COMMITTED, solo filas outbox con orden por fecha e ID y `FOR UPDATE SKIP LOCKED` para reclamación corta. Completar por token vigente. | Publicar fuera de transacción. Fallos recuperables dejan pendientes. Deduplicación de transporte reduce duplicados, sin garantizar unicidad de efecto. |

La matriz aplica CA-RNF-002-02. Bloqueo optimista por revisión sirve en edición comercial y comandos. En asientos o reservas se elige pesimista para resolver carreras con expiración, cierre y recursos múltiples. CHECK y unicidad son defensas persistentes, no sustituyen el orden de guardas ni verificaciones entre filas. SERIALIZABLE aumentaría abortos y requiere tratar reintentos, no reemplaza las llaves ni mide por sí mismo la vigencia después de esperar. El cerco compartido evita serializar compras de asientos distintos. Una transacción distribuida entre Catalog, Ticketing y NATS prolongaría bloqueos y acoplaría disponibilidad. La intención persistida con comandos versionados y outbox permite recuperación por propietario.

Abortos confirmados por deadlock `40P01` o serialización `40001`: máximo dos reintentos completos dentro del presupuesto, tras backoff con jitter de 20–100 ms propuesto. Timeout de espera o SQL cancelado: revertir y clasificar transitorio, sin reintentar al agotar presupuesto. Rechazo de negocio: sin reintento automático. Conexión perdida alrededor del commit: resultado incierto, reconciliar por clave o comando estable. No volver a emitir una escritura sin identidad persistente. Mantener ninguna llamada remota dentro de las transacciones.

### DT-I-004 · Tiempo efectivo y vencimiento (OBS-002)

PostgreSQL calcula `created_at` y `expires_at = created_at + TTL` con una única muestra `clock_timestamp()` después de tomar guardas, inicialmente 10 minutos configurables para reservas nuevas. La decisión transaccional lee otra muestra después de adquirir toda guarda que pueda esperar e inmediatamente antes de la transición. Compara en SQL `effective_at < expires_at`. `now()` queda congelado al inicio de la transacción; el reloj de llegada y el temporizador web son orientativos. Tras transicionar bajo guardas, el commit confirma el efecto o lo revierte. [Funciones temporales de PostgreSQL](https://www.postgresql.org/docs/current/functions-datetime.html#FUNCTIONS-DATETIME-CURRENT).

El worker pagina candidatas HELD por expires_at/id con lectura sin bloqueo, lotes iniciales de 50 cada segundo configurables. Para cada candidata aplica el mismo orden puerta → reserva → inventario. Puede usar espera corta o omitir una reserva ocupada solo después de tomar puerta. Un próximo barrido reencuentra candidatas vencidas. Registra atraso de la candidata más antigua. Una pausa del worker reduce disponibilidad conservadoramente pero no extiende la vigencia. Cada liberación actualiza estado, decrementa contadores y elimina solo ocupación HELD correspondiente en el mismo commit.

| Secuencia | Resultado persistente esperado |
| --- | --- |
| Confirmación toma todas las guardas antes del límite | CONFIRMED, una compra, sin reposición por expiración posterior. |
| Expiración pasa primero a EXPIRED | Reposición única. Confirmación posterior se rechaza. |
| Confirmación llegó temprano pero esperó inventario hasta vencer | Muestra posterior rechaza. No hay compra ni consumo nuevo. |
| Muestra exactamente igual a expires_at | Expirable. Confirmación denegada. |
| Dos workers expiran a la vez | Una transición libera y la siguiente no modifica inventario. |
| Worker interrumpido antes/después de commit | Antes, la candidata reaparece. Después, la transición terminal no se repite. |

Evidencia CA-RF-009-01 a 04: probar los dos órdenes con PostgreSQL real, transacción bloqueadora y barreras de adquisición observables. Usar reloj controlado en unidad para igualdad y vencimiento, e integración con timestamps fijados por datos de prueba y comparación en PostgreSQL, verificando la espera y el estado persistente.

### DT-I-005 · Contrato idempotente e intentos (OBS-003)

AP-028 resuelve PN-I-002. POST de confirmación exige `Idempotency-Key` de 1 a 128 caracteres ASCII visibles, con alcance usuario y operación versionada, y un `attemptRef` UUID generado por el cliente una vez por intento y único dentro de la reserva. Compra tiene ID propio y reserva única. Zod valida UUID, versión del contrato y `simulationCase`. SHA-256 sobre representación canónica con orden fijo, UUID normalizados y campos desconocidos rechazados. El digest semántico persistido junto al intento cubre reserva, attemptRef, versión y simulationCase. La clave HTTP se excluye del digest. El digest detecta incompatibilidades incluso tras podar la clave.

Tras autorización vigente y titularidad, tomar puerta compartida sin exigir aún OPEN, reclamar o recuperar clave y tomar reserva exclusiva. Comparar primero la clave retenida. Si es compatible y COMPLETED, reproducir su resultado. Consultar intento persistido bajo guarda de reserva y recuperar su resultado si es compatible, incluso con puerta cerrada o reserva vencida. En caso de conflicto, terminar sin nuevos efectos de negocio. Solo para un intento nuevo verificar compra existente, evento elegible, reserva HELD, recursos e instante efectivo después de las guardas. Ejecutar el simulador local, guardar el intento y el resultado idempotente en esa transacción. Si aprueba, confirmar compra, inventario, tickets y outbox en el mismo commit. Si rechaza, preservar reserva y fecha. Sin red dentro de la transacción. Un intento nuevo deliberado tras rechazo usa otra clave y otro attemptRef.

El simulador académico v1 acepta exclusivamente APPROVAL_PATH y DECLINE_PATH y aplica una tabla fija del backend que produce APPROVED o REJECTED. La UI identifica el flujo como simulado. La entrada selecciona un caso académico, sin datos bancarios ni proveedores externos. En pruebas se usa una dependencia local sustituible para controlar fallos y resultados. Antes de commit, rollback elimina reclamación, intento y mutaciones; reenviar la misma versión y caso aplica la misma regla. Tras commit, el resultado persistido es inmutable y una recuperación jamás simula de nuevo.

La reclamación de clave ocurre dentro de la transacción y desaparece ante rollback. La retención inicial de 24 h comienza al completar. Limpiar solo claves completadas vencidas bajo guarda propia. Un competidor espera el resultado dentro del presupuesto o recibe 409 OPERATION_IN_PROGRESS. Si se pierde la respuesta tras commit o el commit es incierto, consultar al titular o repetir exactamente el envío original.

| Caso | Resultado y efecto |
| --- | --- |
| Clave retenida compatible y completada | Reproducir resultado bajo autorización vigente, sin efectos nuevos. |
| Clave retenida incompatible | 409 IDEMPOTENCY_CONFLICT, sin efectos nuevos. |
| Mismo intento compatible con otra clave o tras poda | Reproducir compra o 422 PAYMENT_REJECTED, sin mutar la reserva. |
| Mismo intento con digest distinto | 409 ATTEMPT_CONFLICT, sin efectos nuevos. |
| Intento nuevo y compra existente de otro intento | 409 RESERVATION_ALREADY_PURCHASED. |
| Intento nuevo y puerta cerrada o evento terminal | 409 SALE_DISABLED, sin simulación. |
| Intento nuevo, puerta abierta y reserva vencida | 409 RESERVATION_EXPIRED, sin simulación. |
| Intento nuevo tras rechazo con reserva vigente y puerta habilitada | Evaluar simulación una vez. 201 si confirma o 422 si rechaza. |
| Dos intentos nuevos en carrera | Serializar en reserva. Si uno confirma, el otro recibe conflicto de compra existente. Si el primero rechaza, reevaluar guardas para el segundo. |
| Pérdida de respuesta, intento no encontrado o ejecución en curso | Conservar incertidumbre. Consultar o reenviar los mismos identificadores. No inferir rechazo ni ofrecer un intento nuevo. |

Evidencia futura CA-RF-011-01/02, CA-RF-012-02, CA-RF-014-01 a 06 y CA-RNF-003-01/02: aprobación, rechazo, reenvío compatible e incompatible, doble intento, pérdida de respuesta, poda y rollback. Un índice único por reserva conserva la invariante aunque se pierdan identificadores del navegador.

### DT-I-006 · Precio histórico (OBS-004)

AP-027 resuelve PN-I-001. Ticketing congela el precio ARS de escala dos en el instante efectivo de aceptación de la reserva bajo las guardas de DT-I-003. La cotización identifica evento, zona o asiento, cantidad, importe y price_revision. Si la revisión cambió, responder 409 PRICE_QUOTE_STALE sin apartar unidades. El Cliente consulta la cotización actual y acepta nuevamente. Cambios posteriores solo afectan nuevas reservas. Confirmar y reabrir preservan la instantánea.

JSON transmite precios como cadenas canónicas con dos decimales, sin signo, exponente, separadores ni ceros iniciales superfluos. Por ejemplo, 10000.00 ARS representa 1000000 centavos. Separar parte entera y decimal, convertir dígitos a BigInt, multiplicar la parte entera por 100 y sumar centavos. Serializar por cociente y resto con dos dígitos. PostgreSQL bigint conserva centavos y las columnas monetarias protegen ARS y escala 2. Antes de persistir, validar precio unitario, cantidad entera positiva dentro del límite de inventario y de su columna, cada subtotal, suma acumulada y total contra el máximo 9223372036854775807 centavos. Calcular exactamente con BigInt y rechazar formato, escala o desborde. AP-038 fija 1 ≤ price_minor ≤ 9223372036854775807 para cada precio unitario configurado o congelado. Rechazar 0.00, entradas gratuitas, negativos, formatos inválidos y desbordamientos antes de escribir. 0.01 satisface el mínimo. Mantener congelación en aceptación y trazabilidad de PN-I-001.

La reserva y sus líneas preservan revisión, precio por unidad, cantidad, moneda y escala. La compra copia esa evidencia y sus subtotales y total exactos, sin truncamiento ni redondeo comercial. Verificar cotización obsoleta, cambio durante reserva y cierre, historial posterior, rechazo de límites y round-trip JSON. Trazar RF-008, RF-010, RF-025, RN-009, CA-RF-010-01 y OBS-004.

### DT-I-007 · Identidad, privilegios y fronteras (OBS-005)

Identity registra solo Clientes y emite JWT corto, duración inicial propuesta 15 minutos, con RS256, `kid`, `iss`, `aud`, `sub`, `iat`, `exp` y versión de autorización. Identidad de usuario verificada por Gateway y por servicio receptor en llamadas delegadas. Claves privadas solo en Identity, públicas entregadas por configuración de confianza. Algoritmo en allowlist, tolerancia temporal propuesta 30 s para desajuste, prohibir selección dinámica de fuentes de clave por claims. Rotar publicando clave nueva antes de firmar y conservar la anterior hasta vencer tokens más margen. bcrypt con costo inicial propuesto 12, validar límite efectivo de bytes antes de hashear. Configurar secretos mediante mecanismos del entorno y comparar credenciales con respuesta genérica. El cierre de sesión local elimina el token de memoria, sin refresh ni revocación global nueva.

AP-029 resuelve PN-I-003. Gateway autentica criptográficamente el JWT. El propietario receptor verifica credencial de servicio y JWT, consulta Identity autoritativo sin caché para enabled, rol y auth_version y comprueba titularidad o facultad sobre el recurso bajo sus propias guardas. El punto de autorización queda superado cuando ambas verificaciones son válidas y antes del primer efecto de negocio. Un cambio aprobado de rol o estado incrementa auth_version en la misma transacción de Identity. Una versión obsoleta exige nuevo inicio de sesión mediante 401 AUTH_VERSION_STALE; el rol del JWT no da autoridad autónoma. Si Identity no puede responder autoritativamente, 503 sin iniciar efectos. Una operación que ya pasó el punto puede completar; una solicitud nueva, incluso para consultar un resultado o reenviar, vuelve a verificar. Se mantienen RS256, 15 minutos, 30 segundos de tolerancia, bcrypt costo 12 y JWT en memoria como parámetros técnicos de diseño. No se amplían facultades administrativas de cuenta.

Gateway descarta headers de identidad y de servicio entrantes y conserva únicamente identificadores de trazabilidad validados. Usa credenciales internas rotables por par origen/destino, ACL de operaciones y TLS en entornos que crucen un límite de confianza. El servicio verifica credencial interna y JWT, sin aceptar un rol aportado por cabecera. Comandos de coordinación aceptan únicamente a Catalog autenticado, con sujeto y referencia de autorización cuando corresponda, y rutas no expuestas por el Gateway. Compose local puede usar HTTP interno en red aislada y credenciales de desarrollo inyectadas. Alternativas descartadas: JWT como autorización permanente, confiar solo en red y compartir clave de firma simétrica con todos los verificadores. Evidencia CA-RF-003-01 a 03, CA-RF-004-02, CA-RF-023-01, CA-RNF-013-01: probar JWT válido, manipulado, vencido, ausente, rol insuficiente, recurso ajeno, cuenta deshabilitada, token previo a promoción, fallo Identity, cabecera falsa y acceso directo. Contraseñas y tokens no aparecen en respuestas de error ni bitácora.

### DT-I-008 · Coordinación Catalog–Ticketing y cierre (OBS-006)

REV-018 y PRE-003. Catalog recibe operationId UUID generado antes del envío por Event Owner propietario o Administrador dentro de sus facultades. Guarda actor, rol, auth_version, authorized_at, recurso, tipo, revisión esperada y digest canónico tras el punto de autorización. Asigna generación candidata monotónica mediante secuencia técnica separada de revisión comercial y generación efectiva. Tipos: PUBLISH (desde DRAFT), TEMPORARY_CLOSE (conserva PUBLISHED), FINISH, CANCEL, CRITICAL_INVENTORY_CHANGE y REOPEN (desde PUBLISHED). Una intención activa por evento. Misma identidad y digest recupera la intención; contenido incompatible devuelve 409 OPERATION_CONFLICT. Tras timeout o reinicio el coordinador reanuda el mismo registro autorizado, sin crear una nueva decisión de usuario. Toda consulta nueva vuelve a verificar privilegios y recurso.

PrepareInventory, OpenSale y CloseSale llevan UUID de comando estable, operationId, generación, tipo, revisión esperada y digest. Ticketing comprueba emisor Catalog, fase, revisión vigente y pertenencia a la intención. Preparar conserva CLOSED, abrir exige revisión preparada y evidencia PUBLISHED de esa generación. Repetir ID y digest devuelve el acuse histórico y un estado actual separado. Comando atrasado sin aplicación previa o digest incompatible se rechaza. Cierre temporal conserva PUBLISHED; FINISH y CANCEL finalizan tras acuse. Cambios críticos coordinan cierre, preparación compatible y reapertura autorizada.

REV-023. La solicitud interactiva mantiene JWT válido, Identity vigente y autorización por recurso. Para reanudar una intención, Catalog autentica como servicio con permiso específico de comandos comerciales. El registro de autorización preserva operación, actor, rol y versión verificados, recurso, instante, generación, digest y fases admisibles. No conserva el JWT. Antes de iniciar una transacción crítica, Ticketing contrasta el comando con la intención por una consulta interna autenticada y de alcance mínimo a Catalog. El registro de autorización y el contenido aprobado no se reescriben en una recuperación. Dentro de la transacción revalidar generación, revisión, digest y acuse local bajo las guardas existentes. Un comando fuera de alcance se rechaza. Si ya se aplicó, el mismo Catalog autenticado puede recuperar el acuse histórico por ID y digest sin efecto nuevo. JWT vencido o cambio de rol posterior no cancelan retroactivamente una intención autorizada.

REV-024. Ticketing clasifica bajo guarda la seguridad del cambio, Catalog es propietario de la intención. Precio para futuras reservas puede ser cambio local con revisión esperada. Cambios que requieren cierre o afectan estructura de inventario de la revisión activa, como modalidad, cupo o identidad de asientos, pasan exclusivamente por CRITICAL_INVENTORY_CHANGE en PUT /owner/events/{eventId}/operations/{operationId}. Un envío crítico a la ruta local devuelve 409 CRITICAL_CHANGE_REQUIRES_OPERATION antes de mutar. No se redirige ni se crea intención implícita. Ticketing rechaza compromisos incompatibles en las dos rutas. La intención estable permite recuperar respuesta perdida y reanudar cierre, preparación y reapertura mediante comandos versionados, sin alterar precio acordado.

AP-030 y PRE-004. CANCEL toma la puerta FOR UPDATE y comprueba ventas confirmadas antes de mutar estado o generación efectiva. Si una compra ganó, se registra el rechazo durable 409 EVENT_HAS_CONFIRMED_SALES. Catalog termina la intención y libera el bloqueo por intención activa, sin cambiar revisión comercial ni estado. Ticketing conserva puerta, generación efectiva, compromisos, ventas y tickets. El registro técnico de rechazo y la secuencia candidata sirven para recuperación sin efectos comerciales. Si CANCEL gana sin ventas, cierra bajo guarda, devuelve acuse durable y Catalog finaliza. La coordinación realiza llamadas entre commits. Ante timeout se informa progreso pendiente y se consulta o repite el mismo comando, sin asumir rollback.

AP-031. Mientras CLOSED se permiten expiraciones y recuperación autorizada de resultados previos. Se bloquean nuevas reservas y confirmaciones. Una reapertura válida exige PUBLISHED, revisión actual preparada y generación efectiva correspondiente. Las reservas anteriores compatibles conservan fecha, recursos, modalidad, cantidades, precio ARS y escala dos. La generación anterior de la reserva o una revisión nueva de precios no bastan para rechazarla. Un cambio incompatible de configuración se rechaza bajo guarda.

| Caso | Transición y efectos |
| --- | --- |
| HELD durante cierre | Conserva compromiso, expires_at y precio. Se rechaza la confirmación nueva. |
| Expiración durante cierre | Reposición única, sin compra nueva. |
| Reapertura con HELD vigente y compatible | Permite confirmar tras comprobar titularidad, guardas, vigencia y ausencia de compra incompatible. |
| Reapertura tras el vencimiento | Rechazar aunque el worker aún no haya liberado. |
| Cambio de precio durante cierre | Solo afecta reservas nuevas. Confirmación posterior usa instantánea. |
| Cambio de modalidad, recurso o cantidad incompatible | Se rechaza la configuración sin invalidar compromisos. |
| CANCELLED o FINISHED | No puede reabrir ni confirmar nuevas compras. |
| Apertura anterior | No reaplica efectos. Acuse histórico nunca acredita la puerta actual. |

Pruebas futuras CA-RF-005-02 y CA-RF-026-02, cierre contra compra/reserva, cancelación rechazada repetida, ausencia de bloqueo residual, apertura atrasada y expiración antes o después de reapertura.

```mermaid
sequenceDiagram
    actor O as Event Owner
    participant C as Catalog
    participant T as Ticketing
    O->>C: PUT PUBLISH con operationId estable
    C->>C: Persistir intención y generación
    C->>T: PrepareInventory con ID estable
    alt Inventario inválido
        T-->>C: Rechazo durable
        C-->>O: DRAFT sin habilitación
    else Preparación válida
        T-->>C: Preparado con puerta cerrada
        C->>C: Commit PUBLISHED y outbox
        C->>T: OpenSale con revisión publicada
        alt Respuesta recibida
            T-->>C: Puerta OPEN y acuse
            C-->>O: Publicado y habilitado
        else Timeout o reinicio
            C-->>O: Publicado, habilitación pendiente
            C->>T: Consultar o repetir mismo comando
            T-->>C: Resultado durable
        end
    end
```

```mermaid
sequenceDiagram
    participant C as Catalog
    participant T as Ticketing
    participant B as Compra
    C->>C: Persistir intención de cierre
    par Confirmación concurrente
        B->>T: Confirmar bajo puerta compartida
    and Comando de cierre
        C->>T: CloseSale con generación superior
    end
    Note over T: Si compra gana se conserva. Si cierre gana se rechaza la compra nueva.
    alt CANCEL y compra ya confirmada
        T-->>C: Rechazo durable, puerta y generación intactas
        C->>C: Terminar intención sin mutación comercial
    else Cierre válido
        T-->>C: Acuse durable de cierre
        C->>C: Aplicar cambio autorizado
        C->>T: Apertura atrasada de generación previa
        T-->>C: Rechazo sin reabrir
        opt Reapertura válida de PUBLISHED
            C->>T: Preparar y abrir generación vigente
            T-->>C: Acuse sin cambiar vencimiento o precio previo
        end
    end
```

### DT-I-009 · Contratos HTTP, validación y resiliencia

Rutas propuestas bajo `/api/v1` en Gateway y `/internal/v1` en red privada. JSON UTF-8. IDs UUID, instantes UTC y precio decimal textual con moneda/escala. Listados ordenados por fecha/id con cursor opaco anclado, máximo técnico inicial 100 y default 25. Respuestas de mutación devuelven identidad y estado durable. Tabla: P = pública vía Gateway, I = interna autenticada por servicio. Cuenta y rol vigentes para todos los recursos protegidos. Reintentar de forma automática solo consultas o comandos con identidad estable. POST sin clave persistida ante timeout se presenta como incierto y se consulta recurso si existe identidad conocida.

| Operación HTTP propuesta | Propietario / alcance / actor | Entrada validada y guarda | Resultado, efecto y fallos |
| --- | --- | --- | --- |
| POST /auth/register | Identity P visitante | Email y contraseña; rol fijado a Cliente, rechazar campos privilegiados | 201 usuario mínimo. 400 inválido, 409 colisión, sin reenvío automático. RF-024. |
| POST /auth/login | Identity P visitante | Credenciales válidas y cuenta habilitada | 200 JWT y expiración. 401 genérico, sin secretos. RF-001, RF-023. |
| GET /events, /events/{id} | Catalog P pública | UUID/cursor; catálogo de publicados | 200 datos públicos. 404 recurso no visible. Habilitación separada, puede quedar desconocida por fallo de Ticketing. RF-005, RF-025. |
| GET /events/{id}/availability | Gateway P visitante o Cliente; Catalog autoriza visibilidad y Ticketing compone inventario | UUID, verificar PUBLISHED en Catalog antes de consultar inventario | 200 disponibilidad orientativa si OPEN, CLOSED/PENDING sin ocupación ni oferta reservable, UNKNOWN si Ticketing no confirma. 404 DRAFT, terminal o inexistente. 503 si Catalog es inaccesible. RF-005, RF-007, RN-011. |
| POST /events/{id}/reservations | Ticketing P Cliente | UUID, líneas positivas por zona/asiento, cantidad y revisión de cotización aceptada; guardas del titular y puerta | 201 reserva, expires_at y precio congelado. 409 indisponible o cierre, o PRICE_QUOTE_STALE con nueva consulta y aceptación. Sin reenvío automático de creación. RF-008, RF-009. |
| GET /reservations/{id} | Ticketing P Cliente titular | UUID y autorización vigente sobre reserva aun vencida o con puerta cerrada | 200 estado, vencimiento, compra confirmada si existe y resumen acotado de intentos persistidos (attemptRef, resultado y referencia de compra si aplica). Sin claves, digest ni datos internos. 404 ajeno o inexistente. No garantiza ausencia de intentos en curso. RF-009, RF-010, RF-014. |
| POST /reservations/{id}/confirmation | Ticketing P Cliente titular | UUID, attemptRef, simulationCase, versión y clave. Guardas y digest de DT-I-005. | 201 compra, 422 rechazo simulado, 409 según estado. Reconciliar con la misma identidad. RF-010 a RF-014. |
| GET /reservations/{id}/attempts/{attemptRef} | Ticketing P Cliente titular | UUID y titularidad vigente; solo lectura incluso con puerta cerrada o reserva vencida | 200 APPROVED con compra o REJECTED; 404 ATTEMPT_NOT_FOUND para intento ausente de reserva propia o 404 genérico para reserva ajena/inexistente. Ausencia no acredita rollback. RF-010, RF-014, RN-003. |
| GET /me/tickets, /me/tickets/{id} | Ticketing P Cliente titular | Cursor/UUID y filtro por sujeto | 200 historial y ticket, 404 ajeno/inexistente. RF-003, RF-010, RF-027. |
| GET /owner/events, /owner/events/{id} | Catalog P Owner o Admin autorizado | Cursor e ID, verificar pertenencia | 200 gestión propia o facultad administrativa. 404 fuera de alcance. RF-005. |
| POST /owner/events, PATCH /owner/events/{id} | Catalog P Owner o Admin autorizado | Datos mínimos y revisión esperada al editar; actor propietario o responsable autorizado | 201/200, 202 si coordinación pendiente, 409 revisión, 400 inválido. Política de fechas y cambios críticos exige protocolo. RF-005, RF-025. |
| PUT /owner/events/{id}/inventory | Ticketing P Owner o Admin autorizado; solo cambio local | Revisión esperada y cambio local, por ejemplo precio mínimo ARS para reservas futuras. Ticketing clasifica y revalida bajo guarda exclusiva. | 200 cambio local, 409 compromiso incompatible o CRITICAL_CHANGE_REQUIRES_OPERATION sin efectos cuando exige coordinación. No reenvío implícito. RF-006, RF-007. |
| PUT /owner/events/{eventId}/operations/{operationId} | Catalog P Owner propietario o Admin con facultad aprobada | UUID estable, tipo explícito, revisión esperada y payload por tipo. Zod y autorización vigente. | 202 pendiente, 200 acuse durable compatible, 409 OPERATION_CONFLICT o EVENT_HAS_CONFIRMED_SALES. Repetir mismo ID o consultar. RF-005, RF-026, RN-011. |
| GET /owner/events/{eventId}/operations/{operationId} | Catalog P Owner propietario o Admin autorizado sobre la operación | UUID de evento e intención, autorización vigente por recurso | 200 progreso, acuse histórico y puerta actual si comprobable. 404 ajeno o inexistente. RF-005, RF-026. |
| GET /admin/users, /admin/users/{id} | Identity P Admin | Cursor/UUID, autorización actual | 200 vista sanitizada de cuenta/rol, 403 o 404. RF-026. |
| PATCH /admin/users/{id}/role | Identity P Admin | Rol e identidad válida. Core permite promoción autorizada Cliente a Event Owner | 200 cambio persistido, reenvío equivalente sin nuevo cambio, 409 transición no permitida. RF-004, RF-026. |
| GET /admin/events, /admin/sales, /admin/operations | Catalog/Ticketing/Gateway P Admin | Paginación y filtros de IDs autorizados | 200 consultas. Diagnóstico agregado permite marcar datos parciales, sin alterar ventas. RF-026. |
| GET /internal/v1/users/{id}/authorization | Identity I propietarios autorizados | Credencial de servicio, UUID | 200 atributos mínimos vigentes, 404 ausente, 503 no disponible. |
| PUT /internal/v1/events/{id}/commands/{commandId} | Ticketing I Catalog | UUID, operación, generación, digest y revisión; autorización de servicio | 200 acuse durable preparado/abierto/cerrado o rechazo; 409 conflicto o atraso; consulta si timeout. |
| GET /internal/v1/events/{id}/commands/{commandId}, /internal/v1/events/{id}/sale-status | Ticketing I Catalog/Gateway según ACL | Identidad interna y UUID | 200 resultado durable o estado actual; 404 comando no registrado. Sin efectos. |
| GET /internal/v1/operational-status | Servicios I Gateway | ACL interna | 200 estado resumido de dependencias y atrasos sin datos sensibles. |

Códigos técnicos propuestos: 400 entrada inválida, 401 autenticación, 403 rol insuficiente, 404 inexistente u oculto por titularidad, 409 conflictos (obligatorio para idempotencia incompatible), 422 pago simulado rechazado, 503 dependencia no disponible, 504 timeout de Gateway con código `RESULT_UNKNOWN` si pudo haber commit, 500 interno sanitizado. Cuerpo común `code, message, requestId`, detalles de validación únicamente nombres seguros. La autorización y disponibilidad se deciden en propietario. Las formas exactas pasarán a OpenAPI y Swagger UI.

Para REV-023, GET /internal/v1/events/{eventId}/operations/{operationId}/commands/{commandId}/authorization pertenece a Catalog y admite solo Ticketing con credencial y permiso internos. Devuelve el alcance mínimo inmutable de la intención y la fase admisible, o deniega por referencia incompatible. Si Catalog no puede acreditarlo, un comando nuevo queda pendiente de recuperación; el acuse ya persistido se puede recuperar como se indica en DT-I-008. No se mantiene una transacción de Ticketing abierta durante esta consulta.

REV-020. Catalog verifica PUBLISHED para lectura pública. Gateway consulta a Ticketing por ruta interna GET /internal/v1/events/{id}/public-inventory con ACL exclusiva de Gateway y evidencia del estado y revisión comercial comprobados. Ticketing rechaza accesos directos sin credencial de composición. CLOSED/PENDING no expone ocupaciones ni oferta reservable. Catalog inaccesible implica 503 sin inventario. Ticketing inaccesible permite ficha pública con disponibilidad UNKNOWN. DRAFT y terminales no exponen inventario público; AP-039 excluye DRAFT, CANCELLED y FINISHED del listado y detalle públicos, sin catálogo histórico público. Catalog conserva visibilidad de PUBLISHED con puerta cerrada. Un acceso público directo a un evento no publicado devuelve 404. El historial de compras y tickets propios se consulta por titularidad con independencia del estado comercial. Owner y Administrador conservan sus consultas autorizadas. GET /owner/events/{id}/inventory ofrece lectura privada con autorización del propietario o facultad aprobada de Administrador. La lectura no decide elegibilidad para reservar o comprar.

Gateway valida parámetros, query, cuerpo, tamaño y headers públicos con Zod. Cada propietario repite validación de su frontera HTTP o mensajería, autentica, autoriza y valida reglas de dominio antes de mutar. El esquema de estructura no reemplaza restricciones de persistencia. Contratos internos versionados y cambios aditivos durante despliegues solapados. Configuración Zod al arranque, fallar sin imprimir secretos ante ausencia o valor inválido de puertos, DB, NATS, claves, TTL o límites.

Presupuesto inicial propuesto 3 s Gateway convencional, conexión interna 300 ms, lectura 800 ms, adquisición de guarda 300 ms y ejecución SQL 700 ms por unidad de trabajo, todo truncado al presupuesto monotónico remanente. Admitir un reintento de lectura o de comando con ID estable dentro del presupuesto y jitter de 50–150 ms, en una sola capa orquestadora. Los reintentos SQL solo ocurren cuando el rollback es comprobado y queda tiempo; contabilizar el presupuesto total para evitar amplificación. Coordinación larga devuelve 202 y se recupera asincrónicamente con backoff propuesto 1 s–60 s y jitter. Identificadores se propagan, error de transporte no equivale a rollback y una respuesta pendiente no confirma ventas.

### DT-I-010 · Outbox de Catalog y Ticketing, y JetStream

Catalog emite revisiones comerciales que requieren notificación, en el mismo commit del agregado. Se propone consolidar EventoCreado, EventoActualizado y EventoPublicado en un contrato con discriminante para evitar tres esquemas casi idénticos. Ticketing emite CompraConfirmada en el commit de compra, inventario, tickets y resultado idempotente. Ambos publican después del commit. El outbox registra Event ID UUID estable y único, tipo, versión de esquema, Aggregate ID, revisión si aplica, fecha efectiva UTC, Correlation ID y Causation ID cuando existe. El ACK de JetStream confirma aceptación en el stream sujeto a su configuración. Entrega, procesamiento y efecto de consumidor son pasos separados.

| Productor y contrato | Subject y payload mínimo | Momento fundador y verificación |
| --- | --- | --- |
| Catalog · CatalogEventRevised v1 | `core.catalog.event.revised.v1`. Evento ID, revisión comercial, acción CREATED/UPDATED/PUBLISHED, estado, categoría, ubicación pública resumida, instante del evento y revisión pública mínima. | Creación, mutación relevante o publicación confirmadas. No expresa puerta efectiva. Consumidor de integración inspecciona revisión y rollback. |
| Ticketing · PurchaseConfirmed v1 | `core.ticketing.purchase.confirmed.v1`. Compra, evento, cliente opaco, líneas o tickets por referencia y momento de compra. | Confirmación local. No propagar credenciales, datos de contacto ni precio privado innecesario. Consumidor de integración coteja que compra y publicación nacieron juntas. |

Stream `CORE_EVENTS` con almacenamiento file en volumen, política Limits, retención inicial propuesta 7 días, máximo 256 MiB como punto de partida de desarrollo y ventana de deduplicación de 2 min. Un nodo en Compose. Definir réplica y capacidad por entorno antes de operación real. Preferir rechazo explícito cuando se agote capacidad a aceptar publicaciones que se consideren retenidas sin advertencia. Cada productor publica solo su subject, el consumidor de integración tiene lectura mínima, y administrador de stream usa credencial separada. Event ID como Nats-Msg-Id. El contrato evoluciona aditivamente en una versión, o convive con nuevo subject para ruptura. Validación en consumidor autorizado. OBS-007 decidirá replay, retención o arranque con lecturas y punto de corte en II.

Reclamar lote corto identificado por token y lease, commit y publicar fuera de transacción. Lease propuesto 30 s, lotes pequeños con timeout de publish 2 s, reintento exponencial con jitter y límite temporal de espera entre intentos. Fallo previo al commit deja nada. Commit con NATS caído deja pendiente. Corte antes de publicar o de marcar libera el lease al vencer. Si se pierde respuesta de ACK, repetir mismo ID. Un trabajador antiguo no puede marcar SENT con token vencido o cambiado; puede existir duplicación de transporte si llegó a enviar tardíamente. Tras ventana de deduplicación pueden recibirse duplicados. Un consumidor de integración puede cotejar Event ID y repetir sin efecto; cualquier futuro consumidor persistente debe deduplicar y persistir efecto en su propia transacción y ACK posterior. El publisher no vuelve a ejecutar la mutación. Ventana vencida, saturación y pendientes antiguos necesitan métricas y procedimiento de operación; mantener dato pendiente hasta confirmación. Pruebas reales para ambos productores, fallos antes del commit, NATS caído, corte antes de envío, ACK perdido, recuperación concurrente y repetición fuera de ventana.

### DT-I-011 · Observabilidad HTTP

Middleware inicial Express toma tiempo monotónico con `process.hrtime.bigint()` antes de autenticar y asigna Request ID y Correlation ID validados. Un finalizador común administra resultado HTTP preparado y emite una vez Pino antes de escribir headers o cuerpo, también en rechazo de autenticación, autorización, Zod, negocio, 404 y error. Las rutas devuelven resultado al finalizador y middleware de errores convierte excepciones, incluso proxy y timeouts. `finish` o `close` pueden medir transporte por separado. La alternativa basada solo en `finish` incumple RNF-009.

La bitácora incluye identificadores de correlación en recuperación y coordinación, excluye la clave idempotente y cuerpos de pago y no sustituye consultas de estado persistente.

Log estructurado con servicio, método, nombre de ruta seguro sin parámetros sensibles, código, resultado, duración, clasificación de error y ambos IDs. Lista explícita de campos permitidos, más redacción Pino como segunda defensa. Nunca cabeceras de credenciales, tokens, contraseñas, cuerpos completos, URLs con query sensible ni datos privados. En salud operativa se exponen por API admin diagnósticos sanitizados, servicios disponibles, cantidad y antigüedad de pendientes, retraso de expiración y fallos por clase. Verificar tiempos con reloj controlado y orden antes del envío de respuesta, fallos y ausencia de secretos. CA-RNF-009-01 y CA-RNF-013-01.

### DT-I-012 · Web y mockups

SPA Vue 3/Vite/JS con History API, composables, cliente HTTP común y estado local. JWT exclusivamente en memoria. REV-015 y PRE-001: antes de confirmar, guardar en sessionStorage de la pestaña usuario de referencia, reserva, attemptRef, clave, cuerpo canónico mínimo y estado incierto. Límite local 24 h. No guardar credenciales ni datos bancarios. Tras recarga se requiere sesión nueva, comprobar mismo usuario y consultar reserva e intento autorizados. Ante resultado terminal o cierre de sesión explícito, eliminar registro. Con usuario diferente, no consultar el registro ajeno. Si falta almacenamiento o el intento no aparece, consultar datos persistentes permitidos de reserva, intento si se conoce y tickets/compra. No inferir rechazo o ausencia de ejecución. Si hay identificadores originales y el resultado sigue incierto, consultar o reenviar el mismo envío. No ofrecer otro intento deliberado mientras se desconozca el resultado. El almacenamiento de pestaña no asegura recuperación entre pestañas, sesiones, dispositivos, ni después de borrar datos. Unicidad por reserva sigue en backend.

REV-022. La lectura autenticada de reserva permite reconstruir estado persistente, no el contenido perdido de una confirmación. Consultar compra/tickets propios y, si se conoce attemptRef, el intento exacto. El resumen solo prueba resultados persistidos y puede no incluir toda la historia, ni mostrar una ejecución que aún no terminó. ATTEMPT_NOT_FOUND o rechazo de otro intento no descartan una operación en curso. Si faltan identidad original o contenido, no reconstruir el POST ni iniciar automáticamente otro pago; comunicar incertidumbre y permitir nuevas consultas. Con identidad y contenido originales, recuperar o reenviar la misma operación. Ninguna lectura emite una compra.

La UI distingue resultado simulado aprobado/rechazado, conflicto, operación en curso, resultado incierto, vencimiento, evento no habilitado, cotización desactualizada y coordinación pendiente. Un rechazo confirmado puede habilitar otro intento explícito mientras siga vigente; una respuesta perdida no habilita ese paso. La UI nunca muestra compra confirmada sin evidencia de API y el reloj visual no decide expiración.

```mermaid
sequenceDiagram
    participant W as Web
    participant T as Ticketing
    W->>W: Guardar identidad no secreta en sessionStorage
    W->>T: Confirmar intento simulado
    Note over W,T: Respuesta perdida o recarga
    W->>W: Nueva sesión y comprobación de usuario
    W->>T: Consultar intento autorizado
    alt Resultado persistido
        T-->>W: Compra confirmada o pago rechazado
        W->>W: Mostrar resultado y limpiar registro
    else Ausente o incierto
        W->>T: Reenviar el mismo intento si se conocen sus identidades
    end
```

```mermaid
sequenceDiagram
    participant W as Web
    participant G as Gateway
    participant C as Catalog
    participant T as Ticketing
    W->>G: Consultar disponibilidad
    G->>C: Verificar visibilidad comercial
    alt PUBLISHED comprobado
        G->>T: Composición interna autenticada
        T-->>G: Disponibilidad orientativa o estado de puerta
    else Evento no visible o fuente inaccesible
        G-->>W: 404 o 503 sin exponer inventario
    end
```

| Actor | Pantallas de mockup y recorrido funcional que se verificará |
| --- | --- |
| Cliente | Registro, sesión, catálogo/detalle, selector, reserva con vigencia, simulador, confirmación y tickets propios. Probar rechazo de pago, conflicto de asiento, intento vencido y respuesta perdida. |
| Event Owner | Sesión, mis eventos, edición, zonas, asientos y precios, publicación con preparación y seguimiento. Probar recursos ajenos, fallo de inventario y publicación pendiente. |
| Administrador | Sesión, usuarios, roles, eventos, ventas y diagnóstico. Probar permisos, recurso protegido y estado parcial de dependencia. |

Mockups académicos se revisan por recorrido y estados. La aplicación se prueba por separado contra APIs reales y persistencia. CA-EA-003-01, CA-RF-027-01 a 04 y CA-RNF-023-01.

### DT-I-013 · Entorno, pruebas e integración continua

Compose con gateway y web como puntos publicados, Identity, Catalog, Ticketing, PostgreSQL y NATS internos. Volúmenes de datos PostgreSQL y JetStream. Bootstrapping idempotente de bases y roles, migraciones por propietario y seed único de Administrador sin secretos en repositorio. Startup exige driver, URL y esquema migrado; liveness independiente de dependencias, readiness para dependencias decisivas. La caída de NATS señala degradación del publicador pero mantiene operaciones transaccionales cuando el contrato lo permite. Puertos internos restringidos a red de aplicación. Variables de conexión y credenciales por servicio, versionado de contrato, puertos, timeouts, TTL, backoff, políticas de retención y claves. No publicar puertos de base o broker por defecto. Arranque futuro: validar configuración, iniciar dependencias, migrar por propietario, ejecutar seed, iniciar servicios y Web, comprobar salud y recorrido HTTP. Comandos previstos `docker compose up`, `npm ci`, `npm run lint`, `npm run format:check`, `npm test`, `npm run test:integration` y `npm run contracts:check`. Su materialización pertenece a implementación.

| Nivel | Evidencia futura |
| --- | --- |
| Vitest | Reglas de modalidad, pago, transición, hash, políticas de precio, Zod y clasificación de fallos. Control de reloj, conversiones exactas y rutas negativas. |
| Supertest | Contratos y errores, permisos por actor/propiedad/rol vigente, JWT y credenciales, log previo al envío, checkout y corrección de status. |
| Testcontainers | Migraciones reales, aislamiento de bases, contadores, índices, unicidad persistente, commits/rollbacks, ACK y recuperación de ambos outbox. Recorridos con PostgreSQL y JetStream reales. |
| Concurrencia | Dos conexiones y barreras observables antes y después de guardas. Probar asiento único, exceso de cupos, asiento o zona distintos compatibles, cierres contra ventas, vencimiento y confirmación que espera. Probar dos claves y dos intentos sobre una reserva. Afirmar estado persistente y no depender solo de sleeps. |
| GitHub Actions | PR y ramas de integración conforme a DEV, Node fijo y npm ci con lockfile. Lint, formato, unidad, HTTP, validación OpenAPI y compatibilidad, integración con contenedores. Publicar reportes y marcar fallo del job si falla una comprobación. Sin umbral inventado ni k6 completo. |

Pruebas adicionales de I-004: 0.00 rechazado, 0.01 aceptado, negativos, escala, overflow e historial; listado y detalle para los cuatro estados con tickets e historial privados; consulta sin identificadores, intento ausente e incertidumbre; reanudación con JWT vencido y cambio de rol, comando o credencial incompatible; cambio crítico por ruta incorrecta, pérdida de respuesta, repetición, reinicio y apertura atrasada.

Pruebas técnicas adicionales: Zod y BigInt en límites de formato y acumulación; inserciones inválidas de NULL y referencias cruzadas; simulador reproducible, rollback, reenvío y poda; Web con recarga, otro usuario, sin almacenamiento y resultado ausente; ciclo cierre, expiración y reapertura con precio intacto; carrera compra/cancelación y rechazo terminal sin bloqueo residual; recuperación comercial, acuse histórico y permisos Owner/Admin; visibilidad de DRAFT, evento cerrado, terminal y caídas separadas de Catalog y Ticketing. Testcontainers verifica persistencia real. Estas evidencias no amplían el inventario de escenarios aprobados.

El entorno y CI cubren CA-RNF-015-01 a CA-RNF-017-01 según sus identificadores individuales, EA-001 y EA-005. La primera ejecución de contenedores y suites sigue pendiente.

### Seguimiento OBS

| OBS / riesgo | Propuesta, alternativas y estado | Evidencia futura y decisión |
| --- | --- | --- |
| OBS-001 · sobreventa, contadores, deadlock | DT-I-003. Guardas compartidas/exclusivas, CHECK/UNIQUE y orden global. Comparados revisión optimista, actualización condicional, aislamiento fuerte y 2PC. Abordado en diseño propuesto. | PostgreSQL real con carreras, distintos recursos, rollback, wait y reintento. Revisión técnica pendiente. |
| OBS-002 · vencer mientras espera | DT-I-004. clock_timestamp después de guardas, comparación estricta y worker recuperable. Alternativa now descartada. Abordado en diseño propuesto. | Ambos órdenes, igualdad, bloqueo, reproceso y rollback, CA-RF-009-01 a 04. |
| OBS-003 · operación duplicada o huérfana | DT-I-005, AP-028, REV-015/016. Resultado y clave en una transacción, attemptRef y digest inmutables. | Diseño consolidado. Probar rollback, recarga, repetición, hash y retención; operación pendiente. |
| OBS-004 · precio cambia o historial muta | DT-I-006, AP-027. ARS escala dos, precio congelado, revisión y límites exactos. | Diseño consolidado. Probar precio y cambios, cotización obsoleta, límites e historial. |
| OBS-005 · JWT con privilegio obsoleto | DT-I-007, AP-029. Identidad fresca, punto de autorización, versión y recuperación durable. | Diseño consolidado. Probar cambio de rol, fallo y operación ya autorizada. |
| OBS-006 · cancelación y cierre concurrente | DT-I-008, AP-030/031, REV-017/018. Cierre versionado, rechazo durable intacto y reapertura compatible. | Diseño consolidado. Probar carreras, cierre/reapertura, cancelación y acuse histórico. |

OBS-007 y OBS-008 permanecen en II. OBS-009 a OBS-012 permanecen en III. Los mecanismos requieren revisión, implementación y pruebas antes de cerrar controles.

### Trazabilidad por requisito normativo y escenario

Los nombres identifican el escenario en el delta vinculado. Las referencias de CA y RN corresponden a los bloques aprobados. Las pruebas describen evidencia futura y las decisiones técnicas están sujetas a revisión. Se conservan las nueve capacidades, 44 requisitos, 111 escenarios, 19 RF, 15 RNF, ocho RN y 70 CA de I, con 61 CA asociados a escenarios.

| Capacidad y requisito | Escenarios del delta | Propietario y contrato | Diseño y políticas relacionadas | RN, CA y OBS del bloque | Evidencia futura |
| --- | --- | --- | --- | --- | --- |
| [administrative-operations](specs/administrative-operations/spec.md) · Gestión autorizada del Core | Gestión administrativa permitida; Cliente sin facultades administrativas; Event Owner sin facultades administrativas | Gateway / Identity / Catalog / Ticketing · Rutas admin y propietario | DT-I-001/007/009 · Revisión técnica | RN-007, CA-RF-026-01, CA-RF-002-01 | Supertest, permisos e historial |
| [administrative-operations](specs/administrative-operations/spec.md) · Consulta de actividad | Consulta de ventas; Consulta de información operativa | Gateway / Identity / Catalog / Ticketing · Rutas admin y propietario | DT-I-001/007/009 · Revisión técnica | RN-007, CA-RF-026-01 | Supertest, permisos e historial |
| [administrative-operations](specs/administrative-operations/spec.md) · Integridad de ventas e historial | Edición que rompe un compromiso; Eliminación indebida del historial | Gateway / Identity / Catalog / Ticketing · Rutas admin y propietario | DT-I-001/007/009 · PN-I-004/005 | RN-007, RN-011, OBS-006, CA-RF-026-02 | Supertest, permisos e historial |
| [core-web-journeys](specs/core-web-journeys/spec.md) · Mockups académicos por actor | Revisión visual de los tres recorridos | Web / Gateway · Recorridos y API pública | DT-I-009/012 · Revisión técnica | CA-EA-003-01 | Revisión de mockups y Web con APIs reales |
| [core-web-journeys](specs/core-web-journeys/spec.md) · Vistas integradas con APIs reales | Integración y autoridad verificables | Web / Gateway · Recorridos y API pública | DT-I-009/012 · Revisión técnica | CA-RNF-023-01 | Revisión de mockups y Web con APIs reales |
| [core-web-journeys](specs/core-web-journeys/spec.md) · Recorrido funcional del Cliente | Recorrido completo de compra | Web / Gateway · Recorridos y API pública | DT-I-009/012 · Revisión técnica | CA-RF-027-01 | Revisión de mockups y Web con APIs reales |
| [core-web-journeys](specs/core-web-journeys/spec.md) · Recorrido funcional del Event Owner | Gestión y publicación de evento propio | Web / Gateway · Recorridos y API pública | DT-I-009/012 · Revisión técnica | CA-RF-027-02 | Revisión de mockups y Web con APIs reales |
| [core-web-journeys](specs/core-web-journeys/spec.md) · Recorrido funcional del Administrador | Gestiones y consultas administrativas | Web / Gateway · Recorridos y API pública | DT-I-009/012 · Revisión técnica | CA-RF-027-03 | Revisión de mockups y Web con APIs reales |
| [core-web-journeys](specs/core-web-journeys/spec.md) · Estados observables de la interfaz | Indisponibilidad y error de API; Fallo de red durante una operación; Acceso denegado; Reserva vencida o pago rechazado | Web / Gateway · Recorridos y API pública | DT-I-009/012 · Revisión técnica | CA-RF-027-04 | Revisión de mockups y Web con APIs reales |
| [event-catalog](specs/event-catalog/spec.md) · Propiedad y gestión comercial del evento | Creación con datos mínimos y consulta posterior; Datos mínimos incompletos; Gestión por el propietario; Intento sobre evento ajeno | Catalog / Ticketing · Eventos, publicación, cierre y progreso | DT-I-002/008/009 · Revisión técnica | RN-006, CA-RF-025-01, CA-RF-005-01, CA-RF-003-02 | API, carreras de cierre y comandos |
| [event-catalog](specs/event-catalog/spec.md) · Publicación y oferta efectiva | Publicación y habilitación válidas; Publicación sin inventario válido; Listado y detalle de eventos publicados; Compra en evento no elegible | Catalog / Ticketing · Eventos, publicación, cierre y progreso | DT-I-002/008/009 · Revisión técnica | RN-011, CA-RF-005-01, CA-RF-005-02 | API, carreras de cierre y comandos |
| [event-catalog](specs/event-catalog/spec.md) · Cierre comercial sin pérdida de compromisos | Cancelación con ventas confirmadas; Cierre efectivo y compra posterior | Catalog / Ticketing · Eventos, publicación, cierre y progreso | DT-I-002/008/009 · PN-I-004/005 | RN-011, OBS-006, CA-RF-005-02 | API, carreras de cierre y comandos |
| [http-request-logging](specs/http-request-logging/spec.md) · Registro previo al envío | Duración controlada y orden de registro; Fallo de autenticación; Denegación de autorización; Error de validación; Error de servidor | Gateway y servicios · Finalizador HTTP y correlación | DT-I-009/011 · Revisión técnica | CA-RNF-009-01 | Reloj controlado, rechazo y redacción |
| [http-request-logging](specs/http-request-logging/spec.md) · Correlación de solicitudes | Propagación de identificadores | Gateway y servicios · Finalizador HTTP y correlación | DT-I-009/011 · Revisión técnica | Trazabilidad del bloque vinculante | Reloj controlado, rechazo y redacción |
| [http-request-logging](specs/http-request-logging/spec.md) · Redacción de información sensible | Credenciales en solicitudes exitosas y rechazadas; Error con datos sensibles | Gateway y servicios · Finalizador HTTP y correlación | DT-I-009/011 · Revisión técnica | CA-RNF-013-01 | Reloj controlado, rechazo y redacción |
| [identity-access](specs/identity-access/spec.md) · Alta pública y Administrador inicial | Registro de Cliente; Solicitud de alta con privilegios; Inicio de sesión del Administrador inicial | Identity y propietarios · Auth, autorización y rol | DT-I-002/007/009 · Revisión técnica | CA-RF-024-01, CA-RF-024-02 | Supertest JWT, recurso y rol |
| [identity-access](specs/identity-access/spec.md) · Autenticación de solicitudes protegidas | Autenticación válida; Credenciales de inicio inválidas; Acceso sin autenticación; JWT inválido o manipulado; JWT vencido | Identity y propietarios · Auth, autorización y rol | DT-I-002/007/009 · Revisión técnica | CA-RF-001-01, CA-RF-023-01, CA-RF-001-02 | Supertest JWT, recurso y rol |
| [identity-access](specs/identity-access/spec.md) · Autorización efectiva por rol y recurso | Operaciones autorizadas por rol; Publicación solicitada por Cliente; Gestión de un evento ajeno; Consulta de ticket ajeno | Identity y propietarios · Auth, autorización y rol | DT-I-002/007/009 · PN-I-003 | RN-006, RN-007, OBS-005, CA-RF-002-01, CA-RF-003-01, CA-RF-003-02, CA-RF-003-03 | Supertest JWT, recurso y rol |
| [identity-access](specs/identity-access/spec.md) · Asignación del rol Event Owner | Promoción administrativa; Autopromoción denegada | Identity y propietarios · Auth, autorización y rol | DT-I-002/007/009 · Revisión técnica | RN-007, CA-RF-004-01, CA-RF-004-02 | Supertest JWT, recurso y rol |
| [identity-access](specs/identity-access/spec.md) · Protección de contraseñas | Persistencia de contraseña protegida | Identity y propietarios · Auth, autorización y rol | DT-I-002/007/009 · Revisión técnica | CA-RNF-013-01 | Supertest JWT, recurso y rol |
| [service-integration](specs/service-integration/spec.md) · APIs funcionales del Core | Recorrido integral por API | Servicios propietarios · HTTP interno, outbox, Compose y CI | DT-I-001/003/009/010/013 · Revisión técnica | CA-RNF-001-01, CA-EA-004-01 | PostgreSQL, JetStream, OpenAPI, CI |
| [service-integration](specs/service-integration/spec.md) · Validación de entradas en límites del backend | Entrada conforme al contrato; Entrada incompatible; Solicitud directa que elude la interfaz | Servicios propietarios · HTTP interno, outbox, Compose y CI | DT-I-001/003/009/010/013 · Revisión técnica | Trazabilidad del bloque vinculante | PostgreSQL, JetStream, OpenAPI, CI |
| [service-integration](specs/service-integration/spec.md) · Propiedad y aislamiento de datos | Escrituras propietarias e inspección de aislamiento | Servicios propietarios · HTTP interno, outbox, Compose y CI | DT-I-001/003/009/010/013 · Revisión técnica | CA-RNF-014-01 | PostgreSQL, JetStream, OpenAPI, CI |
| [service-integration](specs/service-integration/spec.md) · Intercambios mediante contratos | Interacción HTTP conforme al contrato; Interacción asíncrona conforme al contrato | Servicios propietarios · HTTP interno, outbox, Compose y CI | DT-I-001/003/009/010/013 · Revisión técnica | CA-RNF-005-01 | PostgreSQL, JetStream, OpenAPI, CI |
| [service-integration](specs/service-integration/spec.md) · Atomicidad de confirmación y outbox | Fallo previo al commit; Confirmación exitosa con intermediario caído | Servicios propietarios · HTTP interno, outbox, Compose y CI | DT-I-001/003/009/010/013 · Revisión técnica | CA-RNF-022-01, CA-RNF-006-02 | PostgreSQL, JetStream, OpenAPI, CI |
| [service-integration](specs/service-integration/spec.md) · Recuperación sin efectos duplicados | Recuperación de una publicación pendiente; Pérdida de respuesta tras confirmar | Servicios propietarios · HTTP interno, outbox, Compose y CI | DT-I-001/003/009/010/013 · Revisión técnica | CA-RNF-006-03, CA-RNF-006-01 | PostgreSQL, JetStream, OpenAPI, CI |
| [service-integration](specs/service-integration/spec.md) · Atomicidad y recuperación de publicaciones de Catalog | Mutación y outbox atómicos; Rollback de Catalog; Mutación con NATS indisponible; Recuperación de una publicación de Catalog | Servicios propietarios · HTTP interno, outbox, Compose y CI | DT-I-001/003/009/010/013 · Revisión técnica | Trazabilidad del bloque vinculante | PostgreSQL, JetStream, OpenAPI, CI |
| [service-integration](specs/service-integration/spec.md) · Integridad transaccional concurrente del Core | Operaciones concurrentes en PostgreSQL | Servicios propietarios · HTTP interno, outbox, Compose y CI | DT-I-001/003/009/010/013 · Revisión técnica | RN-001, RN-002, RN-003, RN-004, RN-009, OBS-001, OBS-002, CA-RNF-002-01 | PostgreSQL, JetStream, OpenAPI, CI |
| [service-integration](specs/service-integration/spec.md) · Despliegue independiente compatible | Actualización compatible de un servicio | Servicios propietarios · HTTP interno, outbox, Compose y CI | DT-I-001/003/009/010/013 · Revisión técnica | CA-RNF-008-01 | PostgreSQL, JetStream, OpenAPI, CI |
| [service-integration](specs/service-integration/spec.md) · Entorno local reproducible | Inicio desde entorno limpio | Servicios propietarios · HTTP interno, outbox, Compose y CI | DT-I-001/003/009/010/013 · Revisión técnica | CA-RNF-015-01 | PostgreSQL, JetStream, OpenAPI, CI |
| [service-integration](specs/service-integration/spec.md) · Contratos publicados y mantenibilidad | Contratos y controles verificables | Servicios propietarios · HTTP interno, outbox, Compose y CI | DT-I-001/003/009/010/013 · Revisión técnica | CA-RNF-016-01 | PostgreSQL, JetStream, OpenAPI, CI |
| [service-integration](specs/service-integration/spec.md) · Pruebas repetibles del Core | Repetición de pruebas en entornos equivalentes | Servicios propietarios · HTTP interno, outbox, Compose y CI | DT-I-001/003/009/010/013 · Revisión técnica | CA-RNF-017-01, CA-EA-005-01 | PostgreSQL, JetStream, OpenAPI, CI |
| [service-integration](specs/service-integration/spec.md) · Comprobaciones de integración continua | Resultados verificables de CI | Servicios propietarios · HTTP interno, outbox, Compose y CI | DT-I-001/003/009/010/013 · Revisión técnica | Trazabilidad del bloque vinculante | PostgreSQL, JetStream, OpenAPI, CI |
| [ticket-inventory](specs/ticket-inventory/spec.md) · Configuración autorizada de zonas y precios | Configuración de zona numerada; Identificador repetido; Configuración de zona por cupo; Emisión por modalidad | Ticketing · Inventario, disponibilidad y reserva | DT-I-002/003/006/009 · Revisión técnica | RN-007, CA-RF-006-01, CA-RF-006-02, CA-RF-007-01 | Concurrencia e invariantes reales |
| [ticket-inventory](specs/ticket-inventory/spec.md) · Exclusividad y capacidad comprometida | Último asiento bajo demanda concurrente; Demandas simultáneas por cupo; Asiento previamente vendido | Ticketing · Inventario, disponibilidad y reserva | DT-I-002/003/006/009 · Revisión técnica | RN-001, RN-002, RN-009, OBS-001, CA-RF-012-01, CA-RF-013-01, CA-RNF-002-01 | Concurrencia e invariantes reales |
| [ticket-inventory](specs/ticket-inventory/spec.md) · Protección de la configuración comprometida | Reducción de capacidad incompatible; Cambio de asiento incompatible | Ticketing · Inventario, disponibilidad y reserva | DT-I-002/003/006/009 · Revisión técnica | RN-002, RN-011, CA-RF-006-03 | Concurrencia e invariantes reales |
| [ticket-purchases](specs/ticket-purchases/spec.md) · Confirmación y emisión autorizadas | Compra válida con unidades reservadas; Reserva ajena; Reserva vencida; Evento no habilitado; Precio reservado e historial | Ticketing · Confirmación y tickets | DT-I-003/004/005/006/009/010 · PN-I-001 | RN-004, RN-007, RN-009, RN-011, OBS-004, CA-RF-010-01, CA-RF-009-02, CA-RF-005-02 | Idempotencia, PostgreSQL, pago e historial |
| [ticket-purchases](specs/ticket-purchases/spec.md) · Simulación de rechazo y nuevo intento | Pago rechazado; Nuevo intento dentro de la vigencia | Ticketing · Confirmación y tickets | DT-I-003/004/005/006/009/010 · PN-I-002 | OBS-003, CA-RF-011-01, CA-RF-011-02 | Idempotencia, PostgreSQL, pago e historial |
| [ticket-purchases](specs/ticket-purchases/spec.md) · Alcance y compatibilidad de la clave | Repetición después de perder la respuesta; Repetición después de recibir la respuesta; Solicitudes idénticas concurrentes; Contenido incompatible durante las 24 horas; Claves iguales de usuarios distintos; Separación entre operaciones | Ticketing · Confirmación y tickets | DT-I-003/004/005/006/009/010 · PN-I-002 | RN-003, OBS-003, CA-RF-014-01, CA-RNF-006-01, CA-RF-014-03, CA-RF-014-02, CA-RNF-003-01, CA-RF-014-04, CA-RNF-003-02, CA-RF-014-05 | Idempotencia, PostgreSQL, pago e historial |
| [ticket-purchases](specs/ticket-purchases/spec.md) · Unicidad persistente de compra | Confirmaciones concurrentes con claves distintas; Reintento después de la retención | Ticketing · Confirmación y tickets | DT-I-003/004/005/006/009/010 · Revisión técnica | RN-003, RN-009, CA-RF-012-02, CA-RF-014-06 | Idempotencia, PostgreSQL, pago e historial |
| [ticket-purchases](specs/ticket-purchases/spec.md) · Consulta de tickets propios | Consulta propia; Consulta ajena denegada | Ticketing · Confirmación y tickets | DT-I-003/004/005/006/009/010 · Revisión técnica | RN-007, CA-RF-003-03 | Idempotencia, PostgreSQL, pago e historial |
| [ticket-reservations](specs/ticket-reservations/spec.md) · Reserva temporal autorizada | Reserva válida de asiento; Reserva válida por cupo; Inventario indisponible; Duración inicial de diez minutos; Duración alternativa; Reservas incompatibles simultáneas; Evento en borrador; Evento publicado sin habilitación; Venta cerrada; Evento cancelado o finalizado | Ticketing · Reservas y expiración | DT-I-003/004/008/009 · PN-I-001 | OBS-004, CA-RF-008-01, CA-RF-009-03, CA-RF-012-01, RN-011, RN-001, RN-002, RN-007, OBS-001 | Puerta, carreras, cupo y reloj |
| [ticket-reservations](specs/ticket-reservations/spec.md) · Expiración con liberación única | Expiración normal; Expiración repetida y concurrente | Ticketing · Reservas y expiración | DT-I-003/004/008/009 · Revisión técnica | RN-004, OBS-002, CA-RF-009-01 | Puerta, carreras, cupo y reloj |
| [ticket-reservations](specs/ticket-reservations/spec.md) · Exclusión entre confirmación y vencimiento | Confirmación válida gana la carrera; Vencimiento gana la carrera; Confirmación efectiva tardía | Ticketing · Reservas y expiración | DT-I-003/004/008/009 · Revisión técnica | RN-004, RN-009, OBS-001, OBS-002, CA-RF-009-04, CA-RF-010-01, CA-RF-009-02 | Puerta, carreras, cupo y reloj |

Los nueve CA sin escenario de producto conservan su naturaleza. CA-RNF-002-02 remite a DT-I-003 y CA-RNF-004-01 a DT-I-001/002. CA-EA-001-01 remite a CONTRIBUTE.md y DT-I-013. CA-EA-002-01 y CA-RM-003-02 se verifican en cierre y archivado. CA-EA-006-01 remite a bitácoras y evidencia histórica parcial. CA-RM-001-01 requiere cotejar comportamiento implementado con deltas, CA-RM-002-01 la secuencia de los tres incrementos y CA-RM-003-01 el único change y su recorrido. EA-003, EA-004 y EA-005 conservan los escenarios de mockups, APIs y suites. El [registro I-002](../../../../docs/bitacora/I-002.md#matriz-de-criterios-maestros-aplicables-a-i) y [su reconciliación](../../../../docs/bitacora/I-002.1.md#archivos-afectados-y-trazabilidad) conservan la clasificación maestra.

## Risks / Trade-offs

| Riesgo y causa | Impacto y mitigación | Alternativa, límite y evidencia |
| --- | --- | --- |
| Sobreventa, cupo negativo o doble consumo parando guardas antes de commit | Proteger puerta e inventario, CHECK/UNIQUE y transiciones locales. | Optimismo puro exige reintentos y deja recursos cruzados. Probar carreras sobre filas reales. |
| Deadlock por orden inverso o sección larga | Orden estable, transacciones pequeñas, reintento confirmado. | SERIALIZABLE no evita necesidad de recuperación. Medir esperas y comprobar ausencia de intercalados incompatibles. |
| Compra después de vencer por reloj congelado o atraso worker | Muestra SQL tras bloqueos y expiración única. | Aceptar menor disponibilidad conservadora. Probar espera y caída. |
| Resultado idempotente incorrecto por hash o pérdida de respuesta | Canonicalización, recuperación por identidad estable y unicidad persistente. | Lease separado requiere cercar reanudación. Probar crash y reenvío incompatible. |
| Reapertura atrasada o fallos parciales | Generación de puerta y acuses durables; el estado pendiente es visible. | 2PC reduce disponibilidad. Probar reinicio, timeout y orden inverso. |
| Privilegio obsoleto o secreto expuesto | Validación fresca, credenciales separadas y allowlist de log. | JWT autónomo es más disponible, con ventana de exposición. Medir impacto de Identity y probar fallo cerrado. |
| Pérdida o duplicación por ACK perdido o stream lleno | Outbox local, token de reclamación, identidad estable y alarmas. | Duplicados fuera de ventana son posibles. Inyectar fallos reales. |
| Dependencia caída o Web diverge del estado persistido | Presupuesto, resultado incierto y reconsulta autorizada. | No confundir recepción de solicitud con commit. Probar red y lectura parcial. |
| Inicialización divergente | Migraciones y seed repetibles, readiness y roles propietarios. | Sin sincronización destructiva. Probar arranque limpio y reinicio preservando datos. |

## Migration Plan

Puesta en marcha inicial sin legado. Preparar contratos compatibles y bases propietarias, aplicar migraciones versionadas, seed de Identity, habilitar servicios propietarios y publicadores, iniciar Gateway y Web, validar recorrido de los tres actores y evidencias de concurrencia. Ticketing arranca con puertas cerradas hasta coordinación. Depurar configuraciones y validar arranque limpio antes de aceptar ventas. En rollback técnico preferir volver al binario compatible con el esquema expandido, mantener datos y pendientes y cerrar puerta por comando confirmado ante duda. Los cambios incompatibles requieren estrategia aprobada; conservar historial y evitar revertir con pérdida. Probar restauración de operación y reanudación de outbox antes de archivar.

## Open Questions

Las cinco políticas PN-I-001 a PN-I-005, las trece decisiones técnicas de la línea base y el cierre de I-003 e I-003.1 se aprobaron en AP-035 a AP-040. AP-038 y AP-039 resuelven precio mínimo y visibilidad pública. Las precisiones REV-022 a REV-024 fueron confirmadas para la fase B de I-004 y se registran en [ADR-013](../../../../docs/architecture/adr/ADR-013.md). No se identificó otra cuestión residual en estas precisiones. La fase C requiere instrucción posterior y la evidencia operativa sigue pendiente.

### Reconciliación de políticas y auditoría

| AP / PN / REV | DT-I y capacidad | Requisito normativo y CA de referencia | OBS y evidencia futura |
| --- | --- | --- | --- |
| AP-027 / PN-I-001 | 002/003/006/009/012/013 · reservas y compras | Reserva temporal autorizada; Confirmación y emisión autorizadas. CA-RF-008-01, CA-RF-010-01, CA-RF-025-01 | OBS-004. Precio, cotización, overflow e historial. |
| AP-028 / PN-I-002 / REV-015/016 | 002/003/005/009/012/013 · compras y Web | Simulación de rechazo y nuevo intento; Alcance y compatibilidad de la clave. CA-RF-011-01/02, CA-RF-014-01 a 06, CA-RNF-023-01 | OBS-003. Recarga, mismo intento, resultado determinista, poda y cambio de usuario. |
| AP-029 / PN-I-003 | 002/007/008/009/011/012/013 · identidad e integración | Autorización efectiva por rol y recurso. CA-RF-003-01 a 03, CA-RF-004-02, CA-RF-023-01 | OBS-005. Versión obsoleta, fallo Identity, autorización previa e intención reanudada. |
| AP-030 / PN-I-004 / REV-018 | 002/003/008/009/013 · catálogo y administración | Cierre comercial sin pérdida de compromisos. CA-RF-005-02, CA-RF-026-02 | OBS-006. Compra contra cancelación, acuse histórico y rechazo sin efectos. |
| AP-031 / PN-I-005 / REV-017 | 002/003/004/006/008/009/012/013 · reservas, catálogo y compras | Expiración con liberación única; Confirmación y emisión autorizadas. CA-RF-009-01 a 04, CA-RF-010-01 | OBS-001/002/004/006. Cierre, expiración, reapertura, precio histórico. |
| AP-032/033/034 / REV-019 | 002/003/006/013 · inventario y service-integration | Exclusividad y capacidad comprometida; Propiedad y aislamiento de datos. CA-RF-012-01/02, CA-RF-013-01, CA-RNF-002-01 | OBS-001. Inserciones negativas y validación de guardas. |
| AP-032/033/034 / REV-020 | 001/002/008/009/012 · catálogo y Web | Publicación y oferta efectiva; Recorrido funcional del Cliente. CA-RF-005-01/02, CA-RF-027-01 | OBS-006. Consultas públicas/privadas y fallo parcial. |
| AP-033 / REV-021 | Bitácora, sin cambio de especificación | EA-006, trazabilidad documental | Incorporación posterior de I-003 en a6b5f16. |

| AP-038 · mínimo unitario | 002/006/009/013 · inventario, reservas y compra | Configuración autorizada y confirmación histórica. CA-RF-006-01, CA-RF-010-01 | OBS-004. Mínimo, formato, máximos y congelación. |
| AP-039 · visibilidad comercial | 001/008/009/012/013 · catálogo y Web | Publicación y oferta efectiva. CA-RF-005-01/02, CA-RF-027-01 | OBS-006. Visibilidad de estados, puerta e historial privado. |
| AP-041 · REV-022 | 005/009/012/013 · compras y Web | Alcance y compatibilidad de la clave. CA-RF-014-01, CA-RNF-023-01 | OBS-003. Pérdida de identidad local y consulta autorizada. |
| AP-041 · REV-023 | 007/008/009/013 · identidad e integración | Autorización efectiva e intercambios. CA-RF-003-02, CA-RNF-005-01 | OBS-005/006. Reinicio, JWT previo y comando fuera de alcance. |
| AP-041 · REV-024 | 002/003/008/009/012/013 · inventario y catálogo | Protección de la configuración comprometida. CA-RF-006-03, CA-RF-005-02 | OBS-001/006. Identidad estable y ruta incorrecta. |

La revisión no altera DT-I-010 ni agrega eventos o consumidores. La matriz original conserva 44 requisitos, 111 escenarios y 70 CA maestros. Las pruebas complementarias de esta consolidación son evidencia futura, no escenarios añadidos al delta.
