# Tasks

El orden de bloques expresa dependencias de implementación. El PR de I-018 entrega la planificación. Los checkboxes se completarán después de autorizar, implementar y verificar cada tarea. La aprobación de un bloque requiere evidencia de todas sus tareas.

## 1. Fronteras y datos propietarios

- [ ] 1.1 Provisionar `recommendations_db`, roles y migraciones propias. Verificar aislamiento, persistencia y privilegios mínimos en PostgreSQL real. ADR-004, RNF-014.
- [ ] 1.2 Definir DTO, OpenAPI, schemas Zod y permisos para preferencias, ranking y fronteras internas. Probar el acceso directo, datos inválidos, rol revocado y dos Clientes. RF-028, RNF-013, RNF-016.
- [ ] 1.3 Implementar preferencias propias, reemplazo y limpieza de selección. Probar revisión, idempotencia y lectura inmediata tras guardar. CA-RF-028-01, CA-RNF-020-01.

## 2. Proyecciones de catálogo y compras

Depende del bloque 1.

- [ ] 2.1 Agregar exportaciones paginadas de propietarios y salud de integración con permiso por destino, minimización, presupuesto y snapshots verificables. Probar acceso rechazado, repetición de página, cursor ajeno y expiración. RNF-020, OBS-007.
- [ ] 2.2 Implementar consumidor JetStream con validación de hechos, deduplicación, revisión monotónica, cuarentena y ACK después de commit. Probar pérdida de ACK, reordenamiento, caída y reentrega fuera de la ventana del broker. CA-RNF-007-01, CA-RNF-022-02.
- [ ] 2.3 Implementar corte, exportación histórica, recuperación de interrupciones, reconstrucción y reconciliación. Probar desde vacío con compras previas fuera de retención, escrituras concurrentes, reinicio y manifiesto inconsistente. CA-RNF-007-02, CA-RNF-020-01, OBS-007.
- [ ] 2.4 Verificar que compra, outbox y eventos del Core conserven su contrato durante caída y recuperación de Recommendations. CA-RNF-007-01, CA-RNF-022-02.

## 3. Ranking y consulta

Depende de los bloques 1 y 2.

- [ ] 3.1 Implementar ranking versionado y elegibilidad desde datos propios. Probar las cinco filas calculadas, solo historial, filtros, cambios de categoría, ventanas, valores cero y desempates deterministas. CA-RF-018-01/02, CA-RNF-020-01.
- [ ] 3.2 Integrar lectura HTTP y Gateway, con aislamiento de explicaciones, perfil frío, lista vacía y falla de proyección. Probar con Supertest la sesión, el contrato, los estados y el cambio de señales persistidas. CA-RF-018-01/02, CA-RNF-020-01, RNF-016.

## 4. Caché y degradación

Depende de los bloques 2 y 3.

- [ ] 4.1 Incorporar Redis Cache-Aside, expiraciones por tipo, claves privadas y cabeceras de caché. Cotejar la configuración contra la matriz cliente, CDN, proceso y distribución. CA-RNF-010-01/02/04.
- [ ] 4.2 Implementar invalidación durable y barrera de época. Probar TTL, hechos NATS, repoblación concurrente, eventos reordenados, reinicio y dos identidades con Redis real. CA-RNF-010-01/02, OBS-008.
- [ ] 4.3 Implementar bypass, cotas por despliegue y telemetría de fallback. Medir la carga real bajo y sobre el límite durante indisponibilidad de Redis y verificar rutas y fuentes consultadas. CA-RNF-010-03, OBS-008.
- [ ] 4.4 Sembrar vistas obsoletas en Redis y probar con PostgreSQL real tanto el asiento ya vendido como la confirmación de reserva vencida. CA-RNF-018-01/02, OBS-008.

## 5. Web y regresión del incremento

Depende de los bloques 3 y 4.

- [ ] 5.1 Integrar las vistas de preferencias y recomendaciones con Gateway. Probar en Chromium y APIs reales guardado, ranking, arranque en frío, lista vacía, rechazo, caída y cambio de sesión. CA-RF-028-01/02, CA-RNF-023-01.
- [ ] 5.2 Ejecutar regresión Core y verificación de Etapa II con PostgreSQL, JetStream y Redis reales. Conservar trazabilidad de las 248 pruebas históricas, revisar invariantes y clasificar fallos reproducibles e intermitentes. RNF-017, CA-RNF-018-01/02, EA-005.
- [ ] 5.3 Publicar evidencia por requisito, revisar OBS-007/008, comandos de verificación, recuperación y límites de operación. EA-006, RNF-017.

## Matriz de aceptación

| Requisito y criterios | Tareas | Evidencia prevista |
| --- | --- | --- |
| RF-018, CA-RF-018-01 y CA-RF-018-02 | 3.1, 3.2 | Casos de ranking calculados, arranque en frío, tiempos y perfiles. |
| RF-028, CA-RF-028-01 y CA-RF-028-02 | 1.3, 3.2, 5.1 | Flujos Web con API real y estados. |
| RNF-010, CA-RNF-010-01, CA-RNF-010-02, CA-RNF-010-03 y CA-RNF-010-04 | 4.1–4.3 | Redis real, matriz, concurrencia, aislamiento y presupuestos medidos. |
| RNF-018, CA-RNF-018-01 y CA-RNF-018-02 | 4.4, 5.2 | Reservas y confirmaciones verificadas contra PostgreSQL. |
| RNF-020, CA-RNF-020-01 | 1.3, 2.1–2.3, 3.1–3.2 | Señales persistidas, reconstrucción y respuesta acorde a la política. |
| OBS-007 y OBS-008 | 2.1–2.4, 4.1–4.4, 5.3 | Recuperación con brechas, fallos inyectados e invalidaciones concurrentes. |
