# Diseño — Etapa II: Recomendaciones y caché

## Context

La etiqueta `v1.0.0` fija la referencia del Core. Catalog conserva el catálogo y su revisión comercial, Ticketing conserva compras e inventario, e Identity conserva identidad y privilegios. JetStream expone los hechos comerciales existentes. [Propiedad de datos](../../../docs/architecture/data-ownership.md), [comunicación](../../../docs/architecture/communication.md), [ADR aceptados](../../../docs/architecture/adr/README.md).

## Goals / Non-Goals

**Objetivos.** Ofrecer ranking reproducible y explicable, recuperación de proyecciones desde fuentes propietarias y caché de lectura con aislamiento y degradación limitada.

**Exclusiones.** Colas y turnos, SSE, devoluciones, búsqueda avanzada, estrés e IA externa quedan fuera del incremento. La oferta comprable se sigue consultando en el Core.

## Decisions

### D-II-01 — Ranking determinista

El ranking considera eventos con estado comercial `PUBLISHED` y fecha UTC estrictamente posterior al instante de evaluación. Se calcula con un instante común en minutos UTC y se vuelve a comprobar la fecha contra el reloj actual al servir. Un evento futuro cerrado temporalmente puede aparecer como evento público. El enlace al evento consulta el detalle vigente. La respuesta de recomendaciones excluye disponibilidad definitiva, precios de venta y garantías de reserva. Una proyección degradada se indica como indisponible, aunque el perfil carezca de señales.

| Señal | Normalización [0,1] | Peso propuesto | Motivo |
| --- | --- | ---: | --- |
| Preferencia `P` | 1 si la categoría coincide con la selección explícita, 0 en otro caso. | 50 % | La elección directa tiene mayor peso individual. |
| Historial `H` | Compras confirmadas de la categoría en los últimos 365 días divididas por el número de compras confirmadas con categoría conocida en esa ventana. Una compra aporta una unidad. | 30 % | La conducta propia diferencia categorías sin premiar compras con muchas entradas. |
| Popularidad `M` | `min(comprasConfirmadasDelEventoEn30d, 20) / 20`. | 10 % | La saturación evita que un evento popular domine por volumen. |
| Proximidad `T` | `max(0, 1 - minutosHastaInicio / 43200)`. | 10 % | Prioriza fechas próximas sin excluir eventos elegibles más lejanos. |

Las ventanas usan `(t−ventana, t]` en UTC. Se usa la categoría canónica vigente en la proyección de Catalog, con la misma normalización en perfil, compras y candidatos (trim, NFC y minúsculas sin depender de la configuración regional). Una modificación de categoría reclasifica las compras proyectadas al reevaluarlas. Compras sin categoría conocida quedan en espera de conciliación, fuera del numerador y denominador. La popularidad solo cuenta compras confirmadas distintas del evento. Los umbrales son hipótesis iniciales, sin calibración con datos reales.

Con señales individuales disponibles, `score = Σ(w·valor)/Σ(w activo)`. Preferencia se desactiva si el conjunto es vacío e historial si no hay compras resolubles. Una señal disponible con valor cero para un candidato sigue activa. Popularidad y proximidad mantienen su peso aunque den cero. Sin ambas señales personales se aplica `0,5·M + 0,5·T` y modo `COLD_START`. Se redondea el resultado a puntos base mediante aritmética exacta o decimal con redondeo a mitad hacia arriba. Orden descendente por puntos, luego fecha ascendente y UUID canónico lexicográfico ascendente. Devolver hasta 20 resultados. La explicación contiene factores y aportes redondeados, versión de política y modo, sin recuentos de otras identidades.

| Perfil y candidato | P | H | M | T | Cálculo | Puntos |
| --- | ---: | ---: | ---: | ---: | --- | ---: |
| Perfil musical, concierto en 6 días, 6 compras recientes | 1 | 0,60 | 0,30 | 0,80 | 0,50 + 0,18 + 0,03 + 0,08 | 7900 |
| Mismo perfil, teatro en 3 días, 20 o más compras recientes | 0 | 0,40 | 1 | 0,90 | 0 + 0,12 + 0,10 + 0,09 | 3100 |
| Perfil con solo preferencias, concierto del ejemplo | 1 | — | 0,30 | 0,80 | (0,50 + 0,03 + 0,08) / 0,70 | 8714 |
| Perfil frío, concierto del ejemplo | — | — | 0,30 | 0,80 | 0,15 + 0,40 | 5500 |
| Perfil frío, teatro del ejemplo | — | — | 1 | 0,90 | 0,50 + 0,45 | 9500 |

Se propone 50/30/10/10 frente a pesos iguales para limitar el sesgo de popularidad y favorecer la personalización explícita. Estos ejemplos muestran un cambio de orden entre un perfil musical y uno frío. Antes de implementar, revisar también solo historial, todos los factores cero, categorías reclasificadas, ventanas exactas y empates.

### D-II-02 — Propiedad, fronteras y seguridad

| Operación propuesta | Autoridad y contrato |
| --- | --- |
| `GET /api/v1/recommendations/preferences` | Gateway y Recommendations, Cliente vigente, responde categorías y revisión del sujeto. |
| `PUT /api/v1/recommendations/preferences` | Reemplaza la selección propia. Hasta 20 categorías canónicas de hasta 80 caracteres presentes en el catálogo público proyectado, sin duplicados. `[]` borra preferencias. Respuesta estable con revisión si se repite el mismo conjunto. |
| `GET /api/v1/recommendations` | Hasta 20 tarjetas con ID público, título, categoría, fecha, puntos, factores y modo. Visibilidad comercial proyectada. |
| Exportación interna de Catalog | Solo identidad de servicio de Recommendations. Devuelve ID, revisión, estado y categoría para todos los eventos necesarios, con título y fecha solo cuando sean públicos. |
| Exportación interna de Ticketing | Solo Recommendations. Devuelve ID de compra confirmada, ID de Cliente, ID de evento y fecha efectiva. Sin datos de pago, tickets, importes ni posiciones. |

Gateway usa los contratos del Core para validar JWT, estado y rol actual. El servicio verifica el salto autenticado y el permiso específico antes de resolver al sujeto. Los esquemas rechazan identificadores de Cliente en cuerpo, query o headers de aplicación. Las búsquedas privadas filtran por identidad autenticada. Responder `401/403` para falta de autentificación o permisos, `400` para formato inválido y `503` con código estable y `Retry-After: 1` para origen o proyección indisponibles. Si solo falla Redis y el origen admite la lectura, se devuelve el mismo contrato funcional. Configurar `Cache-Control: private, no-store` en respuestas privadas, aplicar Zod y contratos OpenAPI, evitar tokens y datos de compra en logs. Vue conserva sesión y navegación del Core y descarta respuestas de sesiones anteriores.

### D-II-03 — Proyección, corte y reconciliación (OBS-007)

1. Consumir `core.catalog.event.revised.v1` y `core.ticketing.purchase.confirmed.v1` de `CORE_EVENTS`, con identidad propia, filtros por subject y ACK explícito. Validar versión. Aplicar inbox por `event_id` y efecto en una transacción de `recommendations_db`. Catalog solo avanza a una revisión mayor. Compras usan unicidad por `purchase_id` también si el mismo hecho llega por exportación y JetStream. Confirmar ACK tras commit. Un hecho inválido se pone en cuarentena durable con alerta, conserva metadatos mínimos y no permite declarar sana la proyección hasta reconciliar.
2. Para iniciar o reconstruir, establecer captura durable de los subjects desde un cursor comprobable previo a solicitar snapshots. Guardar los hechos pendientes en almacenamiento propio antes de ACK, deduplicados y asociados a la generación de reconstrucción. Mantener identidad de snapshot, cursor por propietario y marca de captura persistentes. Si JetStream pierde una ventana aún no capturada o el snapshot expira, abandonar esa generación y reiniciar el corte. La retención del Core es 7 días y 256 MiB con descarte de nuevos mensajes cuando se satura. La saturación o un outbox atrasado no equivalen a un flujo sano.
3. Los propietarios preparan lecturas consistentes y limitadas por snapshot inmutable, mediante exportación interna versionada. Cada snapshot presenta ID, instante, cursor opaco y manifest con total y digest canónico verificable. Páginas de hasta 100 filas, cursor ligado al snapshot y al servicio, una exportación activa por propietario, límite inicial de recurso indicado en D-II-04 y expiración de 30 minutos. Persistir progreso de páginas. Preferencias se preservan fuera de la generación reemplazable. El diseño requiere cotejar el coste de generar la vista inmutable con producción antes de activar la exportación.
4. Agregar hechos recibidos durante ambos snapshots a una generación de proyección en preparación. Para eventos gana la revisión máxima, incluidas transiciones a estados no públicos. Para compras la unión usa el ID único confirmado. Capturar el alto del stream después de ambos snapshots, drenar hasta ese límite con progreso verificable de los subjects y cotejar manifiestos y agregados de control. Los productores pueden publicar tarde tras un commit: si ese dato está en el snapshot se deduplica, y si fue posterior se integra por captura. No comparar tiempos de dos bases como orden global. El consumidor continúa activo mientras se publica la generación en una transacción local y se invalida el espacio de caché.
5. Reconciliar mediante las mismas exportaciones cada 24 horas y tras brechas, cuarentena o desviaciones. Monitorear revisión, atraso de outbox, consumidor y última lectura de salud de propietarios mediante comprobación interna de 30 s. Con atraso conocido mayor a 120 s, huecos o fuente de salud sin confirmar durante 120 s, dejar de servir ranking y responder `503` hasta recuperar una proyección verificable. Preservar el Core durante fallas del consumidor, de proyección o de Redis.

### D-II-04 — Cache-Aside, frescura y degradación (OBS-008)

| Dato | Fuente autorizada y clave lógica | TTL inicial y motivo | Invalidación | Falla de Redis y límite |
| --- | --- | --- | --- | --- |
| Ranking propio | Proyección y perfil en Recommendations. `rc:v1:rank:<generación>:<sujeto>:<épocaGlobal>:<épocaPerfil>`. | **60 s**, cambios de preferencias, compras y tiempo. | Preferencias, compra confirmada, revisión de catálogo, nueva política o reconstrucción. | Recomponer desde PostgreSQL propio dentro del presupuesto compartido de lecturas. |
| Candidatos públicos proyectados | Proyección de Catalog en Recommendations. `rc:v1:candidates:<generación>:<épocaGlobal>`. | **120 s**, cambios de visibilidad y fecha. | Hecho de Catalog aplicado o cambio de generación. | Leer la proyección propia. El detalle público del Core conserva la comprobación vigente. |
| Popularidad agregada de catálogo | Proyección de compras en Recommendations. `rc:v1:popularity:<generación>:<épocaGlobal>`. | **300 s**, señal secundaria que amortigua cambios por volumen. | Compra aplicada, cambio de categoría o reconstrucción. | Leer agregados propios dentro del mismo presupuesto, con poda de ventana recalculada en origen. |

Preferencias se leen y escriben en su base propietaria, con lectura directa para retorno confirmado. Las tarjetas se componen desde catálogo y popularidad vigentes por la época global común. El ranking compilado en una recomposición usa una lectura coherente de proyecciones y perfil y su vencimiento es el menor entre su TTL y las dependencias que reutilice. Los tres TTL se parametrizan con validación positiva y techo de 300 s. El vencimiento absoluto se mide desde la lectura origen y no se amplía al copiar una entrada o reintentar. Los valores iniciales equilibran frescura y coste, pendientes de observar latencia y tasa de aciertos.

- **Ubicación.** Navegador conserva únicamente estado de vista de la sesión y ejecuta lecturas de red. Las respuestas privadas quedan fuera de CDN. Las cachés HTTP compartidas de catálogo quedan fuera del alcance para mantener una política única de frescura de II. El proceso coalesce solicitudes contemporáneas de una misma clave, sin almacenar respuestas entre ellas. Redis distribuye entradas únicamente en la red interna con permisos por prefijo y acceso restringido.
- **Invalidación verificable.** Cada actualización de proyección o perfil cambia su revisión en PostgreSQL y registra una invalidación durable en la misma transacción. Los hechos llegan por NATS a la proyección y de allí a la caché. El invalidante aplica máximos monotónicos para ámbitos global y de perfil. La revisión global avanza también al aplicar compras porque la popularidad afecta a todos. La clave de sujeto deriva de la identidad autenticada. Una acción atómica en Redis compara épocas y generación antes de repoblar o leer. Si una lectura anterior intenta escribir tras el avance, se descarta y se vuelve a leer dentro del presupuesto. Una invalidación antigua se ignora. El PUT confirmado devuelve la revisión persistida. Antes de cualquier acierto del ranking, una guarda de lectura de bajo coste verifica salud y las revisiones global y del sujeto en la base propia. Una discrepancia obliga a recomponer dentro del mismo permiso de lectura. La guarda preserva lectura tras escritura incluso cuando Redis no recibió la invalidación y el presupuesto incluye su coste.
- **Caída, reconexión y cotas.** Presupuesto inicial de lectura de Recommendations sobre su PostgreSQL **40 solicitudes/s y 8 concurrentes en total**, con hasta cuatro puntos de ejecución, cada uno con cuota fija de 10/s y 2 concurrentes, incluida la guarda. La configuración rechaza un quinto punto y reservas duplicadas de cuota mediante control de despliegue. Cada solicitud admitida ocupa el mismo permiso hasta completar su unidad de lectura y respeta límite SQL de 300 ms. Sin permiso o con fallo de origen se responde `503`. En el camino de una solicitud hay **0 lecturas a Catalog o Ticketing**. Cada exportación de reconciliación admite como máximo **2 páginas/s y 1 en vuelo por propietario**, sin reintentos inmediatos. Publicar contadores de rechazos, lecturas y latencia sin identificadores. Al reconectar Redis se gira la generación y se verifica que las invalidaciones persistidas alcancen el último corte antes de habilitar aciertos.
- **Integridad.** Los resultados son orientativos, incluso durante el intervalo previo a una invalidación. El asistente de compra utiliza la API del Core y Ticketing conserva las guardas y el reloj de PostgreSQL. La verificación RNF-018 puede sembrar un dato de disponibilidad antiguo como fixture, sin introducir esa caché en producción.

## Risks / Trade-offs

| Riesgo | Tratamiento y evidencia requerida |
| --- | --- |
| Pérdida por retención o exportaciones concurrentes | OBS-007, prueba desde vacío con compras antiguas, corte con transacciones concurrentes, interrupción, replay, repetición y reconciliación. |
| Resurrección de valores o caída de Redis | OBS-008, pruebas Redis real con intercalado controlado, invalidaciones fuera de orden, reinicio, TTL y concurrencia por debajo y por encima de todas las cuotas. |
| Fan-out por popularidad y guarda PostgreSQL | La época global invalida muchos rankings. Medir hit rate y coste de la guarda. Coalescer las recomposiciones locales, observar límites antes de subir cuotas. |
| Acceso a historial ajeno y saturación de propietarios | Exportación service-to-service con alcance y auditoría. Revisar contrato, snapshot, campos, límites y limpieza de temporales, con pruebas de aislamiento y recursos. |
| Intermitencias del Core | Mantener como antecedentes el 504 histórico de compra GENERAL y la intermitencia observada de Chromium. Registrar cualquier recurrencia y su clasificación sin modificar el Core por este diseño. [I-017](../../../docs/bitacora/I-017.md). |

**Para revisión humana.** Ratificar la política de ranking y caché como parámetros de la primera versión. Revisar de forma expresa los nuevos contratos internos de snapshot y control de salud por el alcance de lectura histórica y la exposición de identificadores. Las garantías de compra y propiedad permanecen en el Core.
