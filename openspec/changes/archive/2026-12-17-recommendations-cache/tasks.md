# Tasks

El orden de bloques expresa dependencias de implementación. El PR #18 entrega la planificación de I-018 y los ajustes de I-019. Los checkboxes se completarán después de autorizar, implementar y verificar cada tarea. La aprobación de un bloque requiere evidencia de todas sus tareas.

## 1. Fronteras y datos propietarios

- [x] 1.1 Provisionar `recommendations_db`, roles y migraciones propias. Verificar aislamiento, persistencia y privilegios mínimos en PostgreSQL real. ADR-004, RNF-014.
- [x] 1.2 Definir DTO, OpenAPI, schemas Zod y permisos para preferencias, ranking y fronteras internas. Probar el acceso directo, datos inválidos, rol revocado y dos Clientes. RF-028, RNF-013, RNF-016.
- [x] 1.3 Implementar preferencias propias, reemplazo y limpieza de selección. Probar revisión, idempotencia y lectura inmediata tras guardar. CA-RF-028-01, CA-RNF-020-01.

## 2. Proyecciones de catálogo y compras

Depende del bloque 1.

- [x] 2.1 Agregar exportaciones paginadas de propietarios y salud de integración con permiso por destino, minimización, presupuesto y snapshots verificables. Probar acceso rechazado, repetición de página, cursor ajeno, expiración y sus límites de filas, bytes, tiempo, ritmo, concurrencia y recursos con carga normal simultánea del propietario. Verificar rollback y limpieza de staging. RNF-020, OBS-007, REV-II-004, REV-II-006.
- [x] 2.2 Implementar consumidor JetStream con validación de hechos, deduplicación, revisión monotónica, cuarentena y ACK después de commit. Probar pérdida de ACK, reordenamiento, caída, reentrega fuera de la ventana del broker y replay posterior a la limpieza de inbox y del historial. CA-RNF-007-01, CA-RNF-022-02, REV-II-005, REV-II-006.
- [x] 2.3 Implementar corte, exportación histórica, recuperación de interrupciones, reconstrucción y reconciliación. Probar desde vacío con compras previas fuera de retención, escrituras concurrentes a ambos lados del traspaso, rollback, respuesta de commit perdida, reinicio, manifiesto inconsistente y eliminación de generaciones con lectores concurrentes. CA-RNF-007-02, CA-RNF-020-01, OBS-007, REV-II-005, REV-II-006.
- [x] 2.4 Verificar que compra, outbox y eventos del Core conserven su contrato durante caída y recuperación de Recommendations. CA-RNF-007-01, CA-RNF-022-02.

## 3. Ranking y consulta

Depende de los bloques 1 y 2.

- [x] 3.1 Implementar ranking versionado y elegibilidad desde datos propios. Probar las cinco filas calculadas, solo historial, filtros, cambios de categoría, valores cero, desempates y los bordes exactos de 30 y 365 días, cambio de minuto e inicio de evento. CA-RF-018-01/02, CA-RNF-020-01, REV-II-001.
- [x] 3.2 Integrar lectura HTTP y Gateway, con aislamiento de explicaciones, perfil frío, lista vacía y falla de proyección. Probar con Supertest la sesión, el contrato, los estados y el cambio de señales persistidas. CA-RF-018-01/02, CA-RNF-020-01, RNF-016.

## 4. Caché y degradación

Depende de los bloques 2 y 3.

- [x] 4.1 Incorporar Redis Cache-Aside, expiraciones por tipo, claves privadas y cabeceras de caché. Cotejar la matriz de ubicaciones y verificar el cambio de minuto con datos base reutilizables, el mínimo de vencimientos, la cobertura del histograma y el inicio de un evento antes del fin de minuto. CA-RNF-010-01/02/04, REV-II-001.
- [x] 4.2 Implementar invalidación durable y barrera de época. Probar TTL, hechos NATS, repoblación concurrente, eventos reordenados, reinicio, dos identidades y cambio atómico de generación con Redis real. CA-RNF-010-01/02, OBS-008, REV-II-005.
- [x] 4.3 Implementar bypass, registro durable de admisión y permisos vinculados a sesión. Probar cuotas móviles con varias instancias, admisión perdida, sesión bloqueada, reinicios, sustitución solapada y Redis fuera de servicio. Conciliar los contadores de Redis, recomposición, guarda, admisión y sentencias por clase con el servidor. CA-RNF-010-03, OBS-008, REV-II-002, REV-II-003.
- [x] 4.4 Sembrar vistas obsoletas en Redis y probar con PostgreSQL real tanto el asiento ya vendido como la confirmación de reserva vencida. CA-RNF-018-01/02, OBS-008.

## 5. Web y regresión del incremento

Depende de los bloques 3 y 4.

- [x] 5.1 Integrar las vistas de preferencias y recomendaciones con Gateway. Probar en Chromium y APIs reales guardado, ranking, arranque en frío, lista vacía, rechazo, caída y cambio de sesión. CA-RF-028-01/02, CA-RNF-023-01.
- [x] 5.2 Ejecutar regresión Core y verificación de Etapa II con PostgreSQL, JetStream y Redis reales. Conservar trazabilidad de las 248 pruebas históricas, revisar invariantes y clasificar fallos reproducibles e intermitentes. RNF-017, CA-RNF-018-01/02, EA-005. Para REV-II-008, ensayar exportaciones de cada propietario en PostgreSQL real con conjuntos próximos a 50.000 filas y 32 MiB bajo carga concurrente. Comparar latencia p50/p95 y errores de operaciones representativas con y sin exportación. Registrar tiempos de creación y paginación, filas, bytes y uso de buffers, espaciado de páginas y rechazo al exceder el presupuesto. Conservar los límites y detallar cualquier degradación o incumplimiento.
- [x] 5.3 Publicar evidencia por requisito, revisar OBS-007/008, comandos de verificación, recuperación y límites de operación. EA-006, RNF-017.

## Matriz de aceptación

| Requisito y criterios | Tareas | Evidencia prevista |
| --- | --- | --- |
| RF-018, CA-RF-018-01 y CA-RF-018-02 | 3.1, 3.2 | [I-023](../../../../docs/bitacora/I-023.md#ranking-v1-y-frontera-http). Casos calculados, arranque en frío, tiempos y perfiles. |
| RF-028, CA-RF-028-01 y CA-RF-028-02 | 1.3, 3.2, 5.1 | [Chromium y API real](../../../../docs/bitacora/I-026.md#experiencia-web). |
| RNF-010, CA-RNF-010-01, CA-RNF-010-02, CA-RNF-010-03 y CA-RNF-010-04 | 4.1–4.3, 5.2 | [Redis real y comparación](../../../../docs/bitacora/I-026.md#capacidad-y-regresión). |
| RNF-018, CA-RNF-018-01 y CA-RNF-018-02 | 4.4, 5.2 | [Reservas y confirmaciones contra PostgreSQL](../../../../docs/preparation/recommendations-closure.md#evidencia-de-aceptación). |
| RNF-020, CA-RNF-020-01 | 1.3, 2.1–2.3, 3.1–3.2 | [I-023](../../../../docs/bitacora/I-023.md#ranking-v1-y-frontera-http). Preferencias y compras proyectadas, reconstrucción y respuesta acorde a la política. |
| OBS-007 y OBS-008 | 2.1–2.4, 4.1–4.4, 5.3 | [Cierre técnico](../../../../docs/preparation/recommendations-closure.md) con recuperación, fallos e invalidaciones concurrentes. |

## Matriz de revisión I-019

| Observación | Contrato y diseño | Evidencia de implementación prevista |
| --- | --- | --- |
| REV-II-001 | [Reloj y vencimientos](design.md#rev-ii-001--reloj-ventanas-y-vencimientos) y deltas de ranking y caché. | 3.1, 4.1. Reloj controlado, bordes exactos, reutilización por minuto y vencimiento más temprano. |
| REV-II-002 | [Métricas y SQL](design.md#rev-ii-002--métricas-de-caché-y-sql) y delta de caché. | 4.3. Conteos separados y reconciliados con el servidor. |
| REV-II-003 | [Admisión y exclusión](design.md#rev-ii-003--admisión-y-exclusión-de-cuota-entre-instancias) y delta de caché. | 4.3. Sobrecarga y reemplazo simultáneo con permisos ocupados y recibos durables. |
| REV-II-004 | [Presupuestos de snapshot](design.md#rev-ii-004--presupuesto-de-snapshots-por-propietario) y delta de integración. | 2.1. Denegación por cada límite, rollback y carga de propietario. |
| REV-II-005 | [Activación atómica](design.md#rev-ii-005--activación-atómica-y-hechos-concurrentes) y delta de integración. | 2.2, 2.3, 4.2. Hechos alrededor del corte, rollback y claves por generación. |
| REV-II-006 | [Retención y replay](design.md#rev-ii-006--retención-eliminación-y-replay) y delta de integración. | 2.1–2.3. Limpieza, expiración y replay tras purgar. |

Se conservan las 16 tareas agrupadas en cinco bloques porque todas las verificaciones se incorporan a entregables existentes.
