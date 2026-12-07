# Acta de conformidad técnica de la Etapa I — Core

- **Responsables** Briant + Fernando.
- **Fecha de preparación** 7 de diciembre de 2026 (ART).
- **Change** `core-ticketing`.
- **Alcance** Etapa I. Conformidad de Briant + Fernando registrada para el HEAD técnico del Bloque C.

## Alcance del cotejo

La [consigna académica](../sources/trabajo-final-topicos-ii-2026.pdf), páginas 2 y 3, exige un Core incremental con backend, APIs, autenticación, compra y mockups, además de los entregables indicados en la tabla. Los [requisitos consolidados](../requirements.md) y las [tareas OpenSpec](../../openspec/changes/archive/2026-12-07-core-ticketing/tasks.md) delimitan las garantías de esta etapa. Recomendaciones, caché, colas, devoluciones, búsqueda avanzada y estrés corresponden a etapas posteriores.

| Entregable                    | Evidencia y condición de aceptación                                                                                                                                                                       |
| ----------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| EA-001 — guía de contribución | [CONTRIBUTE.md](../../CONTRIBUTE.md). Flujo, ramas, verificaciones y CI.                                                                                                                                  |
| EA-002 — change archivado     | [Proposal, deltas, diseño y 56/56 tareas](../../openspec/changes/archive/2026-12-07-core-ticketing/) y [nueve especificaciones principales](../../openspec/specs/). Cotejo de 44 requisitos y 111 escenarios completos. |
| EA-003 — mockups              | [Fuentes Vue](../../apps/web/mockups/) y [evidencia visual de los tres actores](../evidence/core/README.md). Dos capturas por actor.                                                                      |
| EA-004 — APIs funcionales     | [OpenAPI público](../../packages/contracts/openapi/gateway.json), APIs propietarias y [procedimiento del Core](../../README.md). Se verificaron los recorridos de los tres actores. |
| EA-005 — tests                | `npm test`, `npm run contracts:check`, `npm run test:integration` y `npm run test:core`. Los reportes de CI identifican las ejecuciones y las fallas.                                                     |
| EA-006 — bitácora             | [Índice](../bitacora/indice.md) e [I-016](../bitacora/I-016.md). Se mantienen las limitaciones de evidencia histórica.                                                                                    |

## Evidencia técnica

| Control                    | Referencia                                                                                                                                  |
| -------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------- |
| RF-027 y RNF-023           | Vue, Gateway y recorridos de registro, acceso, venta, gestión y administración. Capturas funcionales separadas de los mockups.              |
| OBS-001 a OBS-004          | Inventario, expiración, idempotencia, precio exacto, compra y reconciliación en PostgreSQL.                                                 |
| OBS-005 y OBS-006          | Identidad, privilegios, titularidad, cierre, reapertura y cancelación con compromisos preservados.                                          |
| RNF-005, RNF-006 y RNF-022 | PostgreSQL, outbox y JetStream reales, con recuperación y límites de deduplicación.                                                         |
| RNF-008, RNF-014, RNF-015  | Entorno limpio, bases propietarias y [reemplazo independiente de Catalog](../evidence/core/README.md#recorridos-funcionales-y-actualización-independiente) con Identity disponible. |
| RNF-009, RNF-016 y RNF-017 | Logs HTTP, contratos OpenAPI y suites reproducibles con Node fijado.                                                                        |

Cada verificación se declara satisfecha solo con sus resultados efectivos. La conformidad de los responsables y la autorización se registraron en el PR antes de solicitar el archivado.

La [CI definitiva 47847555019](https://github.com/bgauna/topicos2/actions/runs/47847555019) verificó `d3ce56fbb47d4a388fb66e30df3827db56d8ca76`. Aprobaron Calidad del monorepo `146727280187` e Infraestructura del Core `146727279637`. Los resultados incluyen 248 pruebas distintas, cinco OpenAPI, build Vue y OpenSpec estricto. Los cortes TCP controlados a ambos lados de COMMIT comprobaron incertidumbre y reconciliación con una sola compra y el inventario conservado. El [artefacto de CI](https://github.com/bgauna/topicos2/actions/runs/47847555019/artifacts/16069934887) contiene reportes y capturas funcionales. El 504 histórico de compra concurrente GENERAL no reapareció y su causa quedó indeterminada.

El [comentario de conformidad y autorización](https://github.com/bgauna/topicos2/pull/16#issuecomment-7488401582) se publicó el 7 de diciembre de 2026 a las 13:18:09 ART (`16:18:09Z`). Es la constancia de Briant + Fernando para `d3ce56f`, publicada por instrucción expresa y ratificada en I-017. GitHub no registra una aprobación formal de revisión. La evidencia y la conformidad registrada completan 23.3 y dejan OpenSpec en 56/56.

La [CI del cierre documental](https://github.com/bgauna/topicos2/actions/runs/47865138473) aprobó el commit `64d558774ec384b326a872f597f23c42efb8847c`, con cambios limitados a documentación y 23.3. El [PR #16](https://github.com/bgauna/topicos2/pull/16) se integró en `7c1bf7d0e4d6b1c358b2a2ced751a753da6d6366` con el mismo árbol que el cierre probado. La [CI posterior](https://github.com/bgauna/topicos2/actions/runs/47866094811/attempts/2) aprobó ambos jobs en el segundo intento. En el primero Chromium falló al seleccionar el cierre temporal tras publicar. El reintento aprobó sobre el mismo commit.

El [PR #17 de archivado](https://github.com/bgauna/topicos2/pull/17) se integró en `10e98545aa863c5095ecaf06372f9f67e83f488e`. La [CI posterior al archivado](https://github.com/bgauna/topicos2/actions/runs/47869100591) pasó los dos jobs, confirmó las 248 pruebas distintas y validó las nueve especificaciones y el archivo de Core. El archivo completa EA-002 para la Etapa I.

Briant + Fernando ratificaron directamente la conformidad en la conversación del 7 de diciembre de 2026, después del informe de cierre. El [asiento de I-017](../bitacora/I-017.md#ratificación-directa-posterior-al-cierre) conserva el texto original y la cronología de ambas constancias.

## Trazabilidad del Bloque C

| Tareas    | Especificación o decisión y evidencia                                                                                                                                                                                                                               |
| --------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 17.1      | EA-003 y RF-027. [Guion, capturas y estados de mockups](../evidence/core/README.md#mockups-académicos).                                                                                                                                                             |
| 18.1–18.2 | ADR-012 y RNF-023. [Sesión en memoria, navegación y cliente HTTP](../../apps/web/src/) y [pruebas de sesión, red y permisos](../../apps/web/test/web.test.js). Identity conserva la autorización efectiva.                                                          |
| 19.1–19.2 | RN-001 a RN-004 y RN-009. [Recorrido real de reserva, compra e historial](../../apps/web/test/core.integration.js). [Pruebas del almacenamiento de recuperación](../../apps/web/test/web.test.js) para cambio de usuario, caducidad y almacenamiento deshabilitado. |
| 20.1–20.2 | RN-006, RN-007, RN-011, DT-I-008 y DT-I-009. [Recorridos de inventario, publicación, cierre, cambio crítico y reapertura](../../apps/web/test/core.integration.js). Las intenciones conservan su identidad al recuperar.                                            |
| 21.1      | RF-023, RF-024, RNF-013 y OBS-005. [Gestión de usuarios, eventos, ventas y diagnóstico](../../apps/web/src/Admin.vue) con autoridad de Gateway y servicios propietarios.                                                                                            |
| 22.1–22.2 | EA-005, RNF-016, RNF-017 y DT-I-013. [Workflow](../../.github/workflows/ci.yml), [guía de ejecución](../../CONTRIBUTE.md) y [evidencia del Core](../evidence/core/README.md).                                                                                       |
| 23.1–23.2 | DT-I-003, DT-I-009 y OBS-001 a OBS-006. [Entorno Compose](../../infra/core.compose.yaml), [recorridos reales](../../apps/web/test/core.integration.js) y [prueba de reconciliación en PostgreSQL](../../services/ticketing/test/inventory.integration.js).          |
| 23.3      | EA-001 a EA-006 y RM-003. Acta, [bitácora de I-016](../bitacora/I-016.md) y [PR Draft para revisión del equipo](https://github.com/bgauna/topicos2/pull/16).                                                                                                        |
