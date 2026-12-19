# Propuesta — Etapa III: Escalabilidad

## Why

`v2.0.0` entrega el Core y Recommendations verificados. La consigna exige cerrar el incremento con venta masiva ordenada, devoluciones, búsqueda avanzada y pruebas de estrés reproducibles, preservando la autoridad transaccional del inventario.

## What Changes

- Incorporar devoluciones por ticket propio con decisión administrativa, importe histórico, reintegro simulado y reposición atómica e idempotente. RF-015–RF-017, RF-026, RN-005, OBS-012.
- Incorporar búsqueda pública con filtros combinados y relevancia determinista en PostgreSQL. RF-019, RNF-021.
- Incorporar Waiting Room para admisión, turnos FIFO y posición, y trabajo durable de venta en Ticketing con guardas de generación, orden verificable y backpressure. RF-020–RF-021, RNF-011, OBS-009/010.
- Extender Gateway y Web con posición SSE autenticada, estados de venta y devolución y trazas de apertura y cierre. RF-022, RF-029, RNF-009, RNF-013, RNF-023, OBS-011.
- Preparar evidencia reproducible de estrés con k6, criterios medibles y verificación de compras e inventario. I-040 propone aislamiento de redes, datos y procesos sobre una máquina compartida Windows/WSL/Docker, con caracterización incremental y ratificación de la serie antes de medir. RNF-012, RNF-019.

El cambio propone las condiciones de acceso adicionales para eventos con alta demanda efectiva, con despliegue compatible y venta convencional preservada. La planificación excluye pagos y reintegros reales, cancelaciones masivas automáticas, motores de búsqueda externos, cambios de política de ranking y promesas de capacidad productiva. Este candidato requiere revisión de propuesta, deltas, diseño y tareas antes de implementar o medir estrés definitivo.

## Capabilities

### New Capabilities

- `ticket-refunds`: elegibilidad, resolución, reintegro, invalidación y reposición por ticket.
- `mass-sale-admission`: activación cercada, admisión por evento, turnos FIFO y control de uso.
- `mass-sale-processing`: recepción durable, orden observable de trabajo, resultados y recuperación de consumidores.
- `queue-position-stream`: consulta y difusión autenticada de posición con reconexión.
- `scalable-sales-verification`: plan de carga, medición y comprobación de invariantes bajo estrés.

### Modified Capabilities

- `event-catalog`: búsqueda pública avanzada con orden y paginación estables.
- `core-web-journeys`: recorridos funcionales de búsqueda, venta masiva y devoluciones.
- `http-request-logging`: observabilidad de conexiones SSE y exclusión de credenciales.

## Impact

Catalog incorpora la búsqueda en su propia base. Ticketing conserva la propiedad de reservas, compras, tickets y reintegros, y protege el uso de turnos en su transacción local. Waiting Room es el servicio de admisión y posición previsto por ADR-001. Gateway, Identity y Vue conservan los límites de seguridad del Core. JetStream transporta trabajo y hechos separados. Redis conserva su papel de caché de lectura en Recommendations. El diseño coteja el efecto de las devoluciones sobre las señales ya aprobadas y deja cualquier cambio de política fuera del candidato.

Base `f45bc1833905abd798a8ffeff7c2d88822aa4e46`. [Consigna](../../../docs/sources/trabajo-final-topicos-ii-2026.pdf) · [Requisitos](../../../docs/requirements.md) · [Controles de revisión](../../../docs/architecture/review-controls.md#etapa-iii) · [Publicación de Etapa II](https://github.com/bgauna/topicos2/pull/26#issuecomment-7803744845).

I-030 ratifica el alcance, las fronteras, las devoluciones por ticket, la búsqueda y el orden por fases. El refinamiento conserva ocho deltas y separa la capacidad estable de las expiraciones. Las cotas, presupuestos y parámetros experimentales se proponen para ratificación. [Resolución de observaciones y trazabilidad](tasks.md#revisión-i-030).

I-040 ratifica la entrega académica oficial de las Etapas I y II en main, v1.0.0 y v2.0.0. Etapa III continúa exclusivamente en stage/scalable-sales y ramas derivadas. Se adopta la [propuesta experimental local de I-039](../../../docs/preparation/scalable-sales-local-revision-proposal.md) como referencia condicionada al cotejo D-III-07, piloto y aprobación de parámetros definitivos. Se mantiene la infraestructura dedicada y sus objetivos de capacidad como antecedente histórico; la serie local no presume equivalencia. El cierre o archivo de III no implica publicación académica nueva ni modificación de main o etiquetas sin autorización específica.
