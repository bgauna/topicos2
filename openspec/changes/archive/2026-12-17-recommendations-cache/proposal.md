# Propuesta — Etapa II: Recomendaciones y caché

**Base estable de Etapa I** `v1.0.0` en `79b4510bb9a067f940ddaf78451b2dea03515ff4`. [Archivo y 56 tareas completadas](../2026-12-07-core-ticketing/).

## Why

La consigna de Tópicos II exige que el siguiente incremento use historial de compras y preferencias para recomendar eventos y justifique qué información se cachea, dónde, con qué vigencia y cómo se invalida. El Core ya ofrece catálogo, identidad, compras y hechos durables que permiten incorporar estas lecturas sin agregar una dependencia transaccional a la venta. [Consigna](../../../../docs/sources/trabajo-final-topicos-ii-2026.pdf) y [requisitos consolidados](../../../../docs/requirements.md).

## What Changes

- Agregar a Recommendations la edición y consulta de categorías elegidas por el Cliente y un ranking explicable a partir de preferencias e historial. Definir un arranque en frío por popularidad o proximidad cuando falten ambas señales. Conectar las vistas de Cliente con el Gateway y representar resultados, ausencia de señales y fallos. RF-018, RF-028, RNF-020, AMB-006.
- Usar `recommendations_db` para preferencias, catálogo e historial proyectados y deduplicación. Consumir `CatalogEventRevised` v1 y `PurchaseConfirmed` v1. Definir un mecanismo autorizado para inicializar y reconciliar datos anteriores al punto de corte, incluso fuera de la retención de JetStream. Aplicar efecto y deduplicación en la misma transacción y confirmar el consumo después del commit. RNF-007, RNF-020, RNF-022, OBS-007.
- Incorporar Redis Cache-Aside con TTL configurable por tipo, ámbitos de claves por identidad e invalidación cuando corresponda. Justificar cliente, CDN, proceso y caché distribuida según privacidad y frescura. Comprobar que invalidaciones reordenadas y una repoblación concurrente nunca prolongan la presentación de una versión obsoleta más allá de lo aprobado. Acotar carga hacia la fuente cuando Redis falle. RNF-010, RNF-018, AMB-012, OBS-008.
- Proteger APIs por identidad y rol vigentes. Usar los contratos internos, credenciales por servicio y permisos mínimos. Proyectar los identificadores necesarios para personalización y deduplicación. Excluir credenciales, claves, perfiles privados y señales de compra identificables de los logs y de cachés compartidas. El aislamiento se verifica entre Clientes y con acceso directo a las APIs. RNF-013, RNF-014 y RNF-016.

La venta conserva sus guardas y su consistencia en PostgreSQL. La disponibilidad que se muestre por recomendación no habilita una reserva o compra. Las colas, SSE, devoluciones, búsqueda avanzada y estrés pertenecen a la Etapa III.

## Capabilities

### New Capabilities

- `personalized-recommendations`: preferencias propias, historial y catálogo proyectados, puntuación, arranque en frío y vistas de Cliente.
- `recommendation-cache`: Cache-Aside, TTL por tipo, invalidación, aislamiento, recuperación y degradación acotada.

### Modified Capabilities

- `service-integration`: nuevos consumidores durables y bootstrap/reconciliación mediante las fronteras propietarias. Mantener la compatibilidad de versiones y las garantías de venta del Core.

## Impact

Recommendations, Gateway y Web incorporarán sus contratos y componentes de II. Catalog y Ticketing continuarán siendo las fuentes autorizadas para sus datos. Cualquier nueva frontera de reconstrucción debe especificarse y revisarse durante el diseño. Identity conserva la comprobación de identidad y privilegios. El entorno de verificación incorporará PostgreSQL, JetStream y Redis reales, pruebas de seguridad y contratos API, preservando las garantías de la Etapa I. [ADR aceptados](../../../../docs/architecture/adr/README.md), [especificaciones principales](../../../specs/) y [controles OBS de II](../../../../docs/architecture/review-controls.md#etapa-ii).

## Criterios de aceptación previstos

| Comportamiento a verificar | Criterios y controles |
| --- | --- |
| Dos Clientes con señales distintas obtienen rankings reproducibles y explicables. Sin señales se aplica el arranque en frío aprobado. La Web consulta y guarda datos de la identidad vigente y comunica fallos. | CA-RF-018-01/02, CA-RF-028-01/02, CA-RNF-020-01. |
| Inicialización desde vacío, compras previas fuera de retención, reentrega, desorden y reconstrucción convergen sin duplicados. La caída del consumidor no interrumpe una compra local. | OBS-007, CA-RNF-007-01/02, CA-RNF-022-02. |
| Redis real acredita acierto, expiración e invalidación, repoblación concurrente, aislamiento entre identidades y carga a la fuente dentro del límite aprobado. El inventario y la vigencia transaccionales prevalecen en reserva y confirmación. | OBS-008, CA-RNF-010-01 a 04, CA-RNF-018-01/02. |

## Políticas propuestas para revisión

1. Puntuación 50/30/10/10, ponderación de señales disponibles y arranque en frío 50/50 entre popularidad y proximidad.
2. Caché distribuida con TTL iniciales de 60, 120 y 300 segundos, frescura acotada y presupuestos de fallback.
3. Reconstrucción desde exportaciones internas paginadas y autorizadas, con captura durable previa al corte, deduplicación y reconciliación. Las exportaciones limitadas a los campos definidos requieren revisión de los límites de acceso.
4. I-019 precisa el minuto de evaluación, la medición y exclusión de cuota compartida, los presupuestos de exportación, la activación atómica y la eliminación de derivados. Las seis observaciones y las verificaciones previstas están trazadas en [tasks.md](tasks.md#matriz-de-revisión-i-019).

Estado: propuesta, deltas, diseño y tareas preparados para revisión integral de Briant + Fernando. Las políticas propuestas y los contratos nuevos tienen detalle en [design.md](design.md).
