# Cierre técnico y demostración de la Etapa II

El incremento incorpora preferencias privadas, ranking determinista y caché distribuida para los Clientes del Core. [Requisitos consolidados](../requirements.md) · [Diseño aprobado](../../openspec/changes/archive/2026-12-17-recommendations-cache/design.md) · [Trazabilidad de ejecución](../bitacora/I-026.md).

## Arquitectura y contratos

| Componente      | Responsabilidad efectiva                                                                                                                                                                                |
| --------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Web y Gateway   | Vue usa la sesión del Core con JWT en memoria y accede por Gateway. Cada solicitud privada verifica los privilegios vigentes. El enlace de la recomendación conduce al detalle y a la reserva del Core. |
| Identity        | Autoridad de identidad, rol, habilitación y versión de autorización.                                                                                                                                    |
| Catalog         | Origen del estado comercial, título, fecha y categoría. El exportador interno entrega una proyección mínima versionada.                                                                                 |
| Ticketing       | Origen de compras confirmadas. PostgreSQL conserva autoridad sobre cupos, asientos, vigencia, reservas y confirmaciones.                                                                                |
| Recommendations | Posee preferencias, proyecciones, deduplicación, generaciones, invalidaciones y registro durable de admisión. Clasifica en su base sin consultas a propietarios durante el cálculo.                     |
| JetStream       | Transporta hechos de revisión comercial y compra confirmada. El consumidor admite reentrega, registra el efecto antes del ACK y reconstruye ante brechas.                                               |
| Redis           | Acelera lecturas de ranking y sus datos base. La guarda, las preferencias y los permisos conservan su fuente en PostgreSQL.                                                                             |

- [Gateway OpenAPI](../../packages/contracts/openapi/gateway.json) y [Recommendations OpenAPI](../../packages/contracts/openapi/recommendations.json) describen `GET /api/v1/recommendations`, `GET /api/v1/recommendations/preferences` y `PUT /api/v1/recommendations/preferences`. Las respuestas privadas usan `Cache-Control: private, no-store`.
- Los contratos de [Catalog](../../packages/contracts/openapi/catalog.json) y [Ticketing](../../packages/contracts/openapi/ticketing.json) describen los snapshots internos para Recommendations. Cada propietario controla su rol exportador y sus tres operaciones de materialización, paginación y cancelación. Recommendations autoriza a Gateway por operación y consulta a Identity con una credencial exclusiva.
- `evaluatedAt` identifica el minuto UTC evaluado. La respuesta incluye versión, modo y hasta 20 tarjetas con factores y aportes. Ante proyección incierta o una guarda que pierde vigencia, el endpoint responde `503`.

## Ranking v1

Se consideran eventos `PUBLISHED` con inicio posterior al minuto evaluado. La preferencia coincide por categoría canónica. El historial usa la proporción por categoría de compras resolubles en `(t−365d,t]`. La popularidad divide por 20 las compras confirmadas en `(t−30d,t]`, con saturación en 20. La proximidad usa `max(0, 1 − minutosHastaInicio / 43200)`. Un cambio de categoría reclasifica las compras al reevaluar. Los puntos se redondean a mitad hacia arriba y los empates siguen por inicio ascendente y UUID ascendente.

| Perfil y candidato           | Cálculo                                    | Puntos base |
| ---------------------------- | ------------------------------------------ | ----------: |
| Musical, concierto           | `0,50 + 0,30×0,60 + 0,10×0,30 + 0,10×0,80` |        7900 |
| Musical, teatro              | `0,30×0,40 + 0,10×1 + 0,10×0,90`           |        3100 |
| Solo preferencias, concierto | `(0,50 + 0,10×0,30 + 0,10×0,80)/0,70`      |        8714 |
| Frío, concierto              | `0,50×0,30 + 0,50×0,80`                    |        5500 |
| Frío, teatro                 | `0,50×1 + 0,50×0,90`                       |        9500 |

La política 50/30/10/10 da prioridad a la elección explícita. Cuando falta una señal personal, se redistribuye proporcionalmente su peso entre las activas. Sin ambas señales personales se aplica 50/50 a popularidad y proximidad. Los pesos y umbrales son los aprobados para la evaluación académica.

## Caché, degradación y recuperación

| Ubicación y dato                 | TTL y aislamiento                                                                                                  | Invalidación y comportamiento ante fallo                                                                                                                                          |
| -------------------------------- | ------------------------------------------------------------------------------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Cliente y CDN                    | Respuestas de perfil y ranking `private, no-store`. Sesión y preferencias en tránsito restringidas a la identidad. | Se descartan solicitudes de la sesión anterior. El cliente muestra indisponibilidad, lista inicial o lista vacía según la respuesta efectiva.                                     |
| Proceso de servicio              | Una recomposición en vuelo comparte trabajo equivalente.                                                           | Las guardas por lectura conservan las revisiones y el presupuesto.                                                                                                                |
| Redis, ranking                   | 60 s como techo. Identidad, generación, versión, minuto y revisiones privada/global.                               | Vence también con el cambio de minuto, el inicio del primer evento devuelto y las dependencias. Invalidación privada por preferencias y global por hechos o cambio de generación. |
| Redis, candidatos                | 120 s iniciales. Datos públicos aislados por generación y época.                                                   | Catalog y traspaso de generación invalidan. Se vuelve a aplicar elegibilidad temporal en cada evaluación.                                                                         |
| Redis, popularidad               | 300 s iniciales. Generación, época, política y cobertura de minutos.                                               | Las compras, el estado de proyección y un cambio de generación invalidan. Cada consulta usa los tramos de su ventana vigente.                                                     |
| PostgreSQL, preferencias y venta | Preferencias privadas con revisión durable. Inventario, reserva y venta en el propietario bajo sus guardas.        | Se confirma la mutación junto con su invalidación u outbox aplicable. La disponibilidad del detalle vuelve a los contratos transaccionales del Core.                              |

La caída de Redis activa bypass con los mismos límites de 40 admisiones por ventana móvil de un segundo, ocho permisos, guarda más una consulta consolidada y 300 ms de SQL de negocio. La carga de control se mide aparte. Una reconexión rota el espacio Redis y aplica las invalidaciones pendientes antes de habilitar lecturas de caché. El propietario verifica continuidad del registro antes de rehabilitar admisiones tras reinicio del primario. Ante una brecha recuperable, Recommendations contrasta manifiestos y diario, activa la nueva generación en una transacción y conserva la anterior para lectores activos según la retención aprobada. Ver [procedimiento operativo de Recommendations](../../services/recommendations/README.md) y [D-II-03 a D-II-05](../../openspec/changes/archive/2026-12-17-recommendations-cache/design.md).

## Instalación, verificación y demostración

Desde un checkout del incremento, instalar las versiones de Node.js y npm del repositorio, Docker con Compose y Chromium. En Windows se puede configurar `CHROME_BIN` con la ruta del ejecutable. Usar estos comandos en la raíz.

```sh
npm ci
npm run config:check
npm run contracts:check
npm run build:web
npm run test:core -- apps/web/test/recommendations.integration.js
npm run test:integration -- services/recommendations/test/snapshot-capacity.integration.js
npm run test:integration -- services/recommendations/test/preferences.integration.js
npm run openspec:check
```

El ensayo Chromium genera credenciales locales, construye las imágenes, migra las bases propietarias, habilita las exportaciones, configura el consumidor JetStream y abre la Web contra Gateway. PostgreSQL, JetStream y Redis se ejecutan en un proyecto Compose aislado. La suite detiene sus servicios y conserva los volúmenes. Para un entorno persistente, combinar `infra/compose.yaml`, `infra/core.compose.yaml` e `infra/recommendations.compose.yaml` y aplicar en orden los pasos de [infraestructura del Core](../../infra/README.md), [arranque de Recommendations](../../services/recommendations/README.md#arranque-local) y [proyección y exportaciones](../../services/recommendations/README.md#proyección-y-exportaciones). Usar credenciales distintas por servicio y aplicar el [consumidor durable versionado](../../infra/nats/recommendations-consumer.json). El [arranque automatizado de referencia](../../infra/core-project.js) conserva la secuencia exacta de provisión, migración y arranque.

Guion académico de demostración contra APIs reales.

1. Abrir `/recomendaciones` sin sesión e ingresar con un Cliente sin compras ni preferencias. Mostrar la selección inicial con dos eventos futuros publicados.
2. Elegir `teatro` y guardar. Mostrar revisión persistida, modo personalizado, puntuación y explicación. Cerrar sesión e ingresar de nuevo para verificar persistencia.
3. Ingresar con otro Cliente, comprobar su selección inicial y guardar `música`. Comparar el primer resultado. La prueba Chromium conserva deliberadamente una respuesta del primer usuario en vuelo y la libera después del cambio de identidad.
4. Abrir una tarjeta y llegar al detalle vigente y al formulario de reserva. El detalle consulta al Core la venta, zonas y disponibilidad.
5. Intentar una categoría que no existe y comprobar el rechazo. Usar «Volver a consultar preferencias» para recuperar la selección durable y reevaluar el ranking. Vaciar preferencias y verificar el arranque en frío. Revocar la versión de autorización en el entorno de prueba y comprobar que la vista vuelve a solicitar sesión.
6. Detener únicamente Recommendations en el piloto. Volver a abrir la vista y comprobar el estado de indisponibilidad. Para demostrar el bypass de Redis, usar además el ensayo de integración específico, que mantiene PostgreSQL y coteja las cuotas.

Las capturas `01-inicio-en-frio.png`, `02-rank-teatro.png`, `03-rank-musica.png`, `04-indisponibilidad.png` y `05-lista-vacia.png`, junto con `capacity.json` y `cache-comparison.json`, se generan en `reports/recommendations/`. La CI conserva esos archivos en el artefacto `core-verificacion` y los reportes JSON de las suites en `reports/`. Son vistas funcionales sobre APIs del proyecto y datos de prueba.

La [evidencia preservada en el repositorio](../evidence/recommendations/README.md) registra el SHA, el ZIP de origen y los hashes de los siete archivos seleccionados. El [acta de cierre académico](acta-recommendations.md) vincula ese material, el change archivado y la CI posterior al merge.

## Evidencia de aceptación

| Criterio      | Evidencia y alcance                                                                                                                                                                                 |
| ------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| CA-RF-018-01  | Cinco ejemplos y reglas de ranking en [I-023](../bitacora/I-023.md). Chromium verifica preferencias distintas, cambio de orden y explicación por tarjeta.                                           |
| CA-RF-018-02  | Ejemplos fríos y escenarios HTTP de [I-023](../bitacora/I-023.md). Chromium verifica la selección inicial por identidad.                                                                            |
| CA-RF-028-01  | Chromium verifica lectura, reemplazo, vaciado, persistencia al volver a iniciar sesión y vista personalizada a través de Gateway.                                                                   |
| CA-RF-028-02  | Chromium verifica la selección inicial, la lista vacía al envejecer los candidatos del piloto y la indisponibilidad al detener Recommendations.                                                     |
| CA-RNF-010-01 | [I-024](../bitacora/I-024.md) verifica Cache-Aside, TTL e invalidación de hechos. [I-025](../bitacora/I-025.md) verifica barreras al reconectar.                                                    |
| CA-RNF-010-02 | I-024 e I-025 verifican claves privadas y repoblación; Chromium verifica cambio de identidad con una respuesta anterior retenida.                                                                   |
| CA-RNF-010-03 | I-024 e I-025 verifican bypass, concurrencia, cuotas y reinicio. I-026 concilia el coste SQL de escenarios equivalentes.                                                                            |
| CA-RNF-010-04 | Matriz anterior y [D-II-04](../../openspec/changes/archive/2026-12-17-recommendations-cache/design.md#d-ii-04--cache-aside-frescura-y-degradación-obs-008) especifican ubicación, TTL, alcance, fuente y recuperación. |
| CA-RNF-018-01 | I-024 verifica asiento vendido con Redis obsoleto, rechazo de reserva y un solo ticket activo en PostgreSQL.                                                                                        |
| CA-RNF-018-02 | I-024 verifica reserva vencida con Redis obsoleto, rechazo de confirmación y ausencia de nuevos compromisos y tickets.                                                                              |
| CA-RNF-020-01 | [I-021](../bitacora/I-021.md), [I-022](../bitacora/I-022.md) e I-023 verifican preferencias, compras, reconstrucción, reentrega y efecto del historial en la clasificación.                         |

| Revisión   | Resolución y referencia                                                                                                                                                                        |
| ---------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| REV-II-001 | Evaluación y claves por minuto, ventanas exactas y vencimiento con cota del reloj. [Diseño](../../openspec/changes/archive/2026-12-17-recommendations-cache/design.md#rev-ii-001--reloj-ventanas-y-vencimientos). |
| REV-II-002 | Métricas separadas para Redis, recomposición, admisión, guardas y SQL efectivo. I-024 e I-026.                                                                                                 |
| REV-II-003 | Recibos durables y exclusión por sesión física compartida entre instancias. I-024 e I-025.                                                                                                     |
| REV-II-004 | Exportación acotada con conexión y rol propios, duraciones y topes de bytes/filas. I-021 e I-026.                                                                                              |
| REV-II-005 | Traspaso local atómico cotejado con hechos concurrentes, rollback y respuesta de commit perdida. I-021 e I-022.                                                                                |
| REV-II-006 | Retención de historial, snapshots y generaciones abandonadas; eliminación por lotes conforme al diseño. I-021 e I-022.                                                                         |
| REV-II-007 | Captura distingue recreación de stream y secuencias reutilizadas. I-022.                                                                                                                       |
| REV-II-008 | Capacidad de ambos exportadores y exceso rechazado. [Mediciones](../bitacora/I-026.md#capacidad-y-regresión).                                                                                  |
| REV-II-009 | Reconciliación periódica a las 24 horas, reinicio del worker, exclusión mutua y preservación de preferencias en [I-022](../bitacora/I-022.md#observaciones-de-revisión).                       |
| REV-II-010 | Reconexión concurrente, convergencia del espacio y repoblaciones tardías rechazadas. I-025.                                                                                                    |
| REV-II-011 | Suspensión de admisión y rehabilitación manual cotejadas en un reinicio de la misma instancia. I-025; conmutación entre réplicas pendiente.                                                    |

[OBS-007](../architecture/review-controls.md#obs-007) cuenta con evidencia de corte, exportación, brechas, reentrega y reconstrucción en JetStream y PostgreSQL reales. [OBS-008](../architecture/review-controls.md#obs-008) cuenta con evidencia de invalidación, expiración, carrera de repoblación, aislamiento y protección transaccional ante Redis obsoleto. Los resultados y el alcance de la regresión, incluidos antecedentes intermitentes, se conservan en I-026. Antes de producción quedan la política de retención de backups y la prueba de conmutación entre réplicas PostgreSQL con evidencia de aislamiento del primario anterior.
