# Diseño — Etapa II: Recomendaciones y caché

## Context

La etiqueta `v1.0.0` fija la referencia del Core. Catalog conserva el catálogo y su revisión comercial, Ticketing conserva compras e inventario, e Identity conserva identidad y privilegios. JetStream expone los hechos comerciales existentes. [Propiedad de datos](../../../../docs/architecture/data-ownership.md), [comunicación](../../../../docs/architecture/communication.md), [ADR aceptados](../../../../docs/architecture/adr/README.md).

## Goals / Non-Goals

**Objetivos.** Ofrecer ranking reproducible y explicable, recuperación de proyecciones desde fuentes propietarias y caché de lectura con aislamiento y degradación limitada.

**Exclusiones.** Colas y turnos, SSE, devoluciones, búsqueda avanzada, estrés e IA externa quedan fuera del incremento. La oferta comprable se sigue consultando en el Core.

## Decisions

### D-II-01 — Ranking determinista

El ranking considera eventos con estado comercial `PUBLISHED` y fecha UTC estrictamente posterior al instante de evaluación. Un evento futuro cerrado temporalmente puede aparecer como evento público. El enlace al evento consulta el detalle vigente. La respuesta de recomendaciones excluye disponibilidad definitiva, precios de venta y garantías de reserva. Una proyección degradada se indica como indisponible, aunque el perfil carezca de señales.

#### REV-II-001 — Reloj, ventanas y vencimientos

La guarda toma una muestra del reloj efectivo del PostgreSQL de Recommendations. El instante de evaluación `t` es el inicio del minuto UTC que contiene esa muestra. Todas las señales usan ese mismo `t`, incluidas las ventanas abiertas a izquierda y cerradas a derecha: `(t−365d,t]` y `(t−30d,t]`. Un día equivale a 24 horas y la proximidad usa minutos fraccionarios desde `t`. Las filas con fecha posterior a `t` se consideran recién cuando la ventana las alcanza. Exponer `evaluatedAt` en UTC para identificar la evaluación. Una sola lectura coherente verifica las revisiones que obtuvo la guarda antes de usar resultados de una recomposición.

La clave de ranking incluye `t`, identidad, versión de política, generación y revisiones global y privada. Su vencimiento absoluto es el mínimo entre la lectura de origen más **60 s**, el minuto siguiente a `t`, el vencimiento de las dependencias reutilizadas y el inicio más próximo de los eventos devueltos. En el límite exacto la entrada ya no se acepta. Antes de responder se compara ese límite con una cota superior del reloj de origen, calculada con la muestra de la guarda más el tiempo monotónico desde el envío de la guarda y un margen inicial de **50 ms**. Invalidar la muestra al detectar cambio de primario o ajuste de reloj sin cota comprobada. Si el límite resulta alcanzado o el reloj no se puede acotar, se responde `503` sin entregar el ranking anterior ni reintentar SQL dentro del mismo permiso. La consulta siguiente vuelve a evaluar.

Candidatos cachea atributos versionados y fechas de inicio, con **120 s** de TTL. El filtro temporal se aplica en cada evaluación. Popularidad cachea, con **300 s** de TTL, los conteos por evento y por tramo de minuto, etiquetados por el cierre del tramo `(m−1min,m]`. La clave incluye la cobertura de minutos de evaluación `[t0,t0+5min]`, generación, revisión y versión de política. El payload incluye todos los tramos necesarios para calcular cada ventana de 30 días dentro de esa cobertura, incluso tramos posteriores a `t0` si ya están en la proyección. Solo se suman los cierres `m` con `t−30d < m ≤ t`. Fuera de la cobertura o al expirar se vuelve a cargar. Así una entrada de popularidad se reutiliza en varios minutos sin reutilizar el total calculado para un minuto anterior.

Ejemplo de borde. Con `t=12:00Z`, una compra fechada exactamente a `t−30d` queda fuera y una fechada a `t−30d+1ms` cuenta. El mismo histograma excluye ambas a las `12:01Z`. Si se cargó el ranking a las `12:00:40Z` y un evento devuelto comienza a las `12:00:55Z`, ese inicio vence el ranking antes del cambio de minuto.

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
3. Los propietarios exportan snapshots inmutables y limitados según REV-II-004. Persistir ID de snapshot y progreso de páginas. Preferencias se preservan fuera de la generación reemplazable.
4. Completar una generación candidata con los snapshots y el diario local. Para eventos gana la revisión máxima, incluidas transiciones a estados no públicos. Para compras la unión usa el ID único confirmado. Capturar el alto del stream después de ambos snapshots, drenar hasta ese límite con evidencia de progreso para los subjects y cotejar manifiestos y agregados. Una publicación tardía deduplica un dato ya incluido o incorpora el dato posterior al snapshot. El corte de activación se decide en Recommendations conforme a REV-II-005, con las fechas de cada propietario reservadas a su snapshot.
5. Reconciliar mediante las mismas exportaciones cada 24 horas y tras brechas, cuarentena o desviaciones. Monitorear revisión, atraso de outbox, consumidor y última lectura de salud de propietarios mediante comprobación interna de 30 s. Con atraso conocido mayor a 120 s, huecos o fuente de salud sin confirmar durante 120 s, dejar de servir ranking y responder `503` hasta recuperar una proyección verificable. Preservar el Core durante fallas del consumidor, de proyección o de Redis.

#### REV-II-004 — Presupuesto de snapshots por propietario

| Recurso | Límite inicial verificable |
| --- | --- |
| Filas y bytes | **50.000 filas y 32 MiB** de UTF-8 canónico exportable, delimitadores incluidos. Máximo **8 KiB por fila**. Página de hasta **100 filas y 256 KiB**, reducida antes de superar el límite de bytes. |
| Tiempo | **15 s** para toda la transacción de materialización, **1 s** para leer una página y publicar su respuesta en el servicio, y **100 ms** por espera de bloqueo. La vigencia del snapshot es **30 min desde el inicio** de su materialización. |
| Concurrencia y ritmo | Una exportación en construcción o publicada por propietario, **una sesión de exportación activa**, y hasta **2 páginas/s con una en vuelo**. Las cuotas se aplican en el propietario y sobreviven a reintentos o reemplazos del solicitante. |
| Recursos | Rol y conexión reservados para exportar. Trabajo de SQL sin paralelismo, `work_mem` de **4 MiB por operador**, `temp_file_limit` de **64 MiB por proceso**. Staging privado y aislado en la base propietaria y consultas indexadas sobre las columnas de corte. Se registran filas, bytes, duración, buffers, temporales y esperas en las pruebas. |

Materializar en una transacción consistente con el nombre del propietario, ID opaco, instante, total de filas, bytes y digest canónico. La transacción controla el tiempo completo en PostgreSQL y aborta al superar cualquiera de los límites, incluso al leer la fila de exceso. Solo tras commit se publica el manifiesto y se habilitan páginas ligadas a la identidad y al snapshot. Una exportación limitada o abortada nunca se publica como completa. Devolver `503` con motivo de presupuesto y demorar el nuevo intento. El presupuesto propuesto cubre la puesta en marcha acotada. Si el volumen supera estos límites, revisar el contrato para particionar de modo verificable antes de aprobar el despliegue. Validar el coste sobre PostgreSQL real con carga concurrente del propietario.

#### REV-II-005 — Activación atómica y hechos concurrentes

En `recommendations_db`, la fila de control de proyección serializa tanto el commit de eventos como el traspaso. Bajo su guarda la transacción asigna una posición local creciente en orden de commit, guarda inbox y diario, y aplica el hecho a la generación activa si existe. El ACK se emite tras commit. Un evento duplicado conserva el resultado previo. Durante la reconstrucción se reproduce ese diario de forma idempotente en la candidata y se conserva una marca contigua aplicada. Retener el intervalo necesario mientras exista una candidata válida. La posición local ordena la promoción y no reemplaza los cursores y las verificaciones de brechas de JetStream.

La promoción, en una transacción breve bajo la misma guarda, verifica la salud, los manifiestos y que la candidata alcanzó la última posición local confirmada. Si está atrasada, libera la guarda, aplica el faltante e intenta de nuevo dentro del presupuesto. Cuando coincide, cambia juntas la referencia activa y la época global, deja la anterior como retirada y fija la posición del corte. Un hecho confirmado antes del corte ya está en la candidata. Un hecho que obtiene la guarda después aplica directamente a la nueva activa. Ante un fallo previo al commit sigue visible la anterior. Tras un commit con respuesta perdida se determina el estado leyendo la referencia durable.

Cada lectura usa una generación consistente y comprueba la época vigente, incluida la guarda de ranking antes de responder. Una lectura iniciada antes del corte puede terminar bajo su versión si se linealizó antes de este y su plazo sigue vigente. Las lecturas nuevas usan la nueva referencia. Las claves Redis separan ambas generaciones. Una repoblación anterior nunca puede poblar claves nuevas. La reconexión de Redis cambia su propio espacio de caché y no promociona proyecciones.

#### REV-II-006 — Retención, eliminación y replay

| Dato derivado | Disponibilidad y eliminación |
| --- | --- |
| Snapshot y staging del propietario | Páginas válidas hasta **30 min** desde el inicio. Cancelación, exceso, fallo o expiración revocan ID y cursor. Rollback elimina el staging no confirmado. La limpieza retira snapshots publicados, vencidos o cancelados en **5 min** con el limpiador sano. |
| Historial proyectado | Solo **365 días** cuentan en ranking, con un margen operativo máximo de **24 h** para purga. La edad se mide por fecha confirmada del propietario. La frontera monotónica de purga impide que replay o importación reintroduzcan compras purgadas. Ticketing conserva su historial autoritativo. |
| Candidatas abandonadas y generaciones retiradas | La abandonada queda inaccesible al marcarla y se elimina en **1 h** desde esa marca con limpieza sana. La retirada se excluye de nuevas lecturas al corte. Espera hasta que terminen lectores ya admitidos bajo un límite de **1 min** y se elimina en **1 h** desde su retiro. Las candidatas que no progresan durante **30 min** o agotan el corte se marcan abandonadas. Preferencias permanecen fuera de la limpieza. |
| Inbox y diario | **8 días** para metadatos mínimos de deduplicación. El payload del diario se purga en **24 h** cuando ninguna candidata lo necesita. La ventana solo se prolonga para una candidata comprobablemente activa durante el plazo global máximo de **2 h** desde su creación, después del cual se abandona. En replay, las PK de compra, revisiones de catálogo y la frontera de purga siguen protegiendo el efecto aunque no exista el registro de inbox. |

El limpiador opera en la base del dueño del derivado, en lotes de hasta **500 filas**, y registra antigüedad del pendiente y fallos. Durante una caída se mantiene la exclusión lógica, y se retoma la eliminación al volver dentro de los plazos operativos. Verificar TTL de logs y copias de seguridad antes de producción para que esas copias tengan una política de eliminación compatible. Evitar payloads históricos en logs.

### D-II-04 — Cache-Aside, frescura y degradación (OBS-008)

| Dato | Fuente autorizada y clave lógica | TTL inicial y motivo | Invalidación | Falla de Redis y límite |
| --- | --- | --- | --- | --- |
| Ranking propio | Proyección y perfil en Recommendations. `rc:<política>:rank:<generación>:<sujeto>:<épocaGlobal>:<épocaPerfil>:<minutoUTC>`. | **60 s** como techo, acotado por REV-II-001. | Preferencias, compra confirmada, revisión de catálogo, nueva política o reconstrucción. | Recomponer desde PostgreSQL propio dentro del presupuesto compartido de lecturas. |
| Candidatos públicos proyectados | Proyección de Catalog en Recommendations. `rc:<política>:candidates:<generación>:<épocaGlobal>`. | **120 s**, atributos públicos versionados. | Hecho de Catalog aplicado o cambio de generación. | Leer la proyección propia. El detalle público del Core conserva la comprobación vigente. |
| Popularidad agregada de catálogo | Proyección de compras en Recommendations. `rc:<política>:popularity:<generación>:<épocaGlobal>:<inicioCobertura>`. | **300 s**, tramos reutilizables dentro de la cobertura. | Compra aplicada, cambio de categoría o reconstrucción. | Leer agregados propios dentro del mismo presupuesto y componer la ventana en `t`. |

Preferencias se leen y escriben en su base propietaria, con lectura directa para retorno confirmado. Las tarjetas se componen desde catálogo y popularidad vigentes por la época global común. El ranking compilado en una recomposición usa una lectura coherente de proyecciones y perfil y su vencimiento es el menor entre su TTL y las dependencias que reutilice. Los tres TTL se parametrizan con validación positiva y techo de 300 s. El vencimiento absoluto se mide desde la lectura origen y no se amplía al copiar una entrada o reintentar. Los valores iniciales equilibran frescura y coste, pendientes de observar latencia y tasa de aciertos.

- **Ubicación.** Navegador conserva únicamente estado de vista de la sesión y ejecuta lecturas de red. Las respuestas privadas quedan fuera de CDN. Las cachés HTTP compartidas de catálogo quedan fuera del alcance para mantener una política única de frescura de II. El proceso coalesce solicitudes contemporáneas de una misma clave, sin almacenar respuestas entre ellas. Redis distribuye entradas únicamente en la red interna con permisos por prefijo y acceso restringido.
- **Invalidación verificable.** Cada actualización de proyección o perfil cambia su revisión en PostgreSQL y registra una invalidación durable en la misma transacción. Los hechos llegan por NATS a la proyección y de allí a la caché. El invalidante aplica máximos monotónicos para ámbitos global y de perfil. La revisión global avanza también al aplicar compras porque la popularidad afecta a todos. La clave de sujeto deriva de la identidad autenticada. Una acción atómica en Redis compara épocas y generación antes de repoblar o leer. Si una lectura anterior intenta escribir tras el avance, se descarta y se vuelve a leer dentro del presupuesto. Una invalidación antigua se ignora. El PUT confirmado devuelve la revisión persistida. Antes de cualquier acierto del ranking, una guarda de lectura de bajo coste verifica salud y las revisiones global y del sujeto en la base propia. Una discrepancia obliga a recomponer dentro del mismo permiso de lectura. La guarda preserva lectura tras escritura incluso cuando Redis no recibió la invalidación y el presupuesto incluye su coste.
- **Caída, reconexión y cotas.** El fallback usa la proyección local conforme a REV-II-003. En el camino de una solicitud hay **0 lecturas a Catalog o Ticketing**. Al reconectar Redis se gira el espacio de caché y se comprueba que las invalidaciones persistidas alcancen el último corte antes de habilitar aciertos.
- **Integridad.** Los resultados son orientativos, incluso durante el intervalo previo a una invalidación. El asistente de compra utiliza la API del Core y Ticketing conserva las guardas y el reloj de PostgreSQL. La verificación RNF-018 puede sembrar un dato de disponibilidad antiguo como fixture, sin introducir esa caché en producción.

#### REV-II-002 — Métricas de caché y SQL

| Métrica | Unidad y punto de observación |
| --- | --- |
| `redis_lookups_total{tipo,resultado}` | Un acceso lógico por tipo (ranking, candidatos o popularidad). Resultado: acierto utilizable, fallo de clave, vencido/inválido, error o bypass. El bypass se registra aparte al calcular `aciertos/(aciertos+fallos+inválidos)`. Errores y bypass se publican por separado. |
| `rank_recompositions_total{motivo,resultado}` | Un cálculo efectivamente iniciado, incluso si se descarta. Las solicitudes que comparten cálculo se cuentan aparte y no incrementan recomposiciones. |
| `projection_guard_reads_total{resultado}` | Una lectura de guarda enviada de cada unidad de lectura. Un acierto Redis de ranking sigue requiriendo guarda. |
| `projection_admissions_total{resultado}` y `projection_in_flight` | Permisos concedidos o denegados y permisos de ejecución ocupados, agregados para todas las instancias. Se distingue solicitado, concedido, denegado y concedido sin ejecución. |
| `projection_sql_statements_total{clase,resultado}` | Sentencias SQL realmente enviadas y su resultado, en clases de control, guarda, datos y limpieza. Cuenta fallos de ejecución y se coteja con estadísticas del servidor en la prueba. `BEGIN`, `COMMIT` y `ROLLBACK` cuentan en control. Una solicitud puede consumir varias sentencias. |

Publicar latencia por clase y origen y comprobar que los contadores se corresponden con la ejecución real. Excluir identificadores de usuario, compra, snapshot y clave de caché de las etiquetas. Un acierto puede consumir guarda y control SQL sin recomponer. Una admisión perdida tras el commit puede consumir control sin ejecutar la guarda. Tratar un error de Redis como indisponibilidad de caché, no como recomposición exitosa.

#### REV-II-003 — Admisión y exclusión de cuota entre instancias

- **Presupuesto central y durable.** PostgreSQL de Recommendations mantiene **40 admisiones en cualquier ventana móvil de 1 s y 8 permisos en ejecución** en todo el despliegue. Configurar cuatro carriles lógicos de **10 admisiones/s y 2 permisos**, con preferencia por capacidad disponible. Una única transacción serializa la concesión, comprueba la ventana global y del carril con su reloj y registra un recibo de un solo uso antes de ejecutar lecturas. El carril se elige en ese registro y ninguna instancia recibe una cuota propia. El recibo ya consumido no se reintegra al fallar, reiniciar o perder la respuesta. El registro conserva una marca temporal no regresiva y los recibos del intervalo necesario. Ante pérdida de durabilidad, failover sin certeza o reloj no confiable se suspende la admisión hasta verificar continuidad. Redis queda fuera de la coordinación de cupos.
- **Permiso exclusivo de ejecución.** La sesión física que ejecutará la lectura reclama con exclusión en PostgreSQL uno de los dos permisos numerados del carril. El registro de admisión exige esa misma sesión y asocia el recibo al permiso. La sesión conserva la exclusión hasta acabar guarda y datos, incluidos cancelación o rollback. Un sustituto reclama un permiso libre bajo las mismas reglas y no reutiliza un recibo previo. El permiso ocupado nunca se libera por tiempo de arrendamiento del proceso. Si el proceso desaparece, el servidor libera la exclusión al cerrar su sesión, después de terminar su trabajo. Un recibo confirmado sin ejecución consume tasa pero no autoriza ejecutar de nuevo. El rol de conexiones dedicado al recorrido tiene tope de ocho conexiones físicas en PostgreSQL, compartidas entre todas las réplicas antiguas y nuevas. Los pools esperan un plazo corto y devuelven `503` al perder la admisión, sin bucles de reintento ni elevación del límite por reemplazo.
- **SQL efectivo.** Cada permiso permite una guarda y a lo sumo una consulta de datos consolidada a Recommendations, para una recomposición si hace falta. El trabajo de lectura dispone de **300 ms de tiempo total en SQL** por unidad. Sentencias de admisión, exclusión y demarcación se contabilizan fuera de ese máximo de dos consultas de negocio y tienen su propio pool acotado y timeout. Nunca hay más de ocho consultas de negocio simultáneas de este recorrido. En una muestra, las sentencias efectivas se atribuyen a recibos concretos y pueden caer después de la ventana en la que se admitió la solicitud. La tasa de admisión no equivale a una tasa de sentencias SQL. Incluir los intentos de control denegados al medir el costo total del origen.

## Risks / Trade-offs

| Riesgo | Tratamiento y evidencia requerida |
| --- | --- |
| Pérdida por retención o exportaciones concurrentes | OBS-007, prueba desde vacío con compras antiguas, corte con transacciones concurrentes, interrupción, replay, repetición y reconciliación. |
| Resurrección de valores o caída de Redis | OBS-008, pruebas Redis real con intercalado controlado, invalidaciones fuera de orden, reinicio, TTL y concurrencia por debajo y por encima de todas las cuotas. |
| Fan-out por popularidad y guarda PostgreSQL | La época global invalida muchos rankings. Medir hit rate y coste de la guarda. Coalescer las recomposiciones locales, observar límites antes de subir cuotas. |
| Acceso a historial ajeno y saturación de propietarios | Exportación service-to-service con alcance y auditoría. Revisar contrato, snapshot, campos, límites y limpieza de temporales, con pruebas de aislamiento y recursos. |
| Intermitencias del Core | Mantener como antecedentes el 504 histórico de compra GENERAL y la intermitencia observada de Chromium. Registrar cualquier recurrencia y su clasificación sin modificar el Core por este diseño. [I-017](../../../../docs/bitacora/I-017.md). |

**Para revisión humana.** Ratificar la política de ranking y caché como parámetros de la primera versión. Revisar de forma expresa los nuevos contratos internos de snapshot y control de salud por el alcance de lectura histórica y la exposición de identificadores. Las garantías de compra y propiedad permanecen en el Core.
