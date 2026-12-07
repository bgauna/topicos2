# Proposal

## Why

La Etapa I dará al Cliente un recorrido completo de compra, al Event Owner la gestión y publicación de sus eventos y al Administrador las funciones necesarias para operar el servicio. El Core protegerá asientos y cupos ante operaciones concurrentes, verificará permisos por rol y recurso, evitará compras duplicadas mediante idempotencia y unicidad persistente, y ofrecerá recuperación ante fallos parciales y trazabilidad operativa como base para los incrementos posteriores.

## What Changes

- Habilitar registro público como Cliente, Administrador inicial mediante seed, autenticación JWT y promoción a Event Owner por un Administrador. Verificar rol y acceso al recurso en backend, validar entradas con Zod y proteger las credenciales mediante bcrypt y redacción de registros.
- Permitir el diseño, gestión, publicación, listado y consulta de eventos. Cada evento tiene un único propietario y contempla título, descripción, categoría, organizador, participantes, ubicación, fecha, estado, zonas, asientos si corresponden y precios. El ciclo comercial abarca DRAFT, PUBLISHED, CANCELLED y FINISHED. La venta exige publicación y habilitación efectiva en Ticketing.
- Gestionar disponibilidad, precios, zonas con asientos identificados y zonas por cupo. Impedir conflictos sobre asientos, sobreocupación de zonas y cambios de configuración que invaliden compromisos. Las reservas serán exclusivas según la modalidad, con vigencia inicial configurable de 10 minutos y reposición única al vencer. La confirmación tardía no consume inventario.
- Confirmar compras sobre reservas vigentes y emitir tickets propios consultables. El simulador admite pagos aprobados y rechazados. Un rechazo preserva la reserva y permite otro intento mientras esté vigente. La confirmación convierte la reserva en venta sin duplicar el compromiso. Proteger la compra ante ejecución concurrente, reintentos y pérdida de respuesta mediante claves por usuario y operación, detección de reutilización incompatible y unicidad persistente por reserva.
- Dar al Administrador gestión de usuarios, roles y eventos y consulta de ventas e información operativa, preservando el historial y la integridad de ventas confirmadas.
- Entregar mockups de los tres actores y vistas funcionales contra las APIs. El Cliente podrá registrarse, iniciar sesión, listar y consultar eventos, elegir asiento o zona, reservar, comprar y consultar sus tickets. El Event Owner podrá iniciar sesión y gestionar sus eventos, zonas, asientos y publicación. El Administrador tendrá acceso a su recorrido operativo tras iniciar sesión. Representar éxito, error, fallo de red e indisponibilidad.
- Entregar APIs funcionales en servicios desplegables por separado, con HTTP y contratos OpenAPI consultables en Swagger UI. Usar PostgreSQL como fuente transaccional, bases por servicio y transacciones locales para las invariantes. El diseño justificará por operación la aplicabilidad de bloqueos optimistas y pesimistas, transacciones distribuidas, idempotencia y deduplicación.
- Persistir con Transactional Outbox las publicaciones de operaciones confirmadas y recuperarlas con NATS JetStream ante fallos parciales. En I se verificará que perder la respuesta o la disponibilidad de NATS preserve la compra y el inventario, y que pueda recuperarse la publicación. La convergencia de proyecciones y sus consumidores de producto corresponde a II, y la recuperación de consumidores de ventas masivas a III (CA-RNF-006-01 a CA-RNF-006-03, CA-RNF-022-01).
- Registrar éxito y fallo HTTP con Pino, identificadores de solicitud y correlación y tiempo monotónico desde recepción, incluida autenticación, autorización y procesamiento, hasta preparar la respuesta y antes de enviarla. Excluir credenciales de la bitácora. La medición de SSE se incorpora en III (CA-RNF-009-01, CA-RNF-013-01).
- Preparar el entorno reproducible con Docker Compose, pruebas unitarias y de integración y CI del Core. Verificar concurrencia e integridad con PostgreSQL real y publicación recuperable con JetStream. Aplicar Vitest, Supertest, Testcontainers, ESLint y Prettier (RNF-015 a RNF-017, DF-012, EA-001, EA-004, EA-005). Gestionar I como único change con OpenSpec y conservar su bitácora y artefactos para el archivado posterior a la verificación y aprobación (RM-001 a RM-003, EA-002, EA-006).
- **Fuera de I.** II abarca Recommendations, preferencias, proyecciones, recomendaciones, arranque en frío, Redis, políticas, invalidación y reconciliación de caché y sus vistas. III abarca Waiting Room, colas, admisión y turnos FIFO, backpressure, procesamiento ordenado bajo alta demanda, SSE, devoluciones con resolución administrativa, reintegro simulado y reposición, búsqueda avanzada con relevancia ponderada, umbrales, estrés con k6 y sus vistas. Se excluyen pagos reales, recomendaciones externas y servicios o funciones ajenos al alcance aprobado. La cancelación con ventas confirmadas requiere una política previa y queda diferida.

## Capabilities

### New Capabilities

Cada capacidad agrupa un comportamiento verificable por sus reglas o por el recorrido que ofrece. La separación permite especificar disponibilidad, transición de reserva y confirmación de compra sin duplicar sus garantías.

- `identity-access`: cuentas, credenciales, autenticación, roles y autorización sobre recursos (RF-001 a RF-004, RF-023, RF-024, RN-006, RN-007, RNF-013, DF-003, DF-004, AMB-001).
- `event-catalog`: propiedad, datos, ciclo comercial, publicación, habilitación efectiva de venta y consulta de eventos (RF-005, RF-025, RN-006, RN-011, AMB-002, AMB-013).
- `ticket-inventory`: configuración, disponibilidad, precios, modalidades y protección de asientos y cupos (RF-006, RF-007, RF-012, RF-013, RN-001, RN-002, RN-011, RNF-002, AMB-002).
- `ticket-reservations`: reserva temporal, exclusividad y vencimiento con reposición única (RF-008, RF-009, RN-001, RN-002, RN-004, RN-009, RNF-002, DF-002, AMB-003).
- `ticket-purchases`: pago simulado, confirmación, reintentos, idempotencia y emisión y consulta de tickets propios (RF-010, RF-011, RF-014, RN-003, RN-004, RN-007, RN-009, RN-011, RNF-002, RNF-003, DF-001, AMB-003, AMB-004).
- `administrative-operations`: alcance de la gestión operativa, permisos administrativos y protección del historial de ventas (RF-026 en I, RN-007, AMB-014).
- `http-request-logging`: trazabilidad, resultado, duración y protección de credenciales en HTTP convencional (RNF-009, RNF-013, AMB-011 en I).
- `service-integration`: coordinación del Core por contratos y publicación recuperable de operaciones confirmadas (RNF-001, RNF-004 a RNF-006, RNF-008, RNF-014, RNF-016, RNF-022 en I, DF-011, AMB-005).
- `core-web-journeys`: mockups y recorridos funcionales por actor con APIs reales y estados de interfaz verificables (RF-027, RNF-023 en I, DF-010, AMB-015, EA-003).

### Modified Capabilities

Sin capacidades modificadas. El inventario principal de OpenSpec está vacío.

## Impact

- `apps/api-gateway/` alojará la entrada HTTP, el enrutamiento, la autenticación y la correlación. `apps/web/` alojará los mockups y las vistas Vue 3 con Vite. `services/identity/`, `services/catalog/` y `services/ticketing/` mantendrán respectivamente identidad, ciclo comercial e inventario, reservas y compras con habilitación efectiva de venta en Ticketing.
- `packages/contracts/` alojará contratos compartidos. `infra/` y las bases PostgreSQL de cada propietario soportarán el entorno local. El incremento incorporará contratos HTTP y de eventos, documentación, pruebas y GitHub Actions en el monorepo npm Workspaces, con JavaScript ES6+ y ESM, Node.js 24.22.3, Express y Sequelize.
- El [diseño deberá tratar los controles de I](../../../../docs/architecture/review-controls.md) y precisar su evidencia. OBS-001 cubre concurrencia y bloqueos, OBS-002 el tiempo efectivo y la carrera de vencimiento, OBS-003 la recuperación idempotente, OBS-004 la conservación de precios e historial, OBS-005 la vigencia de privilegios JWT y OBS-006 la cancelación con ventas confirmadas. OBS-007 y OBS-008 corresponden a II. OBS-009 a OBS-012 corresponden a III.
