# I-041 — Evidencia de verificación mínima

Base funcional idéntica al HEAD aprobado de PR #34 `e8560065f913589ab787b0278ce403c01a09b2be`, integrada en `010a1debc907355b0c01ead3ba30886685802dca` con árbol común. La evidencia corresponde a verificaciones mínimas, no a 6.2 completada ni a serie definitiva de 6.3.

## Piloto D corregido

Proyecto propio `ticketera-i041-pilot-a`; redes internas y edge no solapadas 10.178.200.0/26 y 10.178.200.64/26. Se utiliza el [instrumento D](../I-040/pilot.mjs.txt), copiado a [instrumento corregido](pilot-corrected.mjs.txt) y [humo k6](smoke.js.txt). Correcciones: ruta y proyecto propios, consulta final de ticket con JOIN a purchase_line/purchase y filtro por event_id, aserciones adicionales de reserva, trabajos, diario, permiso, outbox, cola y entrada, tiempos de arranque y preparación. Se respetan las cuotas, TLS, guardas y presupuesto vigentes; ninguna mutación de aplicación.

Reproducción: copiar los textos con extensión original a D:/ticketera-i041-pilot, ajustar rutas absolutas si corresponde, generar las dos redes con nombre de proyecto nuevo y subredes libres al momento de ejecutar, verificar Node 24.22.3, k6 2.4.0, Docker Linux y espacio, y ejecutar desde raíz `node --check D:/ticketera-i041-pilot/pilot-corrected.mjs` y `node D:/ticketera-i041-pilot/pilot-corrected.mjs`. La creación de redes utiliza labels com.docker.compose.project y com.docker.compose.network y la core lleva --internal. No reutilizar un proyecto que ya tenga datos. Se preservaron recursos propios detenidos y ajenos intactos.

[Resultados piloto completo](pilot.json), salida proceso 0, 19:18:05–19:21:27 UTC. Arranque 86,467 s, preparación unitaria 7,747 s, antes de aplicar límites 6 CPU/5568 MiB. PostgreSQL, NATS y Redis respondieron, diez servicios en ejecución. Límites efectivos registrados en JSON.

| Verificación | Resultado |
| --- | --- |
| [k6 liveness](k6-liveness.json) | 11/11 checks, código 0, cero errores/dropped, 0,549 solicitudes/s, p95 20,491 ms y p99 22,307 ms |
| [k6 disponibilidad](k6-availability.json) | 11/11 checks, código 0, cero errores/dropped, 0,549 solicitudes/s, p95 210,685 ms y p99 297,442 ms |
| HTTP | Admisión 201 (73,65 ms), posición ajena 404 (33,65 ms), reserva 202 (201,26 ms), compra 202 (95,20 ms); ambos trabajos terminales |
| SSE | 200, apertura 80,828 ms; WAITING→OFFERING→TURNED→COMPLETED, marcas de 83,612, 766,884, 909,147 y 5893,409 ms desde apertura; no latencia commit→visible |
| Resultado propietario | 1|0|1 inventario GENERAL, una compra, un ticket ACTIVE, una reserva CONFIRMED, dos trabajos y diario SUCCEEDED, seq 1, permiso CONSUMED, outbox enviados 2, entrada COMPLETED y cola ocupación 0 |
| Tiempo comercial | 1968,838 ms cliente desde enviar reserva hasta terminal compra; dos trabajos en 20 s nominales (0,1/s) y una compra (0,05/s), muestra unitaria |
| Memoria y CPU | Durante k6 disponibilidad CPU host 56,17 % y 28,61 %, memoria libre 2,919 y 2,949 GB, k6 RSS 29,17–30,15 MB, Node RSS 69,26 MB |
| RSS basal y tras drenaje, PID 1 | Gateway 141.648→141.564 KiB; Waiting Room 132.972→135.348 KiB; Ticketing 169.816→121.416 KiB. Datos completos en JSON |
| Instrumentación | Muestreo puntual de Docker stats 2,14–3,01 s, red/IO por servicio, sonda reloj RTT 192–218 ms. Insuficiente para serie de 1 s y cota temporal ≤50 ms sin otra sonda |
| Cierre | Proyecto detenido por helper; aplicaciones 137 OOMKilled=false y dependencias 0. Cierre gracioso de aplicaciones no acreditado |

No repetir la compra para conciliar. Las consultas corregidas se ejecutaron dentro del propio instrumento y todas las aserciones resultaron verdaderas. El código 1 de I-040 se conserva históricamente. No se infieren resultados de capacidad pico ni p95/p99 comerciales representativos a partir de 11 solicitudes o una transacción.

## Preparación separada L1

Se eligió una preparación mediante API propietaria para preservar autorización, constraints, hechos, precios y proyecciones sin introducir atajos de escritura ajena. El [instrumento exploratorio de preparación](l1-prepare.mjs.txt) está separado del piloto de una venta y no inicia carga de caracterización. Usa semilla de etiquetas 2026, IDs asignados por propietarios, manifiesto de IDs reales y respaldo exacto como condición de reproducibilidad; no afirma que regenerar desde cero produzca esos UUID. Contraseñas sintéticas y JWT permanecen en memoria, no se incluyen en el reporte.

Proyecto `ticketera-i041-l1-a`, subredes 10.178.200.128/26 y 10.178.200.192/26 propias. Usuarios 1 Admin, 10 Owners, 1200 Clientes. Los eventos y compras se intentan crear por APIs existentes, 250 eventos futuros (2 calientes, 1 control), NUMBERED en siete zonas conforme a máximo 80 asientos por zona/solicitud y GENERAL 500; control 100; 500 compras históricas sobre fondo, conservando calientes/control sin ventas. No se repiten automáticamente escrituras inesperadas. El instrumento se detiene ante respuesta fuera de contrato o estado no confirmado y consulta cantidades durables en las bases del proyecto. Solo si la fixture completa se verifica se podrá probar el respaldo/restauración en recursos nuevos, sin destruir los originales. La generación de la fixture es preparación, fuera de ventana medida.


### Resultado de preparación y bloqueo comprobado

[Informe L1](l1-preparation.json), código global 1. Preparación 19:22:57–19:26:11 UTC, 10 Owners confirmados y 437 Clientes confirmados por HTTP. Se hicieron 448 registros (10 Owner previamente Cliente y 438 intentos de Cliente): 447 respuestas 201 y una 504 RESULT_UNKNOWN en registro de Cliente 0437, latencia observador 843,709 ms. Dos solicitudes de registro como máximo simultáneas, sin aplicar límites de tráfico durante preparación. Gateway registró timeout 504 (834,334 ms) e Identity 201 (801,044 ms), correlación común `69117782-aa6f-4fbb-afff-74fc09565f32`. La causa de la demora específica queda indeterminada. Al producirse la respuesta incierta se detuvo la preparación, sin repetir un registro no idempotente. La [conciliación posterior de solo lectura](uncertain-registration.json) confirma exactamente un Cliente adicional persistido, índice sintético 0437. Identity: ADMIN 1, CLIENT 438, EVENT_OWNER 10. Catalog sin eventos y Ticketing sin compras. No existe todavía la fixture L1 completa; los objetivos 250 eventos, 500 compras y dos calientes permanecen pendientes, sin inferir limitación de capacidad productiva.

[Instrumento de diagnóstico de métricas](instrument-probe.mjs.txt) ejecutado durante preparación, sin contar como medición de perfil. [Resultado](instrument-probe.json) código 0: 16 muestras host con intervalo programado de 1 s, 290 filas Docker stats (29 por cada uno de los 10 servicios), 10 lecturas RSS/cgroup/throttling/swap. CPU host puntual de 27,37 % hasta 98,51 %, memoria libre 2,687–2,757 GB. Ambos procesos de muestreo comparten recursos con preparación; no se utilizó elección retrospectiva de perfiles. El registro local continuo debe cotejar cadencia por ruta y el umbral operativo antes del manifiesto definitivo. La lectura cgroup se hizo antes de limitar los servicios durante preparación; no acredita throttling bajo carga limitada. Sonda persistente de reloj [programa](clock-check.mjs.txt), [resultado](clock-persistent.json) código 0: primera RTT 271 ms por arranque; once siguientes 2–4 ms con cotas observadas -2/+2 ms. w32tm sin sincronizar, condición de concordancia solo puntual y no sincronización NTP de dos hosts. Red loopback/WSL y herramienta k6 acreditadas por el piloto anterior de esta misma intervención.

### Dos restauraciones físicas de datos parciales

[Informe de restauración](partial-restore.json) código 0. Con contenedores propios detenidos, se arrancó únicamente PostgreSQL para obtener conteos y huella SQL y se detuvo con código 0. Se crearon dos archivos tar.gz en D:/ticketera-i041-l1/restore usando un contenedor auxiliar PostgreSQL 17.12 fijado en Compose, sin red, volumen fuente de solo lectura y destino exclusivo en host. PostgreSQL 15.946.000 bytes; JetStream 1.734 bytes. El JSON conserva SHA-256 de archivos y huella canónica de todos los archivos del volumen. Los archivos de respaldo contienen datos de prueba y metadatos sensibles de base; permanecen fuera del repo y no se publica su contenido.

Pasos reproducibles (adaptar nombres exclusivamente a recursos propios y no existentes):

~~~powershell
$pgImage = 'sha256:1eff563f6c868b9b433566e9f3cf6e5c79fbd3b95bf70ec7277d376cdbfc50d7'
$folder = 'D:/ticketera-i041-l1/restore'
docker run --rm --network none --entrypoint sh --mount type=volume,source=ticketera-i041-l1-a_postgres-data,target=/src,readonly --mount "type=bind,source=$folder,target=/backup" $pgImage -c 'cd /src && tar --numeric-owner -czf /backup/postgres.tar.gz . && find . -type f -print0 | sort -z | xargs -0 -r sha256sum | sha256sum'
docker run --rm --network none --entrypoint sh --mount type=volume,source=ticketera-i041-l1-a_jetstream-data,target=/src,readonly --mount "type=bind,source=$folder,target=/backup" $pgImage -c 'cd /src && tar --numeric-owner -czf /backup/jetstream.tar.gz . && find . -type f -print0 | sort -z | xargs -0 -r sha256sum | sha256sum'
# Repetir con sufijos r1/r2 y kind postgres/jetstream, verificando inexistencia del destino.
$kind = 'postgres'
$target = 'ticketera-i041-l1-partial-postgres-r1'
docker volume create --label com.docker.compose.project=ticketera-i041-l1-partial $target
docker run --rm --network none --entrypoint sh --mount "type=volume,source=$target,target=/restore" --mount "type=bind,source=$folder,target=/backup,readonly" $pgImage -c "cd /restore && tar --numeric-owner -xzf /backup/$kind.tar.gz && find . -type f -print0 | sort -z | xargs -0 -r sha256sum | sha256sum"
docker run -d --network none --name ticketera-i041-l1-partial-pg-r1 --label com.docker.compose.project=ticketera-i041-l1-partial --mount "type=volume,source=$target,target=/var/lib/postgresql/data" -e POSTGRES_USER=core_admin $pgImage
# Esperar pg_isready y repetir las consultas SELECT registradas en partial-restore.json.
docker stop -t 30 ticketera-i041-l1-partial-pg-r1
~~~

Restauraciones r1 y r2 en volúmenes nuevos, PostgreSQL y JetStream. Huella de archivos igual al origen en los cuatro destinos antes de arrancar. Ambos PostgreSQL clonados iniciaron sin acceso de red y las seis consultas de solo lectura coincidieron con el origen. Identity 449 filas, huella MD5 canónica de identificador/rol/enabled/auth_version igual, 1 Admin/438 Clientes/10 Owners, eventos/compras/colas/proyecciones de compra 0. No se publica ningún hash de contraseñas. No se elimina ningún volumen o contenedor ajeno.

Prueba adicional de arranque JetStream en cada clon: [primer instrumento](jetstream-restore-probe-attempt1.mjs.txt) código 1 por falta de variable MASS_WORK_PUBLISHER_PASSWORD al pasar configuración del broker; se verificó que la huella de los archivos r1 permanecía igual antes de reintentar. [Instrumento corregido](jetstream-restore-probe.mjs.txt) incluye ambas variables MASS_WORK sin imprimir ni guardar sus valores, utiliza contenedores nuevos y los clones propios. [Resultado](jetstream-restore-probe.json) código 0: salud OK, streams CORE_EVENTS, MASS_SALE_WORK y REFUND_EVENTS, estado y consumidores cotejados iguales en los dos arranques respecto del origen. Se detuvieron los clones y el broker fuente. No se efectuó replay comercial porque la fixture parcial no contiene compras/eventos. Las proyecciones de ventas completas y estado Redis inicial tras restauración no se han verificado para L1.

### Dictamen y decisión humana pendiente

La referencia de 6 CPU/5568 MiB y el entorno local tienen autorización humana para las verificaciones mínimas, no para congelar la serie. El piloto corregido devolvió código 0 y los instrumentos de observación y respaldo muestran viabilidad parcial. La fixture real L1 no está completa debido a respuesta incierta de registro con efecto durable y falta de un procedimiento de preparación reanudable. No se afirma que dos solicitudes simultáneas causaron el timeout.

Proponer para ratificación otra preparación controlada de L1, con una única solicitud de registro en vuelo, identidad/email de fixture estable y credenciales sintéticas de cada alta conservadas fuera del repo en un almacén local restringido antes de emitirla. Mantener bcrypt y presupuestos de Gateway/Identity intactos. Ante 504 RESULT_UNKNOWN, efectuar una consulta autorizada de existencia y comprobar la sesión del usuario identificado, registrar la resolución durable, reanudar únicamente si concuerda, evitar repetir altas a ciegas. Conservar las cantidades originales. El registro 0437 del intento previo queda preservado; no se solicita reusar esa base porque las contraseñas aleatorias solo estaban en memoria del proceso terminado. Para un nuevo proyecto, validar el mismo patrón de backup de PostgreSQL/JetStream, proyecciones completas y Redis inicial documentado, restaurar dos veces con cotejos. No se ejecutó otro intento de L1 ni se congelaron tasas. La adaptación exige revisión humana conforme a I-041 y no adelanta 6.2.
