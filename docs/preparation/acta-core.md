# Acta de conformidad técnica de la Etapa I — Core

- **Responsables** Briant + Fernando.
- **Fecha de preparación** 7 de diciembre de 2026 (ART).
- **Change** `core-ticketing`.
- **Alcance** Etapa I. Revisión humana del Bloque C pendiente.

## Alcance del cotejo

La [consigna académica](../sources/trabajo-final-topicos-ii-2026.pdf), páginas 2 y 3, exige un Core incremental con backend, APIs, autenticación, compra y mockups, además de los entregables indicados en la tabla. Los [requisitos consolidados](../requirements.md) y las [tareas OpenSpec](../../openspec/changes/core-ticketing/tasks.md) delimitan las garantías de esta etapa. Recomendaciones, caché, colas, devoluciones, búsqueda avanzada y estrés corresponden a etapas posteriores.

| Entregable | Evidencia y condición de aceptación |
| --- | --- |
| EA-001 — guía de contribución | [CONTRIBUTE.md](../../CONTRIBUTE.md). Flujo, ramas, verificaciones y CI. |
| EA-002 — change archivado | Proposal, specs, diseño y tareas disponibles en el change activo. Archivado pendiente de revisión y autorización expresa. |
| EA-003 — mockups | [Fuentes Vue](../../apps/web/mockups/) y [evidencia visual de los tres actores](../evidence/core/README.md). Dos capturas por actor. |
| EA-004 — APIs funcionales | [OpenAPI público](../../packages/contracts/openapi/gateway.json), APIs propietarias y [procedimiento del Core](../../README.md). El cotejo integrado requiere corroborar la corrida con los tres actores. |
| EA-005 — tests | `npm test`, `npm run contracts:check`, `npm run test:integration` y `npm run test:core`. Los reportes de CI identifican las ejecuciones y las fallas. |
| EA-006 — bitácora | [Índice](../bitacora/indice.md) e [I-016](../bitacora/I-016.md). Se mantienen las limitaciones de evidencia histórica. |

## Evidencia técnica

| Control | Referencia |
| --- | --- |
| RF-027 y RNF-023 | Vue, Gateway y recorridos de registro, acceso, venta, gestión y administración. Capturas funcionales separadas de los mockups. |
| OBS-001 a OBS-004 | Inventario, expiración, idempotencia, precio exacto, compra y reconciliación en PostgreSQL. |
| OBS-005 y OBS-006 | Identidad, privilegios, titularidad, cierre, reapertura y cancelación con compromisos preservados. |
| RNF-005, RNF-006 y RNF-022 | PostgreSQL, outbox y JetStream reales, con recuperación y límites de deduplicación. |
| RNF-008, RNF-014, RNF-015 | Entorno limpio y bases propietarias. La actualización independiente debe registrar imágenes, Identity disponible y recuperación de Catalog. |
| RNF-009, RNF-016 y RNF-017 | Logs HTTP, contratos OpenAPI y suites reproducibles con Node fijado. |

Cada verificación se declara satisfecha solo con sus resultados efectivos. La revisión humana definitiva y cualquier solicitud de archivado quedan sujetas al flujo aprobado.
