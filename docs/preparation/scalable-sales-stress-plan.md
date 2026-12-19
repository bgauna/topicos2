# Plan experimental de escalabilidad — I-038 / 6.1

**Estado:** propuesta para ratificación de Briant + Fernando. Change `scalable-sales`, tarea 6.1 abierta, OpenSpec 21/26. Relevamiento 19/12/2026 ART. Base integrada `8e103bdfdb567ed1ab2baeba73dec40a20c06f5c`.

## 1. Alcance

La [consigna académica](../sources/trabajo-final-topicos-ii-2026.pdf), p. 3, incluye stress test en Etapa III. Este plan desarrolla RNF-012, RNF-019, DF-009, AMB-010, CA-RNF-012-01, CA-RNF-019-01 y DEV-008, conforme a [D-III-07 y D-III-06](../../openspec/changes/scalable-sales/design.md#d-iii-07--capacidad-y-plan-previo-con-k6), al [delta de verificación](../../openspec/changes/scalable-sales/specs/scalable-sales-verification/spec.md), [REV-III-008](../../openspec/changes/scalable-sales/tasks.md#seguimiento-de-devoluciones-i-032), [ADR-011](../architecture/adr/ADR-011.md) e [I-037](../bitacora/I-037.md). Se preservan garantías transaccionales, fronteras, presupuestos y políticas vigentes. Preparar fixture, scripts e inyección corresponde a 6.2. Ejecutar series a 6.3. I-038 solo realizó diagnóstico y una verificación de conectividad.

## 2. Inventario efectivamente observado

Observaciones locales, con bytes físicos convertidos a GiB (2^30 bytes). CPU y RAM libre corresponden a una muestra puntual.

| Recurso | Observado | Referencia D-III-07 y viabilidad |
| --- | --- | --- |
| SO y arquitectura | Windows 11 Home Single Language 64 bits, 10.0.26300 build 26300, WSL 2.4.13.0, kernel 5.15.167.4-microsoft-standard-WSL2, Docker Linux x86_64 | Referencia Linux amd64 dedicada, la máquina disponible es virtualizada y compartida |
| CPU | Intel Core i5-10210U, 4 núcleos físicos/8 lógicos, 51 % de carga en muestra, Docker ve 8 CPU | 8 vCPU SUT + 4 vCPU generador separado. No se comprobó reserva ni generador separado |
| RAM host | 16.928.935.936 bytes (15,77 GiB), 3.136.828 KiB libres (2,99 GiB) | Referencia SUT 16 GiB y generador independiente 8 GiB, insuficiente compartiendo host |
| RAM Docker | 8.206.180.352 bytes (7,64 GiB) | Insuficiente frente a los 13 GiB de límites SUT propuestos dentro de 16 GiB disponibles |
| Disco | C: 17.572.556.800 bytes libres en última muestra (16,37 GiB), VHDX Docker bajo C: de 15.195.963.392 bytes. D: 278.393.942.016 bytes libres (259,27 GiB) | SUT requiere 40 GiB libres efectivos de almacenamiento. D: dispone de espacio para artefactos, sin acreditar almacenamiento Docker |
| Docker | Desktop 4.101.0, Engine/cliente 29.10.1, Compose v5.8.1, contexto desktop-linux, overlayfs y cgroup v1 | Motor accesible, límites de recursos por servicio pendientes de aplicar/verificar |
| Recursos Docker | 146 contenedores, ninguno activo antes y después de diagnósticos, 111 imágenes, 102 volúmenes (44 asociados), 40 redes incluidas las tres predeterminadas. `docker system df`: imágenes 2,218 GB, volúmenes 1,655 GB, cache build 1,701 GB | Proyectos aislados restaurables. I-037 observó agotamiento de subredes. Se conservaron recursos existentes |
| Red | Wi-Fi activo, enlace negociado 2,4 Gbps, adaptador WSL virtual 10 Gbps, Ethernet desconectado. HTTP local verificado | LinkSpeed no mide ancho de banda efectivo, dirección y disponibilidad de generador independiente sin confirmar |
| Reloj | ART, `w32tm /query /status` devolvió 0x80070426, servicio no iniciado. Muestra UTC host antes 1797651045791, contenedor 1797651045961, host después 1797651045989 ms, intervalo 198 ms | Coherencia puntual local dentro del intervalo, sincronización entre dos hosts no acreditada |
| Herramientas | Node v24.22.3, npm 11.5.1. k6 al inicio ausente de PATH, binario portátil oficial comprobado, v2.4.0 (commit dd9395906d, Go 1.26.11, Windows/amd64) | Pinnear k6 y Node en generador Linux dedicado, herramienta local funcional, referencia remota pendiente |

Fuentes de diagnóstico: `Get-CimInstance` (SO, CPU, memoria, discos), `Get-PSDrive`, `Get-NetAdapter`, `wsl --version`, `docker version`, `docker desktop version`, `docker compose version`, `docker context show`, `docker info`, `docker ps`, `docker image ls`, `docker network ls`, `docker system df`, `Get-Command k6`, `w32tm /query /status`. No se quitaron redes, volúmenes ni contenedores anteriores.

### 2.1. Recursos y límites de servicios

Los tres comandos `docker run --rm --network none --pull never --entrypoint ... imagen@digest --version` aprobaron. No iniciaron servicios comerciales ni montaron datos. Se cotejaron [Compose](../../infra/compose.yaml), [Core](../../infra/core.compose.yaml), [Recommendations](../../infra/recommendations.compose.yaml) y el código de configuración.

| Componente | Versión / digest y configuración vigente |
| --- | --- |
| PostgreSQL | 17.12 Debian bookworm, `sha256:1eff563f6c868b9b433566e9f3cf6e5c79fbd3b95bf70ec7277d376cdbfc50d7`. Un motor, bases propietarias. Verificar `SHOW max_connections`, disco y permisos del piloto |
| NATS/JetStream | 2.14.10 alpine, `sha256:311da47e2f31c26e99c623cd78d486a1e8ab039c49b32652770bb91a4f70512e`. MASS_SALE_WORK separado, file storage, 256 MiB, retención 24 h, deduplicación 120 s, una réplica, ACK explícito, ack_wait 10 s, max_ack_pending 64, max_deliver 5 |
| Redis | 8.4.0 alpine, `sha256:e9a8794f6d9d48751f76eeff9b8402405e208d043b35602a33ea415e7cff347c`. Recommendations maxmemory 96 MB y noeviction, interno y sin autoridad transaccional |
| Gateway | Base Node 24.22.3, `sha256:873f586f3794f52281bd039bf02c048a0be08fde619338f9941bad1eb6b34530`, HTTP global 3.000 ms, conexión 300, lectura 800. Puerto loopback actual, el ensayo separado requiere acceso privado al Gateway |
| Waiting Room | Pool admisión 4, SSE 1, LISTEN 1, rol runtime CONNECTION LIMIT 12 entre dos réplicas. SSE 400 global/200 por instancia/250 por evento/2 por Cliente-evento/4 por Cliente, lease 30 s, renovación 10 s, heartbeat 15 s |
| Ticketing | Pool runtime 8, snapshot 1, dos consumidores, publicador y reparador en proceso actual. Guarda 300 ms, SQL 700 ms, 256 trabajos pendientes/evento, 24 permisos/evento y 90 s de vigencia |
| Identity | Pool 8, JWT 900 s, autorización fresca. Límite SSE 80 consultas Identity/s en 20 apertura, 40 periódicas y 20 emisión, separado de flujos ordinarios |
| Catalog | Runtime 8, snapshot 1, datos propietarios |
| Recommendations | Runtime 8, ranking 8 con límite del rol rank de 8, proyecciones y caché preservadas |
| Web | Vue/Vite compilado, puerto loopback, verificado en CI del Bloque 5 |

Cotas teóricas de pools: 48 conexiones con una instancia de Waiting Room (8+9+9+16+6), 54 con dos. Añadir administración, migración fuera de meseta, observador y conexiones del harness si se aprueban. No equivale al máximo configurado del motor. No se inició el stack comercial en I-038. Confirmar versión/digest de cada imagen reconstruida desde SHA integrado y límites efectivos antes del humo. Compose actual no fija CPU/RAM por servicio.

### 2.2. Herramienta y conectividad

Se consultó la [instalación oficial](https://grafana.com/docs/k6/latest/set-up/install-k6/) y [release v2.4.0](https://github.com/grafana/k6/releases/tag/v2.4.0). Se extrajo el binario portable en `D:/ticketera-i038-tools/k6-v2.4.0`, sin modificar PATH ni dependencias. ZIP Windows verificado SHA-256 `aaa90b3afc336faf90172c7addf45c4f41305f6f188e3d564f79466e80ac68e3`. Tar Linux amd64 propuesto, checksum publicado `5a5ecf23529ccf93135bc7e5b0c1cd5126ecf5f2672e22eed1556a0ab74abb87`, verificar al aprovisionar Linux.

Contenedor propio de diagnóstico Node con HTTP estático, puerto efímero en 127.0.0.1, sin volúmenes y red bridge existente. Intentos iniciales Invoke-WebRequest terminaron prematuramente. Se comprobó 200 dentro del contenedor y 200 con curl desde host. k6 ejecutó una sola iteración, un VU, un GET y check 1/1 satisfactorio (código 0; 2,27 ms en esa única solicitud). Cada contenedor temporal propio se retiró al detenerse. No se modificaron redes ni volúmenes. Evidencia de conectividad, sin inferencia de rendimiento.

## 3. Infraestructura propuesta

**Referencia A**: dos hosts dedicados Linux amd64. SUT 8 vCPU, 16 GiB RAM, ≥40 GiB libres físicos para PostgreSQL/NATS y reportes. Generador 4 vCPU, 8 GiB RAM y propuesta ≥20 GiB para reportes. Node 24.22.3, k6 2.4.0 y Docker/Compose documentados. Fijar imágenes/digests, SO, CPU, cgroup, almacenamiento, red y ausencia de otras cargas. Conexión privada del generador al Gateway, puertos internos no expuestos. Relojes comprobados pre/post (chrony/NTP). Propuesta incertidumbre interhost ≤50 ms para commit→SSE o instrumento de reloj común. Sin evidencia temporal suficiente, latencia interhost inconclusa.

| Servicio | vCPU | RAM GiB | Distribución propuesta |
| --- | ---: | ---: | --- |
| PostgreSQL | 3 | 4 | Motor propietario compartido según arquitectura |
| JetStream | 1 | 1,5 | Streams persistentes |
| Redis | 0,25 | 0,5 | Caché limitada |
| Gateway | 0,5 | 0,75 | Una instancia en perfiles comerciales, dos reparten total en SSE-400 si se ratifica |
| Waiting Room | 0,5 | 0,75 | Misma distribución |
| Ticketing + dos consumidores | 1,5 | 2,5 | Total conjunto conservado en recuperación |
| Identity | 0,5 | 1,25 | Parte de «demás servicios» |
| Catalog | 0,35 | 0,75 | Ídem |
| Recommendations | 0,30 | 0,75 | Ídem |
| Web | 0,10 | 0,25 | Ídem |
| **Total** | **8** | **13** | 3 GiB restantes para SO/Docker/observación, CPU máximos asignados, medir throttling |

La división de demás servicios es propuesta de detalle. Los totales de D-III-07 se conservan. Preparar overlay de ensayo en 6.2 después de ratificación, comprobar recursos con inspect (campos selectivos), procesos, pools y health. No modificar límites globales Docker/WSL ni exponer bases/broker. El Gateway loopback se adapta exclusivamente en overlay de ensayo privado con firewall autorizado.

**Alternativa B**, si faltan dos hosts físicos: dos VMs Linux en host exclusivo de al menos 16 vCPU reservables y 32 GiB físicos, sin overcommit, disco físico libre ≥40 y ≥20 GiB por VM. Cuotas A. Registrar recursos compartidos, CPU steal, NIC, IO y aislamiento. Su uso como evidencia académica definitiva requiere aceptación expresa y verificación real.

**Alternativa C local**: Windows/WSL compartido, sin equivalencia a A. Si se autoriza solo exploración, propuesta humo 2/s, 10 VUs/10 SSE, 1 min de preparación + 2 min, fixture diferenciado reducido (300 Clientes, 100 eventos, 200 compras históricas, dos calientes de 100 unidades y control 30). Etiquetar como exploratorio. Umbrales/fixture oficiales siguen íntegros. No se ejecutó esa carga. El equipo debe decidir si se limita C a conectividad o autoriza ese humo diferenciado más adelante.

## 4. Fixture y metodología de generación

Semilla 2026 y manifiesto UTC. Propuesta de composición de 30.000 Clientes sintéticos más 1 Admin y 10 Event Owners; 10.000 eventos totales incluyendo los dos calientes (numerado 3.000 asientos habilitados y GENERAL 3.000 unidades libres) y control convencional 300 unidades. Los 9.997 de fondo sostienen 20.000 compras históricas, una entrada por compra, sin consumir calientes/control. Precio fixture propuesto ARS 100,00, fechas elegibles futuras (≥7 días para casos de devolución) y categorías/UUID reproducibles. Una unidad por reserva en perfiles comerciales. Generar con APIs/utilidades propietarias que respeten constraints, migraciones, importes, hechos y proyecciones. Restituir mismo dataset y estado JetStream/Recommendations por repetición en un proyecto propio aislado; Redis estado inicial definido, calentamiento prescrito. Cotejar conteos, relaciones, versiones, inventario, histórico, checksums SHA-256 canónicos, semilla, identificadores de control y recursos. No eliminar recursos ajenos.

Población registrada ≠ VUs simultáneos. JWT se preparan fuera de meseta, con expiración 900 s. Para evitar que la autenticación bcrypt masiva consuma toda la ventana, se propone herramienta exclusiva de fixture dentro de Identity que emita sesiones sintéticas con el emisor vigente y auth_version real, clave confinada, sin endpoint nuevo. Validar muestra de login real. Alternativa, emisión/login previo por cohortes si se acredita vigencia suficiente. Ratificar método. Estados y auth vigente se vuelven a comprobar por APIs reales durante medición. Confirmar token válido hasta última acción/drenaje. No almacenar credenciales en reportes.

Modelo abierto k6, [constant arrival rate](https://grafana.com/docs/k6/latest/using-k6/scenarios/executors/constant-arrival-rate/), [ramping arrival rate](https://grafana.com/docs/k6/latest/using-k6/scenarios/executors/ramping-arrival-rate/) y [dropped iterations](https://grafana.com/docs/k6/latest/using-k6/scenarios/concepts/dropped-iterations/). `timeUnit=2s` representa 11 iteraciones/2 s y 5/2 s exactamente. Iteración de ingreso independiente de espera/decisión. Proponer coordinador ligero de actor en generador, seguimiento HTTP en ejecutores k6, Node dedicado a observación SSE y transferencia de revisiones al coordinador. Fijar reparto VU y límite combinado en 6.2. Registrar deuda del coordinador y llamadas por tipo. Para actores sin SSE, consulta propia cada 2 s con desfase determinista (propuesta a ratificar). Con 1.000 posiciones pico y 200 SSE, hasta 800 actores consultados podrían aportar hasta 400 lecturas/s además de 120 ingresos/s. Esta carga auxiliar se cuenta y debe comprobarse localización y capacidad del generador, sin asumir que el SUT puede sostenerla. SSE indica máximo simultáneo de observación. Registrar ocupación real, sin fabricar entradas ni prolongar turnos para llenar canales.

## 5. Perfiles propuestos para ratificación

Mantener 500 plazas/evento, 24 permisos/evento y TTL 90 s. Identidades 50/50. Selección 2 s tras obtener/observar turno, pago 1 s tras reserva, 3 s adicionales estimados de entrega, procesamiento y acuse. Abandono a 2 s y expiración sin selección. Probar los tiempos reales. Hipótesis no garantizadas.

| Perfil | Duración, carga y destinatarios | VUs, SSE, drenaje | Criterio particular |
| --- | --- | --- | --- |
| Humo | 1 min preparar + 2 min a 2/s = 240 ingresos | 10 VUs / hasta 10 SSE | Validación de fixture y reporte, fuera de serie definitiva |
| Estable | 2 min 2/s + 4 min 5,5/s = 1.560 ingresos, meseta 1.320, 80/20 compra/abandono | 150 inicial/400 máximo, hasta 80 SSE, drenaje 120 s | ≥8 trabajos útiles/s y resultado durable o rechazo esperado en ≥95 % cohorte compradora prescrita |
| Interacción/expiración | 2 min 1/s + 5 min 2,5/s = 870, 70/20/10 compra/abandono/vencimiento, cabecera sin selección por evento al segundo 60 de meseta | Propuesta 150 inicial/400 máximo, 80 SSE, 180 s | Cotas desde vencimiento, avance sin adelantamiento y censura. Sin piso 8 |
| Pico | 2 min rampa 20→80/s + 2 min 120/s = 20.400 ingresos | Propuesta 900 inicial/máximo, hasta 200 SSE, 300 s | 429 por capacidad agotada comprobada y otro evento progresa. Si no fuerza saturación, variante 80 plazas/4 permisos y mantener tasa, pico inconcluso para saturación |
| Recuperación | 2 min 2/s + 5 min 5,5/s = 1.890 por variante, detener consumidor t=120 s de meseta, relanzar t=140 s | Propuesta 150/400, 80 SSE, 180 s | Tres variantes: testigo, corte antes commit y después commit antes ACK, reanudación ≤30 s y mismo ID, otro evento progresa |
| Última unidad | Un asiento libre y una unidad GENERAL. 50 Clientes/modo en cohortes 24+24+2, barreras observables | Propuesta 48 VUs simultáneos máximo si coinciden ambos modos, ≤24 permisos/modo, corte 180 s propuesto | Control, expiración concurrente y devolución concurrente, un efecto por unidad libre o repuesta |
| Coexistencia | 2 min preparación, 3 min 5,5/s masivo y 2 solicitudes/s convencionales, cambio de modo control al s90 con reserva vigente (990 masivas y 360 control) | Propuesta 150/400, 80 SSE, 180 s drenaje propuesto | Reserva convencional vigente conserva resultado, nuevas incompatibles cercadas y clasificadas por estado |

Los VUs iniciales en perfiles con solo máximo indicado, drenajes de última unidad y coexistencia y cadencia de seguimiento son propuestas de detalle. No cambiar tasas, objetivos ni capacidad ratificada después de medir. Cálculo: E[T] estable 0,8×6+0,2×2=5,2 s, ocupación esperada 2,75×5,2=14,3 de 24, oferta útil 8,8 trabajos/s. Con expiración E[T]=0,7×6+0,2×2+0,1×90=13,6 s, techo 48/13,6≈3,53 turnos/s y 4,94 trabajos útiles/s sin bloqueo FIFO. Oferta a 2,5 ingresos/s de 3,5 útiles/s. La población 30.000 cubre 20.400 ingresos de pico sin repetir identidades. Ninguna cuenta acredita capacidad física, ni tasas simultáneas o 200 SSE en el entorno local.

### Matriz de viabilidad de los parámetros

| Parámetro | Cotejo previo | Estado en entorno disponible |
| --- | --- | --- |
| 30.000 Clientes y sesiones | Pico requiere 20.400 ingresos únicos, se necesita fixture autenticada y expiración controlada antes de meseta. | Sin fixture ni medición inicial de coste de bcrypt/emisión, no acreditado. |
| 10.000 eventos / 20.000 compras | Volumen dentro del plan, I-037 verificó otras pruebas de integración y exportación de II, no este dataset exacto. | Almacenamiento Docker C: y RAM por debajo de referencia, sin restauración comprobada. |
| Dos calientes 3.000 unidades y control 300 | 3.000 asientos o cupos por evento, en coexistencia se programan 180 solicitudes convencionales antes del cambio y otras 180 después, con guardas de modo. | Modelos y pruebas previas disponibles, fixture completa pendiente. |
| Humo, estable y expiración | Tasa nominal coherente con el modelo de permisos y ocupación, los resultados comerciales dependen del SUT. | k6 disponible, una conectividad confirmada, sin ensayo de estos perfiles. |
| Pico 120/s y recuperación | Ingresos previstos, 900 VUs y hasta 200 SSE, las consultas de seguimiento incrementan carga real. | CPU y memoria compartidas insuficientes para acreditar generación separada, harness de corte de consumidor pendiente. |
| Última unidad / coexistencia | Barreras y guardas existentes, requiere fixture de una unidad y control de transición. | Pendiente de preparación en 6.2 y ejecución en 6.3. |
| 200 SSE de observación, 400 dedicados | 200 dentro de cuotas, capacidad 400 necesita dos réplicas por servicio y distribución verificable. | Ensayos dirigidos previos, sin acreditación de 400 sockets sostenidos ni RSS bajo carga. |
| Umbrales y tres repeticiones | Fórmulas/umbrales definidos por D-III-07, tiempo, disco, generador y restituibilidad deben verificarse antes de correr. | Referencia A/B no disponible como evidencia efectiva, ninguna serie ejecutada. |

**Recuperación:** Ticketing actual arranca ambos consumidores, HTTP, reparador y publicador en el mismo proceso. El stop cooperativo de un consumidor no prueba corte abrupto antes de commit ni pérdida de ACK. Proponer harness de 6.2 con barrera verificable sobre trabajo identificado y control de un consumidor mediante abstracciones existentes, segundo consumidor y HTTP activos. Si se requiere aislamiento en procesos, conservar recursos y pools presupuestados y revisar modificación material. Detener todo Ticketing constituiría otra variante. Verificar COMMIT/ACK real. Ausencia de perturbación invalida la corrida. No implementar el harness ahora.

**Saturación dirigida:** la API configura plazas, pero los 24 permisos de Ticketing están fijados por código. La variante de cuatro permisos requiere configuración experimental aislada o harness que preserve guardas y acredite el límite de cuatro. Concretarlo y aprobarlo antes de 6.2, conservando el valor comercial ordinario de 24. Con 500 posiciones y 1,25 terminales/s, el vaciado sin nuevos ingresos tarda cerca de 400 s. El drenaje pico de 300 s puede dejar observaciones censuradas. Registrar pendientes al corte y conciliación fuera de ventana sin liberar compromisos forzosamente.

### 5.1. Propuesta complementaria SSE-400 y RSS

Los perfiles comerciales mantienen máximo de observación SSE 200. Para comprobar 400 canales globales y RSS se propone una serie dirigida separada a ratificar: dos Gateway y dos Waiting Room, 0,25 vCPU y 384 MiB por réplica (totales anteriores), dos eventos con 200 canales de Clientes distintos cada uno, 1 canal/Cliente, ≥144 posiciones previas de espera legítima por evento sin selección para mantener la cohorte medida, cupo 500/24 permisos/90 s. Abrir a 16/s por 25 s, meseta 180 s (dentro de sesión 5 min), intento adicional tras estabilizar cuota para verificar 429 global, drenaje 60 s. Acreditar distribución 200/instancia y 400 leases durante la meseta mediante `instance_id`/`gateway_id`, no inducir posiciones falsas. Usar rutas privadas, cohortes y JWT suficientes. Registrar toda pérdida de canal y recuperación, no sustituir conexiones reales por leases sembrados.

Medir baseline 60 s, RSS y memoria cgroup cada segundo, delta por canal, máximo y tras drenaje. Propuesta criterio nuevo sujeto a conformidad: RSS máximo por réplica ≤384 MiB, límite cgroup respetado, sin OOM ni crecimiento continuo tras drenaje. Buffers aplicación 16 KiB por canal/salto (6,25 MiB agregados por servicio con 400 canales) y transporte de 32 KiB/canal (12,5 MiB agregados) de D-III-06. Estos presupuestos no representan por sí solos el RSS total. Aplicar SSE p95/p99 del diseño y cierre/recuperación de cupo ≤35 s en régimen sano, exclusividad por identidad y sin fuga. Tres repeticiones si se autoriza. Separar ensayo de capacidad SSE de carga comercial, sin inferir uno del otro.

## 6. Métricas, umbrales y validez

| Magnitud | Fórmula y umbral D-III-07 |
| --- | --- |
| Oferta, efectiva, deuda | Iteraciones planificadas/s e iniciadas/s, dropped/(iniciadas+dropped) ≤1 %, por fase y total |
| HTTP ingreso/consulta estable | p95/p99 ≤300/800 ms, errores inesperados <1 % |
| HTTP ingreso/consulta pico | p95/p99 ≤500/1.200 ms, inesperados <2 % |
| Trabajo estable | recepción→terminal p95/p99 ≤5/15 s, espera turno ≤30/60 s, ≥8 trabajos útiles/s |
| SSE | aceptación p95/p99 ≤700/1.500 ms, commit→visible ≤2/5 s, heartbeat 15 s, revocación/no verificable ≤15 s, JWT sin gracia, drenaje lento ≤5 s |
| Recuperación | ≤30 s desde relanzamiento y drenaje prescrito, mismo ID y avance independiente |
| Saturación/integridad | 429 clasificado por cuota/capacidad efectivamente agotada, longitud máxima por diario y muestreo 1 s, cero violaciones de inventario, orden, unicidad, outbox, restitución |
| Generador | CPU media ≤80 %, sin OOM/swap y deuda ≤1 %, observar VUs, CPU/RSS, red, coordinador y recursos del SUT |

Percentiles por rango más próximo (x[ceil(p×n)] en orden ascendente, base 1). Tamaño de muestra, ruta, resultado y perfil. No promediar percentiles de repeticiones. Latencias monotónicas y timestamps del mismo propietario (admisión→turno, recepción→terminal, vencimiento→cursor). Commit→SSE con reloj común o cota conservadora de error de sincronización. Útiles/s = reservas y compras exitosas únicas confirmadas en meseta/segundos de meseta, compras/s e intentos resueltos separados. Errores inesperados = 5xx, timeout, red y fuera del catálogo/solicitudes emitidas. 429 por código y denominador de ingresos o ruta, injustificado suma errores. Reportar perturbaciones por franja y global. Cohorte admitida en meseta, percentiles condicionados al turno, fracciones de abandono/cancelación/vencimiento y censura a derecha en corte. 95 % de cohorte compradora en estable con resultado durable/rechazo esperado. Contrastar resultados y diarios de propietarios (capacidad, inventario held/sold, compras/tickets únicos, expiración/devolución, precios, prefijos y generación, idempotencia y outbox) y proyecciones. Sin inferir efecto de status HTTP. Preservar presupuestos HTTP 3.000/300/800 ms, guarda 300 ms y SQL 700 ms, SQL SSE 150 ms y reintentos/jitter aprobados.

Validez: fixture, reloj, límites, digests, inyección efectiva y reportes concordantes, deuda y generador dentro de umbrales. Una válida es satisfactoria si cumple todo e integridad. Fallida si incumple alguno. Inconclusa ante generador saturado, perturbación ausente, desajuste o evidencia incompleta. Violación de integridad bloquea incluso si rendimiento inconcluso. Tres repeticiones independientes válidas y satisfactorias por perfil y variante crítica. Preservar fallidas e inconclusas y repetir inconclusas sin cambiar parámetros. Nuevo perfil requiere ratificación y nueva serie. Propuesta mínima 30 corridas (estable 3, interacción 3, pico 3, recuperación 9, última unidad 9, coexistencia 3), más variante dirigida pico 3 si necesaria y SSE-400 3 si aprobado. Humo excluido. Ninguna ejecutada.

## 7. REV-III-008 y reproducibilidad

Fixture específica GENERAL 3.000 tickets activos vendidos. Propuesta capacidad 3.500, 50 HELD vigentes, 450 libres, zona de control equivalente y elegibilidad de devolución ≥24 h. Restaurar misma fixture/checksum antes de cada muestra. Dos estratos (sin competencia y con devolución y reserva concurrentes en la misma zona) y control. Propuesta 100 muestras por estrato/rep (tres repeticiones), ratificar coste de restauración y n previamente. Barreras observables, mismas guardas y restricciones.

Capturar `EXPLAIN (ANALYZE, BUFFERS)` de sentencias reales de guarda de zona y conteos de activos/inconsistencias, con mismos parámetros bajo guarda y transacción descartable. Registrar versión PostgreSQL, cardinalidad, filtros, escaneos, tiempos de planificación/ejecución, buffers hits/reads/bloques temporales. Cronometrar intento→adquisición, inicio→fin del conteo y tenencia hasta commit/rollback, correlacionar `pg_stat_activity.wait_event_type`, `wait_event`, `pg_blocking_pids` con identificador de muestra sin SQL sensible. Reportar n, p50/p95/p99, máximos, tiempos agotados y resultados, cotejar sold_count, tickets activos y efectos únicos al cierre. Presupuesto vigente sin ampliación. Restaurar antes de la siguiente muestra. Implementación y medición corresponden a 6.2–6.3.

Por SHA/run/perfil/variante/repetición, guardar fuera de CI manifiesto canónico y checksum (base, árbol, recursos, configuración, imágenes/versiones, semilla, ancla UTC, verificación de reloj, tasas/VU, datos/conteos), comandos y códigos de salida, resumen/series k6 y SSE, CPU/RAM/RSS/red/IO, evento de inyección, logs sanitizados, planes y conciliación de integridad. Conservar corridas fallidas e inconclusas. Evidencias seleccionadas, reportes reproducibles y hash en docs/evidence al cierre 6.5. Crudos grandes con ubicación duradera y hash. Solo datos sintéticos, identificadores opacos, sin .env, credenciales, tokens ni dumps privados.

## 8. Decisiones para ratificación humana

| Decisión | Propuesta / diferencia pendiente |
| --- | --- |
| Infraestructura oficial | A dos hosts Linux dedicados, confirmar acceso y recursos. B requiere aceptación explícita de alternativa. C limitada a diagnóstico o exploración diferenciada. No se dispone de A/B comprobados |
| Recursos, relojes, herramientas | Reparto propuesto de resto de servicios, límites, k6 2.4.0 y sincronización ≤50 ms o instrumento común. Verificar en recursos efectivos antes del humo |
| Fixture | 30.000 Clientes más actores auxiliares, distribución 10.000/20.000, método de emisión Identity de fixture, semilla, checksums e invariantes |
| Perfiles | Tasas/umbrales D-III-07 conservados, VUs iniciales/seguimiento/drenajes propuestos, variantes y carga auxiliar explícita. Validar el mecanismo aislado de 4 permisos de saturación conservando el límite ordinario de 24 |
| Recuperación | Aprobar harness con consumidor identificado y corte verificado antes de commit/después de commit antes ACK, revisar aislamiento de procesos si necesario |
| SSE-400 y RSS | Serie adicional separada, tres repeticiones, dos réplicas por servicio con límites repartidos, baseline, criterios RSS/400 canales propuestos. Máximo comercial 200 conservado |
| REV-III-008 | Ratificar capacidad/HELD/control, 100 muestras por estrato por repetición, costo de restauración y medición de guardas |
| Serie académica | Tres repeticiones, criterios de validez/éxito, preservación de resultados, exclusión humo. No alterar objetivos por máquina insuficiente |

La infraestructura oficial aún necesita confirmación y diagnóstico efectivo. La conformidad de I-038 no completa 6.1 hasta que Briant + Fernando ratifiquen las condiciones y la serie. OpenSpec 21/26, tareas 6.2–6.5 pendientes.
