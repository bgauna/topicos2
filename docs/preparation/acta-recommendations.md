# Acta de cierre académico de la Etapa II — Recomendaciones y caché

- **Responsables** Briant + Fernando.
- **Fecha de preparación** 17 de diciembre de 2026 (ART).
- **Change** `recommendations-cache`.
- **Estado** Incremento funcional integrado. Archivado y evidencia preparados para revisión humana del PR documental.

## Alcance y conformidad

La consigna exige recomendaciones personalizadas según historial y preferencias, y una estrategia de caché que justifique ubicación, vigencia e invalidación. La Etapa II incorpora proyecciones recuperables, ranking determinista, Redis Cache-Aside y vistas integradas con Gateway. Catalog y Ticketing conservan sus fuentes propietarias, e Identity conserva la autorización. La reserva y la compra consultan PostgreSQL. [Consigna, páginas 2 y 3](../sources/trabajo-final-topicos-ii-2026.pdf) · [Guía y once criterios](recommendations-closure.md#evidencia-de-aceptación).

Briant + Fernando aprobaron el HEAD `08fa979d768d115551ad4ab5cdaa400c7c378f11`. La autorización de I-027 quedó asentada el 16 de diciembre de 2026 a las 23:08:40 ART (`2026-12-17T02:08:40Z`). El [PR #23](https://github.com/bgauna/topicos2/pull/23) se integró en `eda9b6f8764c06986f691e037ccf15b46e55f95e`. Sus padres son `b0b20954254a56fad58061234450de2b6984aca0` y el HEAD aprobado. El árbol `ab8bc58b8ebef2332475d520965dd3e1bc04bd55` es idéntico al del HEAD. [Constancia en GitHub](https://github.com/bgauna/topicos2/pull/23#issuecomment-7792476540) · [CI del HEAD](https://github.com/bgauna/topicos2/actions/runs/49951696371) · [CI posterior a la integración](https://github.com/bgauna/topicos2/actions/runs/49956760781).

## Entregables

| Criterio | Cotejo académico |
| --- | --- |
| EA-001 — contribución | [Flujo, ramas y verificación](../../CONTRIBUTE.md). |
| EA-002 — OpenSpec | [Proposal, diseño, tres deltas y 16/16 tareas](../../openspec/changes/archive/2026-12-17-recommendations-cache/). Los tres deltas agregan 8 requisitos y 26 escenarios. La colección queda en 11 especificaciones, 52 requisitos y 137 escenarios. |
| EA-003 — evidencia visual | [Mockups del Core](../evidence/core/README.md#mockups-académicos) como antecedente de Etapa I y [cinco capturas funcionales de Etapa II](../evidence/recommendations/README.md). |
| EA-004 — APIs | [Gateway](../../packages/contracts/openapi/gateway.json), [Recommendations](../../packages/contracts/openapi/recommendations.json) y contratos propietarios vigentes. Se validaron seis OpenAPI. |
| EA-005 — pruebas | 129 generales, 140 de integración y 3 del Core en la CI aprobada y en la posterior al merge. Son 272 casos distintos. Se cotejaron 68 casos de contratos incluidos en las generales. [Reportes y comandos reproducibles](../evidence/recommendations/README.md#reportes-y-reproducción). |
| EA-006 — bitácora | [Índice](../bitacora/indice.md), [cierre funcional I-026](../bitacora/I-026.md) y [asiento de integración y archivo I-027](../bitacora/I-027.md). |

El [guion de demostración](recommendations-closure.md#instalación-verificación-y-demostración) cubre selección inicial, perfiles distintos, persistencia, detalle del evento y degradación. [OBS-007](../architecture/review-controls.md#obs-007) tiene evidencia de instantáneas, corte, replay y recuperación. [OBS-008](../architecture/review-controls.md#obs-008) tiene evidencia de guardas, invalidación, reconexión, bypass y autoridad del inventario. Los resultados de capacidad y Redis se conservan con hashes en el repositorio.

## Límites de la conformidad

Los 503/504 observados localmente se conservan como incidencias de causa indeterminada. Las verificaciones remotas correspondientes aprobaron. Antes de producción quedan pendientes la política de retención de backups y la prueba de conmutación real entre réplicas PostgreSQL con aislamiento del primario anterior. La conformidad final del archivado y la publicación de la referencia académica quedan sujetas a revisión humana separada.
