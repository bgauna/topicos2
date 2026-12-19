# Tareas propuestas — Etapa III

Todas las tareas requieren revisión humana integral previa de [proposal](proposal.md), deltas y [design](design.md). Los seis puntos de revisión se ratifican conjuntamente. Marcar cada tarea solo con evidencia reproducible. Los bloques 1 y 2 son independientes entre sí. El 3 precede al 4. El bloque 5 puede preparar vistas en paralelo, pero su aceptación requiere 1–4. El bloque 6 valida el incremento completo.

## 1. Devoluciones

- [x] 1.1 Definir DTO y ACL Cliente/Admin, coordinar fecha y revisión en la puerta, y migrar estados, historial e índices de solicitudes y reintegros. Verificar preexistentes, titularidad, justo 24 h y 1 ms después. RF-015/016, CA-RF-015-01/02/03, OBS-012.
- [x] 1.2 Incorporar resolución, importe histórico exacto e invalidación y reposición única por modalidad en Ticketing. Verificar repetición, decisiones concurrentes y rollback antes del commit. RF-016/017/026, CA-RF-016-01/02, CA-RF-017-01/02, CA-RF-026-03, OBS-012.
- [x] 1.3 Publicar `RefundConfirmed v1` de forma durable. Probar ACK perdido, reentrega y compatibilidad de filtros, snapshots, ranking y caché de II con devolución parcial y total, sin cambiar sus reglas. RNF-022, CA-RNF-022-01/02, RF-018, CA-RF-018-01/02.
- [x] 1.4 Ejecutar integración del flujo con PostgreSQL real: devolución contra venta y cierre, nueva venta seguida de reintento anterior, cambios de precio y revisión de fecha y commit incierto. CA-RF-017-01/02, CA-RNF-002-01/02, OBS-012.

## 2. Búsqueda avanzada

- [x] 2.1 Verificar y versionar la normalización SQL y los índices propuestos de Catalog, con migración o backfill acotado y `EXPLAIN (ANALYZE, BUFFERS)` representativo. RF-019, RNF-021, CA-RNF-021-01.
- [x] 2.2 Exponer búsqueda de Catalog por Gateway y publicar OpenAPI, DTO de fecha, límites, errores y cursor ligado a filtros. CA-RF-019-01/02, RNF-016.
- [x] 2.3 Probar PostgreSQL y API con intersección, acentos, empates, bordes, fixtures con múltiples participantes, cursor inválido, páginas estables y visibilidad comercial. CA-RF-019-01/02/03, CA-RNF-021-01.

## 3. Admisión y turnos

- [x] 3.1 Aprovisionar Waiting Room, roles, base, red y contratos internos con Identity, Gateway y Ticketing. Probar arranque limpio, aislamiento y actualización independiente. RNF-004/005/008/014, CA-RNF-004-01, CA-RNF-005-01, CA-RNF-008-01.
- [x] 3.2 Coordinar activación, drenaje, desactivación, cierre y reapertura por generación. Probar rol autorizado, cambio concurrente, pausa sin acuse, reapertura y consulta del resultado por operación. RF-020, CA-RF-020-03, RN-011, OBS-010.
- [x] 3.3 Implementar admisión y abandono con unicidad activa y capacidad por evento. Probar 429 de nuevas entradas, dos eventos, repetición al saturar, menor cupo que ocupación e ingresos concurrentes. CA-RF-020-01/02/04, CA-RNF-011-01.
- [x] 3.4 Asignar y recuperar turnos FIFO con acuses, reloj efectivo del propietario y representación durable de posiciones anuladas. Probar N consumidores, pérdida de acuse, expiración y revocación confirmadas. CA-RF-021-01/02, OBS-009/010.
- [x] 3.5 Aplicar la guarda local de Ticketing en API convencional y masiva, vínculo a reserva, consumo, vencimiento y recuperación idempotente tardía. Probar falta de turno, turno ajeno y de generación anterior, permiso revocado y uso concurrente. CA-RF-021-02, RN-013, OBS-010.

## 4. Procesamiento asíncrono y recuperación

- [x] 4.1 Registrar trabajos de reserva y confirmación con identidad, digest, outbox, límites y consulta propia. Verificar `202` durable, `429 WORK_BACKPRESSURE` y repetición compatible. RF-021, CA-RNF-011-01, OBS-009.
- [x] 4.2 Implementar prefijos por evento para reservas y confirmaciones, diario de hitos y fence de workers, reutilizando la unidad transaccional de Ticketing. Demostrar A/B/C con tiempos distintos y progreso simultáneo del evento de control. CA-RF-021-03, RN-008, OBS-009.
- [x] 4.3 Configurar stream de trabajo y ACL separadas, backoff, ACK después del efecto y reparación de pendientes. Verificar mensaje fuera de orden, pérdida de respuesta, lease obsoleto y recuperación ante pérdida de consumidor y broker. CA-RNF-006-04, CA-RNF-022-01/02, OBS-009.
- [x] 4.4 Probar con PostgreSQL y JetStream reales caída antes y después de commit, agotamiento de ambos modos, pausa de cabecera, cierre y expiración concurrentes y ausencia de doble compra o sobreventa. CA-RF-021-01/03, CA-RNF-011-01, RN-001–RN-004.

## 5. SSE y vistas funcionales

- [x] 5.1 Publicar contrato de SSE y snapshot autenticado vía Gateway y Waiting Room. Probar posición inicial, avances y reconexión con revisión más reciente y sin lectura ajena. RF-022, CA-RF-022-01/02, OBS-011.
- [x] 5.2 Aplicar revalidación, cuotas, heartbeat, cierre por lentitud y correlación Pino. Inspeccionar logs y URLs con credenciales sintéticas, tiempos monotónicos y redacción en rechazos y cierres. CA-RNF-009-01/02, CA-RNF-013-01, OBS-011.
- [x] 5.3 Integrar Vue para búsqueda, sala de espera y flujo de venta, distinguiendo caducidad, saturación, inventario y resultado no confirmado. Probar cancelación de stream y descarte tras cambio de sesión. CA-RF-029-01/03, CA-RNF-023-01.
- [x] 5.4 Integrar vistas de devolución por ticket y resolución administrativa con permisos y consulta del resultado durable. CA-RF-026-03, CA-RF-029-01/02/03.
- [x] 5.5 Ejecutar Chromium con APIs reales de los tres roles, incluidas regresiones de expedición, recomendaciones y escenarios negativos de III. CA-RF-027-01/02/03/04, CA-RF-028-01/02, CA-RF-029-01/02/03, CA-RNF-023-01.

## 6. Estrés, regresión y cierre

- [ ] 6.1 Cotejar la revisión local I-040 con D-III-07 histórico, verificar disponibilidad y piloto mínimo, y ratificar infraestructura compartida, datos iniciales, límites, perfiles, umbrales y regla de selección antes de la caracterización. Conservar abierta hasta acreditar condiciones y aprobación humana. CA-RNF-019-01, AMB-010, DEV-008.
- [ ] 6.2 Preparar k6 y observación SSE aislada, fixture reproducible y cotejo propietario de compromisos, orden e integridad. Ejecutar humo y restauraciones reproducibles; calibrar generador, recursos compartidos y reloj, caracterizar escalones separados y congelar el manifiesto definitivo para ratificación previa a 6.3. Preparar la fixture y la captura de coste REV-III-008 detalladas abajo. RNF-012, CA-RNF-012-01.
- [ ] 6.3 Ejecutar los perfiles ratificados fuera de CI, tres repeticiones independientes por perfil y variante, incluir ambas modalidades, fallos, expiración, devolución, coexistencia y SSE progresivo; conservar distribución de 429, tiempos, errores, p95/p99, CPU/RAM/RSS, deuda, recursos compartidos, throughput comercial y conciliación. Clasificar intentos y distinguir la referencia dedicada de los resultados locales. Medir REV-III-008 con los presupuestos vigentes y conservar planes, buffers, tiempos y esperas. CA-RNF-006-04, CA-RNF-012-01, CA-RNF-019-01.
- [ ] 6.4 Ejecutar regresión, contratos, configuración, build, entornos independientes, guardas Core y proyecciones y caché II. Registrar incidencias conocidas y nuevas sin suavizar aserciones. RNF-008/016/017, CA-RNF-008-01, CA-RNF-016-01, CA-RNF-017-01.
- [ ] 6.5 Completar evidencias de OBS y los entregables académicos, verificar OpenSpec y preparar acta y revisión humana de cierre. Cualquier integración o archivado se rige por la autorización de ese momento. EA-001 a EA-006, RM-003.

## Matriz de trazabilidad

El detalle normativo de los criterios mantiene la [fuente consolidada](../../../docs/requirements.md#8-criterios-de-aceptación). Los rangos de criterio abreviados en tareas remiten a la matriz siguiente.

| RF, RNF y CA aplicables | Delta y diseño | Tareas y resultado verificable |
| --- | --- | --- |
| RF-015: CA-RF-015-01/02/03 | [Devoluciones](specs/ticket-refunds/spec.md), D-III-01, OBS-012 | 1.1, 1.4. Borde inclusivo, propiedad y repetición. |
| RF-016/017 y RF-026: CA-RF-016-01/02, CA-RF-017-01/02 y CA-RF-026-03 | [Devoluciones](specs/ticket-refunds/spec.md), D-III-01/05, OBS-012 | 1.2–1.4, 5.4. Decisión persistida, reintegro histórico y reposición única; evidencia transaccional y UI. |
| RF-019 y RNF-021: CA-RF-019-01/02/03 y CA-RNF-021-01 | [Catálogo](specs/event-catalog/spec.md), D-III-02 | 2.1–2.3, 5.3. SQL, orden determinista, cursor y resultados reales. |
| RF-020: CA-RF-020-01/02/03/04 | [Admisión](specs/mass-sale-admission/spec.md), D-III-03, OBS-010 | 3.2–3.4. Capacidad independiente, 429 verificable, modo autorizado y entrada única. |
| RF-021 y RNF-011: CA-RF-021-01/02/03 y CA-RNF-011-01 | [Admisión](specs/mass-sale-admission/spec.md), [procesamiento](specs/mass-sale-processing/spec.md), D-III-03/04/05, OBS-009/010 | 3.4–3.5, 4.1–4.4, 6.3. Turnos FIFO, guardas y diario de fases con varios consumidores. |
| RF-022, RNF-009 y RNF-013: CA-RF-022-01/02, CA-RNF-009-01/02 y CA-RNF-013-01 | [SSE](specs/queue-position-stream/spec.md), [registro HTTP](specs/http-request-logging/spec.md), D-III-06, OBS-011 | 5.1–5.3. Posición actual, vigencia, límites, correlación y redacción. |
| RF-029 y RNF-023: CA-RF-029-01/02/03 y CA-RNF-023-01 | [Vistas](specs/core-web-journeys/spec.md), D-III-06 | 5.3–5.5. Chromium contra APIs reales, recorridos y errores por rol. |
| RNF-012 y RNF-019: CA-RNF-012-01 y CA-RNF-019-01 | [Verificación](specs/scalable-sales-verification/spec.md), D-III-07 | 6.1–6.3. Infraestructura y umbrales previos, estrés separado y datos repetibles. |
| RNF-006/022 y regresión I–II: CA-RNF-006-04 y CA-RNF-022-01/02 | D-III-01/04/05 | 1.3–1.4, 4.3–4.4, 6.4–6.5. Corte, resultado desconocido, reentrega, historial, proyección y garantías del Core. |

## Revisión I-030

| Observación | Tareas existentes y verificación prevista |
| --- | --- |
| REV-III-001 · OBS-009 | 3.4, 4.1–4.4, 6.3. Entregar B y C antes de A, vencer y reconciliar la cabecera, repetir con varios consumidores e interrupción a ambos lados del commit. Comprobar cotas, ausencia de adelantamiento y avance simultáneo de otro evento. |
| REV-III-002 · OBS-010 | 3.2–3.5, 4.3–4.4. Perder cada respuesta de coordinación, reiniciar ambos propietarios, invertir concesión y revocación y repetir tras retiro de generación. Cotejar recibos, fences, marcadores y liberación única bajo el reloj del propietario. |
| REV-III-003 · OBS-012 | 1.1–1.4, 3.2, 4.3–4.4, 6.4. Conciliar ordinales históricos y anomalías antes de devolver. Probar carreras con la matriz de guardas, migración solapada de fecha y pérdida de respuesta. Publicar y repetir el hecho en el stream aislado y usar un control negativo en el stream del Core para comprobar la regresión de II. |
| REV-III-004 · OBS-011 | 5.1–5.3, 6.2–6.3. Observar posición en oferta, alta concurrente a un cambio, pérdida de aviso y reconexión con terminal. Medir cuotas y consultas en dos réplicas, recuperación de leases, memoria y cierre por sesión revocada o cliente lento. |
| REV-III-005 | 3.3–3.4, 4.4, 6.1–6.3. Cotejar ocupación y throughput con el modelo por evento. Separar la meseta estable de expiración, reportar saturación y comparar selección, pago y tiempos de guardas. |
| REV-III-006 | 6.1–6.5. Acreditar infraestructura, fixture y calibración antes de medir. Ejecutar perfiles y variantes, conservar tres repeticiones, censura y deuda, y cotejar cero violaciones con los registros propietarios. |

## Seguimiento de devoluciones I-032

- **REV-III-007 · OBS-012.** La admisión y la aprobación requieren un resultado persistido para un ticket heredado. La falta de resultado bloquea temporalmente y una inconsistencia impide devolver. Se conservan las guardas y las comprobaciones de inventario al admitir y aprobar. Ver [evidencia y límites](../../../docs/bitacora/I-032.md).
- **REV-III-008 · 6.2–6.3.** Preparar una zona GENERAL con 3.000 tickets activos vendidos, capacidad remanente documentada y reservas elegibles. Restaurar la misma fixture para cada muestra. Separar dos perfiles: sin competencia y con devoluciones y reservas concurrentes en la misma zona. Conservar una zona de control sin competencia.
- Capturar `EXPLAIN (ANALYZE, BUFFERS)` de las sentencias reales de guarda de zona y conteo de tickets activos e inconsistentes con los parámetros de la fixture. Ejecutar los planes bajo la guarda y en una transacción descartable. Conservar versión PostgreSQL, cardinalidad, filtros, escaneos, tiempos de planificación y ejecución, buffers leídos y encontrados y bloques temporales.
- Medir por separado espera de adquisición de la guarda, ejecución del conteo y tiempo de tenencia de la guarda hasta confirmar o revertir. Correlacionar tiempos monotónicos con `wait_event_type`, `wait_event` y `pg_blocking_pids`. Informar muestras, p50/p95/p99, tiempos agotados y resultados por perfil. Verificar sold_count, tickets activos y efectos únicos al cierre de cada muestra. Mantener comprobación de consistencia y presupuestos vigentes.

## Seguimiento de coordinación I-035

- **REV-III-009 · 3.4, OBS-009.** Despacho acotado de posiciones listas y FIFO con una sola oferta pendiente. Medir 5,5 asignaciones/s con dos eventos y cupos disponibles, distinguir la tasa de despacho del rendimiento de trabajos comerciales de 4.4 y 6.3.
- **REV-III-010 · 3.4–3.5, OBS-009/010.** Priorización durable de revocaciones e inspecciones, comprobación de vigencia propietaria en lote, deuda y suspensión de admisiones. Verificar reintentos, reinicio, fences, cuotas compartidas y avance independiente. Conservar las cotas condicionadas y comprobar el cursor comercial en 4.4 y 6.3. Evidencia en [I-035](../../../docs/bitacora/I-035.md).

## Seguimiento del procesamiento I-036

- **4.1–4.4 · OBS-009/010, REV-III-001/002/009/010.** [I-036](../../../docs/bitacora/I-036.md) registra recepción durable y presión, diario de reservas por turno y confirmaciones por recepción, recuperación paginada, aislamiento de eventos, leases, JetStream, cortes de COMMIT y garantías de inventario. Las mediciones dirigidas distinguen coordinación, admisión, resolución y compra. Preservar la comprobación bajo carga de 6.3, REV-III-008 en 6.2–6.3 y la ratificación de infraestructura de 6.1.

## Seguimiento metodológico I-040

- [I-039](../../../docs/preparation/scalable-sales-local-revision-proposal.md) e [I-040](../../../docs/bitacora/I-040.md) documentan la revisión condicionada de D-III-07, los objetivos históricos, el piloto y el entorno compartido. Las 26 tareas se conservan. El piloto reducido no acredita 6.1 ni sustituye caracterización, tres repeticiones definitivas o investigación REV-III-008. Las modificaciones de parámetros requieren ratificación correspondiente; main y etiquetas estables quedan preservados y todo PR de III se dirige a stage/scalable-sales.
