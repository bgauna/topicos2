# service-integration Specification

## Purpose

Esta capacidad establece los contratos entre servicios, la propiedad de los datos y la recuperación de operaciones ya confirmadas.

## Requirements

### Requirement: APIs funcionales del Core

El Core SHALL ofrecer por Gateway APIs funcionales de identidad, gestión y publicación de eventos, inventario, reservas y compras. Las respuestas y efectos persistentes deberán corresponder al resultado de negocio de la operación.

Trazabilidad — RNF-001, EA-004.

#### Scenario: Recorrido integral por API

- **GIVEN** un Core iniciado, un propietario autorizado, un Cliente y configuración de inventario válida.
- **WHEN** se autentican los actores, se publica y habilita el evento, y el Cliente reserva y compra por API.
- **THEN** el resultado observable y el estado persistido muestran la publicación y una compra con sus tickets conforme a los contratos.

Criterios — CA-RNF-001-01, CA-EA-004-01.

### Requirement: Validación de entradas en límites del backend

El backend SHALL validar con Zod las entradas en sus límites según los contratos aplicables. Una entrada incompatible se rechaza antes de producir efectos persistentes de negocio, con un error conforme al contrato que excluya credenciales y detalles internos sensibles. La validación de la interfaz no sustituye esta verificación.

Trazabilidad — RNF-013, RNF-016, ADR-003 y propuesta aprobada.

#### Scenario: Entrada conforme al contrato

- **GIVEN** un actor autorizado y una entrada válida con las demás precondiciones satisfechas.
- **WHEN** envía la operación al backend.
- **THEN** la validación acepta la entrada y permite continuar el procesamiento.

#### Scenario: Entrada incompatible

- **GIVEN** una entrada que incumple el contrato.
- **WHEN** el backend procesa la solicitud.
- **THEN** devuelve un error conforme al contrato y no queda ningún efecto persistente de negocio.

#### Scenario: Solicitud directa que elude la interfaz

- **GIVEN** una solicitud manipulada que no pasó por la validación de la interfaz.
- **WHEN** se envía directamente al backend.
- **THEN** el backend la rechaza sin efectos de negocio y la respuesta no expone credenciales ni detalles internos sensibles; los registros conservan la redacción de http-request-logging.

### Requirement: Propiedad y aislamiento de datos

Identity, Catalog y Ticketing SHALL escribir solo sus datos propietarios, respectivamente identidad y roles, datos comerciales y propiedad del evento, e inventario, reservas y compras. Cada servicio persistente usa su propia base en una instancia PostgreSQL inicialmente compartida, sin escrituras directas ajenas ni relaciones físicas entre bases.

Trazabilidad — RNF-004, RNF-014, DF-011, AMB-005, ADR-004.

#### Scenario: Escrituras propietarias e inspección de aislamiento

- **GIVEN** los servicios persistentes del Core configurados y operaciones válidas para cada propietario.
- **WHEN** se realizan las escrituras y se inspeccionan sus bases, configuración y relaciones.
- **THEN** cada escritura se realiza en la base propia y no hay escrituras ni relaciones físicas entre bases de servicios.

Criterios — CA-RNF-014-01.

### Requirement: Intercambios mediante contratos

Los servicios SHALL usar contratos explícitos y fronteras autenticadas según corresponda. HTTP comunica interacciones síncronas y NATS JetStream los hechos asíncronos que requieren persistencia.

Trazabilidad — RNF-005, AMB-005, ADR-005.

#### Scenario: Interacción HTTP conforme al contrato

- **GIVEN** dos componentes del Core y un intercambio HTTP válido, por ejemplo la coordinación de preparación de inventario.
- **WHEN** el emisor autorizado ejecuta la interacción.
- **THEN** el destino devuelve el resultado previsto en el contrato.

Criterios — CA-RNF-005-01.

#### Scenario: Interacción asíncrona conforme al contrato

- **GIVEN** una operación confirmada con publicación prevista y un consumidor de integración.
- **WHEN** se publica el hecho por JetStream.
- **THEN** el consumidor de integración puede recibir y verificar el mensaje según el contrato.

Criterios — CA-RNF-005-01.

### Requirement: Atomicidad de confirmación y outbox

Ticketing SHALL confirmar la compra, el efecto sobre inventario y su publicación pendiente en la misma transacción local de PostgreSQL mediante Transactional Outbox. Una reversión no deja la compra ni la publicación pendiente ni consume el inventario de esa operación.

Trazabilidad — RNF-002, RNF-006, RNF-022, AMB-005, ADR-007, ADR-009.

#### Scenario: Fallo previo al commit

- **GIVEN** una confirmación con una publicación asociada y una reserva previa.
- **WHEN** se fuerza un fallo antes del commit.
- **THEN** no quedan compra confirmada, tickets ni evento pendiente del intento y el inventario no pasa a vendido.

Criterios — CA-RNF-022-01.

#### Scenario: Confirmación exitosa con intermediario caído

- **GIVEN** una confirmación válida con NATS inaccesible.
- **WHEN** PostgreSQL confirma la transacción.
- **THEN** compra, efecto sobre inventario y evento pendiente quedan persistidos desde el mismo commit, y el fallo externo no revierte esa compra.

Criterios — CA-RNF-006-02, CA-RNF-022-01.

### Requirement: Recuperación sin efectos duplicados

El Core SHALL recuperar publicaciones pendientes después del restablecimiento de NATS y registrar el despacho sin repetir la compra ni el consumo de inventario. Cuando la respuesta de compra se pierde, un reintento compatible reconoce la confirmación original conforme a ticket-purchases.

Trazabilidad — RNF-006, RNF-022, RNF-003, AMB-004, AMB-005, ADR-008, ADR-009.

#### Scenario: Recuperación de una publicación pendiente

- **GIVEN** una compra confirmada con publicación pendiente por caída de NATS.
- **WHEN** se restablece la conexión y el publicador recupera el pendiente.
- **THEN** se publica por JetStream, queda constancia del despacho y se conserva un único efecto de negocio.

Criterios — CA-RNF-006-03.

#### Scenario: Pérdida de respuesta tras confirmar

- **GIVEN** una compra confirmada cuyo servicio se interrumpe antes de entregar la respuesta.
- **WHEN** se restablece el servicio y el Cliente repite una solicitud compatible.
- **THEN** se reconoce la compra existente y se mantiene un único consumo de inventario.

Criterios — CA-RNF-006-01.

### Requirement: Atomicidad y recuperación de publicaciones de Catalog

Catalog SHALL persistir cada mutación comercial que requiera un evento y su registro de outbox en la misma transacción local propietaria. Una reversión deja ambos sin efecto. Una caída de NATS no revierte un cambio confirmado. La recuperación conserva el Event ID, registra el despacho tras la confirmación de JetStream y no repite la mutación ni habilita ventas.

Trazabilidad — RNF-005, RNF-006, RNF-022, AMB-005, ADR-005, ADR-009.

#### Scenario: Mutación y outbox atómicos

- **GIVEN** una mutación autorizada que debe emitir un evento.
- **WHEN** se confirma su transacción local.
- **THEN** el cambio y el registro pendiente quedan persistidos en el mismo commit.

#### Scenario: Rollback de Catalog

- **GIVEN** una mutación con publicación prevista.
- **WHEN** se fuerza un fallo antes del commit.
- **THEN** el intento no deja cambio confirmado ni evento pendiente publicable.

#### Scenario: Mutación con NATS indisponible

- **GIVEN** NATS inaccesible y una transacción local que puede confirmarse.
- **WHEN** Catalog confirma el cambio.
- **THEN** la mutación persiste y su publicación permanece pendiente y recuperable.

#### Scenario: Recuperación de una publicación de Catalog

- **GIVEN** un evento pendiente de un cambio confirmado.
- **WHEN** se restablece NATS y se recupera la publicación.
- **THEN** JetStream lo confirma con el mismo Event ID y queda registrado el despacho sin repetir la mutación ni cambiar la habilitación de venta.

### Requirement: Integridad transaccional concurrente del Core

Ticketing SHALL preservar en PostgreSQL las garantías de ticket-inventory, ticket-reservations y ticket-purchases durante operaciones concurrentes y ante fallos transaccionales locales.

Trazabilidad — RNF-002, RN-001, RN-002, RN-003, RN-004, RN-009, AMB-005, OBS-001, OBS-002.

#### Scenario: Operaciones concurrentes en PostgreSQL

- **GIVEN** un asiento y una zona con cupo sobre PostgreSQL real.
- **WHEN** se superponen reservas, confirmaciones y expiraciones del mismo inventario.
- **THEN** permanecen la exclusividad, el límite de cupo, la unicidad de compra y liberación y el cómputo único del compromiso.

Criterios — CA-RNF-002-01.

### Requirement: Despliegue independiente compatible

Cada servicio SHALL poder actualizar su despliegue de manera independiente mientras conserve la compatibilidad de sus contratos.

Trazabilidad — RNF-008, ADR-001.

#### Scenario: Actualización compatible de un servicio

- **GIVEN** dos servicios del Core en ejecución y una actualización compatible del primero.
- **WHEN** se despliega solo la actualización del primero.
- **THEN** el otro conserva su despliegue y supera las comprobaciones de disponibilidad.

Criterios — CA-RNF-008-01.

### Requirement: Entorno local reproducible

El Core SHALL ofrecer un entorno local reproducible con Docker Compose y prerrequisitos documentados.

Trazabilidad — RNF-015, DF-012.

#### Scenario: Inicio desde entorno limpio

- **GIVEN** un entorno local limpio con los prerrequisitos documentados.
- **WHEN** se inicia el Core mediante Docker Compose siguiendo la guía.
- **THEN** los componentes necesarios quedan operativos y permiten repetir el recorrido documentado.

Criterios — CA-RNF-015-01.

### Requirement: Contratos publicados y mantenibilidad

El Core SHALL documentar sus APIs HTTP en OpenAPI consultable por Swagger UI y mantener las comprobaciones aprobadas de ESLint y Prettier.

Trazabilidad — RNF-016.

#### Scenario: Contratos y controles verificables

- **GIVEN** las APIs del Core y un cambio de código de prueba.
- **WHEN** se consulta el contrato publicado y se ejecutan las comprobaciones con un control de infracción deliberado.
- **THEN** las operaciones ejercitadas coinciden con sus contratos y las infracciones de control se detectan.

Criterios — CA-RNF-016-01.

### Requirement: Pruebas repetibles del Core

El Core SHALL disponer de pruebas repetibles con datos controlados. Vitest verifica reglas de negocio con pruebas unitarias, Supertest verifica APIs HTTP, incluidos errores y permisos, y Testcontainers ejecuta la integración con PostgreSQL y NATS JetStream reales. Las garantías de concurrencia de inventario se comprueban con PostgreSQL real.

Trazabilidad — RNF-017, EA-005, ADR-011.

#### Scenario: Repetición de pruebas en entornos equivalentes

- **GIVEN** las suites de unidad e integración del Core con datos de prueba conocidos.
- **WHEN** se ejecutan según el procedimiento documentado en dos entornos equivalentes.
- **THEN** la suite informa sus resultados, ejercita éxito y rechazo y produce resultados repetibles.

Criterios — CA-RNF-017-01, CA-EA-005-01.

### Requirement: Comprobaciones de integración continua

El Core SHALL ejecutar en GitHub Actions las pruebas aplicables y las comprobaciones de contratos, OpenAPI, ESLint y Prettier. Los resultados deben quedar disponibles e identificar las comprobaciones fallidas como tales.

Trazabilidad — RNF-015, RNF-016, RNF-017, EA-001, EA-005, ADR-011, DEV-007.

#### Scenario: Resultados verificables de CI

- **GIVEN** un cambio del Core y una ejecución de control con una comprobación deliberadamente fallida.
- **WHEN** se ejecuta GitHub Actions.
- **THEN** se ejecutan las comprobaciones aplicables, sus resultados quedan disponibles y la comprobación de control figura como fallida.

### Requirement: Proyecciones recuperables de Recommendations

Recommendations SHALL mantener proyecciones propias de catálogo y compras mediante hechos versionados. El efecto y la deduplicación se confirman juntos antes del ACK. El servicio SHALL recuperar historial anterior a la retención mediante lecturas autorizadas de los propietarios, con corte comprobable y reconciliación.

Trazabilidad — RNF-020, RNF-007, RNF-022, OBS-007, ADR-004, ADR-005, ADR-009.

#### Scenario: Inicio con historial fuera de retención

- **GIVEN** una proyección vacía y hechos previos fuera de JetStream.
- **WHEN** se inicializa desde fuentes autorizadas y llegan hechos durante las exportaciones.
- **THEN** el corte y la reconciliación producen catálogo e historial equivalentes a los registros autorizados, sin pérdida ni duplicación.

Criterios — CA-RNF-020-01, CA-RNF-007-02, OBS-007.

#### Scenario: Reentrega después del commit

- **GIVEN** un hecho cuyo efecto se confirmó y cuyo ACK se perdió.
- **WHEN** se reentrega ese hecho, incluso fuera de la ventana de deduplicación del transporte.
- **THEN** se reconoce el efecto previo y no se suma de nuevo una compra ni se retrocede una revisión de catálogo.

Criterios — CA-RNF-007-01, CA-RNF-022-02.

#### Scenario: Interrupción o corte incompleto

- **GIVEN** una reconstrucción interrumpida o una brecha detectada en la captura.
- **WHEN** se recupera el servicio.
- **THEN** reanuda desde evidencia durable o reinicia un corte verificable. Mientras el historial sea incierto informa indisponibilidad sin confundirlo con ausencia de señales.

Criterios — CA-RNF-007-02, OBS-007.

#### Scenario: Hechos concurrentes con la activación

- **GIVEN** una generación candidata conciliada y hechos llegando de forma concurrente.
- **WHEN** se intenta activar la candidata y ocurre un hecho antes o después del corte, o falla la transacción de traspaso.
- **THEN** el cambio de referencia y versión es atómico. Todo hecho confirmado queda en la generación legible, sin efectos duplicados. Una activación abortada conserva la referencia anterior.

Criterios — CA-RNF-007-02, REV-II-005.

#### Scenario: Eliminación de derivados y replay tardío

- **GIVEN** snapshots vencidos, generaciones abandonadas y compras proyectadas que alcanzaron su plazo.
- **WHEN** actúa la limpieza y después se reentrega una compra ya purgada.
- **THEN** se invalidan las lecturas vencidas, se eliminan únicamente derivados según sus plazos y el replay no reincorpora compras purgadas. Se preservan preferencias y registros autoritativos.

Criterios — CA-RNF-007-02, REV-II-006.

### Requirement: Independencia y límites de integración

Catalog y Ticketing SHALL conservar sus escrituras y la compatibilidad de los hechos existentes durante una caída de Recommendations. Las exportaciones para reconstrucción SHALL ser internas, acotadas y autorizadas por destino. Cada servicio conserva la propiedad de su base.

Trazabilidad — RNF-020, RNF-006, RNF-014, RNF-022, ADR-004, ADR-005.

#### Scenario: Consumidor indisponible durante una venta

- **WHEN** Recommendations está desconectado y Ticketing confirma una compra válida.
- **THEN** la compra y su outbox se confirman localmente y la proyección incorpora el hecho al recuperar el consumidor.

Criterios — CA-RNF-007-01, CA-RNF-022-02.

#### Scenario: Exportación sin credenciales autorizadas

- **WHEN** un Cliente, otro servicio o un solicitante sin el permiso de exportación intenta usar el contrato de recuperación.
- **THEN** el propietario rechaza la solicitud y no devuelve datos proyectables ni acceso a su almacenamiento.

Criterios — RNF-013, RNF-014, ADR-006.

#### Scenario: Snapshot fuera de presupuesto

- **GIVEN** una exportación autorizada que excede un límite de filas, bytes, tiempo o recursos, o se solapa con otra exportación del mismo propietario.
- **WHEN** se intenta materializar o publicar el snapshot.
- **THEN** el propietario aplica el presupuesto documentado, comunica la denegación y nunca entrega el resultado parcial como snapshot completo. Las operaciones normales conservan su acceso.

Criterios — OBS-007, REV-II-004.
