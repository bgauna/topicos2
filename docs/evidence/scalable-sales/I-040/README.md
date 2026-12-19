# Evidencia piloto I-040 — Etapa III

Fecha 19/12/2026 ART. Código funcional de base `c0bd42f818f5c2f80c8b48c963ad36128acc093d`. Change `scalable-sales`. El propósito es verificar disponibilidad local y el instrumento mínimo, antes de ratificar la serie. No es 6.2 ni 6.3 y no acredita una sola repetición definitiva de estrés.

## Reproducción del instrumento empleado

El piloto usa el aprovisionador existente [coreProject](../../../../infra/core-project.js) con Recommendations, Redis y activación de Waiting Room, migraciones reales y TLS de integración. Los scripts adjuntos son copias documentales del instrumento externo ejecutado, no componentes de aplicación. Cada intento se ejecuta en proyecto exclusivo, con credenciales sintéticas efímeras; no se almacenan JWT ni contraseñas en la evidencia. Los scripts incluyen la ubicación del checkout, carpeta de trabajo y binario portable de esta ejecución. Ajustar esos paths para otra instalación.

1. Comprobar motor Linux Docker Desktop, Docker Compose, Node 24.22.3, npm 11.5.1, k6 2.4.0 y dependencias instaladas, así como memoria, disco, red y reloj. Reservar una ventana sin cargas competidoras.
2. En el host, elegir nombre de proyecto nuevo y dos subredes que no se solapen con rutas ni redes Docker. Se usaron estos comandos (ejemplo del intento D, con subredes que deben recotejarse antes de repetir):

   ~~~powershell
   docker network create --internal --subnet 10.178.199.128/26 --label com.docker.compose.project=ticketera-i040-pilot-d --label com.docker.compose.network=core --label com.docker.compose.version=5.8.1 ticketera-i040-pilot-d_core
   docker network create --subnet 10.178.199.192/26 --label com.docker.compose.project=ticketera-i040-pilot-d --label com.docker.compose.network=edge --label com.docker.compose.version=5.8.1 ticketera-i040-pilot-d_edge
   ~~~

3. Copiar [pilot.mjs.txt](pilot.mjs.txt) y [smoke.js.txt](smoke.js.txt) a la carpeta temporal acordada (en este caso D:/ticketera-i040-pilot), con nombres `pilot.mjs` y `smoke.js`. Para los intentos A/B/C se conservaron [script A](pilot-attempt-1.mjs.txt), [script B](pilot-attempt-2.mjs.txt) y [script C](pilot-attempt-3.mjs.txt). El script principal es el intento D. Ejecutar desde el checkout de base. Verificar las rutas antes de ejecutar y definir PILOT_PROJECT coherente con las dos redes.

   ~~~powershell
   node --check D:/ticketera-i040-pilot/pilot.mjs
   node D:/ticketera-i040-pilot/pilot.mjs
   ~~~

4. Los intentos C/D añaden pausa de calentamiento de 30 s, humo de liveness k6 a 0,5 solicitudes/s, 20 s (2 VUs iniciales, 4 máximo), y posteriormente recorrido mínimo de venta por Gateway con un Owner, dos Clientes, un evento GENERAL, una unidad y un canal SSE con titularidad controlada. Si se supera el login, procura publicar, habilitar modalidad masiva, obtener turno, reservar y comprar mediante APIs existentes, comprobar inventario y resultados durables; ejecuta otro k6 a 0,5/s de disponibilidad durante la operación. Cada comprobación falla si no obtiene el estado esperado; identificar si se alcanzó cada fase en la evidencia real.
5. El script limita los contenedores después de arrancarlos (por tanto el arranque de la infraestructura no se hizo bajo límite; en D, además, la preparación de la fixture vía API ocurre antes de aplicar límites). Usa `docker update` solo en contenedores del proyecto, comprueba cgroups mediante valores inspect y recoge muestras de Docker stats, memoria host/Node y k6, red/IO, estados HTTP y SSE. El intento A/B usa 5 CPU y 5568 MiB totales. C/D prueban 6 CPU y misma memoria, aumentando exclusivamente Identity a 1 CPU, Gateway y Waiting Room a 0,5 cada uno, como alternativa de recursos del piloto, sin cambiar presupuestos comerciales. El muestreo puntual con Docker stats tiene coste y no equivale al registrador continuo de la serie definitiva.
6. Revisar `evidence.json`, resúmenes k6 que efectivamente se hayan generado y estado de recursos. El helper detiene exclusivamente contenedores propios y conserva volúmenes. La salida 137 al detenerse se reportará con OOMKilled y el alcance de la evidencia, sin inferir una causa específica. No eliminar proyectos ni recursos de otros trabajos.

## Resultados de los primeros intentos

- [Intento A](attempt-1.json), proyecto ticketera-i040-pilot, 18:24:43–18:26:27 UTC: arranque completo y límites comprobados. La consulta PING usó el usuario Redis por defecto que está deshabilitado, devolvió NOAUTH y el instrumento terminó con código 1. Se corrigió únicamente la comprobación del piloto para usar el usuario recommendations. Sin medición comercial.
- [Intento B](attempt-2.json), proyecto ticketera-i040-pilot-b, 18:27:00 UTC: arranque completo, Redis PONG, JetStream health OK, PostgreSQL consulta real. Bajo límites 5 CPU, el primer login sintético a través de Gateway devolvió 504 RESULT_UNKNOWN (903,93 ms medidos en cliente; Gateway 854,26 ms, Identity 503 en 1079,54 ms, correlación común). La causa específica no está demostrada. No se alteraron presupuestos ni credenciales de negocio; se detuvo el proyecto. k6 comercial no llegó a ejecutarse. Registro de memoria cgroup, CPU, red, reloj y muestra host en el JSON. RTT de las sondas de reloj 625, 630 y 1190 ms, sin evidencia de incertidumbre ≤50 ms.
- Docker Engine 29.10.1, Desktop 4.101.0, Compose 5.8.1, cgroup v1, 8 CPU lógicas y 7,64 GiB motor. Antes del piloto host 5.339.116 KiB libres, CPU 24 %, C: 17.743.585.280 bytes y D: 278.389.014.528 bytes libres. Wi-Fi 144,4 Mbps negociados, adaptador WSL 10 Gbps negociados y red Gateway loopback. `w32tm /query /status` informó reloj sin sincronizar y origen Local CMOS Clock. El enlace negociado no acredita capacidad de red.
- En ambos intentos anteriores se detuvieron los diez contenedores, las aplicaciones con 137 y OOMKilled=false, PostgreSQL/NATS/Redis con 0. No se eliminó ningún volumen ni red; la detención de aplicación no acredita cierre gracioso.


- [Intento C](attempt-3.json), proyecto ticketera-i040-pilot-c, 18:30:07–18:33:07 UTC: límites experimentales 6 CPU/5568 MiB, Redis y JetStream sanos. [Humo k6 liveness](k6-preflight-attempt-3.json), código 0, 11 solicitudes, tasa real 0,550/s, 11 checks aprobados, 0 errores y 0 iteraciones descartadas, p95 9,499 ms y p99 10,639 ms (percentiles calculados por k6, n=11). CPU host puntual 50,20 % y 52,43 %, RAM libre 2,76/2,82 GB decimales, k6 RSS 29,69/30,57 MB y Node RSS 68,51/68,67 MB. Se completaron login, promoción, registro, creación comercial e inventario, pero publicación devolvió 504 RESULT_UNKNOWN (1051,17 ms cliente; Gateway 1046,72 ms, errorClass timeout; Catalog 503 en 802,65 ms, errorClass dependency; correlación común). El recorrido se interrumpió antes de admisión/SSE/compra. Posteriormente se arrancó únicamente PostgreSQL propio preservado, se consultó y se volvió a detener: Catalog DRAFT revisión 1, sin filas event_intent; Ticketing CLOSED generación 0, zona 1|0|0 y cero compras. Estado observado después de detener consumidores; no se infiere la causa exacta ni se repite ciegamente la publicación. La muestra comercial queda fallida y su rendimiento inconcluso.
- Sonda de reloj dentro del intento C con [script persistente](clock-check.mjs.txt), `node D:/ticketera-i040-pilot/clock-check.mjs`, código 0. [12 muestras](clock-persistent.json), primera RTT 528 ms por arranque del proceso, restantes 2–8 ms, intervalo de offset observado dentro de -4/+4 ms en las 11 siguientes. Esto acredita concordancia puntual host/contenedor en la sesión establecida, no sincronización NTP ni continuidad durante todas las corridas. La sonda se ejecutó mientras el entorno local estaba activo y su carga forma parte de la interferencia exploratoria.
- Tercer intento detenido, aplicaciones 137 con OOMKilled=false, dependencias 0, se preservaron recursos. Se propuso un cuarto intento con preparación real de datos/sesiones fuera del tramo limitado, manteniendo límites 6 CPU durante tráfico. La separación preparación/ventana medida sigue el diseño, y no oculta los fallos previos de B/C al preparar bajo límites.

## Intento D y conciliación posterior

[Instrumento ejecutado](pilot.mjs.txt) y [evidencia completa seleccionada D](attempt-4.json). A diferencia del intento C, se prepararon usuarios y evento por las APIs reales antes de limitar los contenedores. La publicación devolvió 202, la puerta alcanzó OPEN, la transición a MASS fue confirmada y se verificó una única unidad GENERAL disponible (1|0|0). Luego se aplicaron los límites de C, 6 CPU y 5568 MiB, se esperaron 30 s y se midió la disponibilidad. No se modificaron reglas, presupuestos de conexión/lectura/SQL, JWT, turnos, capacidad ni permisos de negocio. Este cambio de condiciones se registra como nueva variante exploratoria, nunca como repetición comparable de B/C.

| Evidencia | Resultado real |
| --- | --- |
| Salud | PostgreSQL consulta real, JetStream health OK, Redis PONG con usuario correcto y 10 servicios en ejecución. |
| [k6 liveness](k6-preflight-attempt-4.json) | Código 0, 11/11 checks, 0 errores y 0 dropped, 0,550 solicitudes/s; p95 14,594 ms, p99 15,612 ms. |
| [k6 disponibilidad](k6-availability-attempt-4.json) | Código 0, 11/11 checks, 0 errores y 0 dropped, 0,545 solicitudes/s; p95 231,372 ms, p99 254,294 ms. |
| HTTP comercial | Admisión 201; lectura ajena de posición 404 NOT_FOUND; reserva 202 (122,59 ms), compra 202 (67,51 ms), consultas de estado 200 hasta dos terminales SUCCEEDED. |
| SSE | Canal 200, apertura 71,371 ms, instantánea WAITING a 77,961 ms; OFFERING a 366,451 ms, TURNED a 531,097 ms, COMPLETED a 4.986,355 ms desde iniciar la conexión. Son marcas del observador, no latencias commit→visible acreditadas. |
| Resultado comercial | Dos trabajos útiles y una compra dentro de la ventana programada de disponibilidad de 20 s (0,1 trabajos útiles/s y 0,05 compras/s sobre ventana nominal). El tramo cliente envío de reserva→observación terminal de compra duró 900,013 ms. Muestra unitaria sin inferencia de throughput estable. |
| CPU/RAM | Dos muestras durante liveness: CPU host 48,07 % / 46,48 %, memoria libre 4,063–4,069 GB. Dos muestras durante k6 disponibilidad: CPU host 48,76 % / 44,48 %, memoria libre 4,044/4,015 GB. k6 RSS 29,08–30,27 MB y Node RSS 74,01–74,02 MB (magnitudes decimales). |
| RSS por proceso | Medida basal PID 1 antes de admitir: Gateway 141.348 KiB, Waiting Room 122.480 KiB, Ticketing 142.428 KiB, Identity 119.976 KiB, Catalog 131.424 KiB, Recommendations 189.596 KiB, PostgreSQL 29.748 KiB, NATS 20.076 KiB, Redis 16.960 KiB, Web 66.352 KiB. No es RSS agregado de todos los procesos de cada servicio. |
| Red/IO | Docker stats conserva NetIO/BlockIO y CPU/memoria de contenedores por muestra; k6 conserva tiempos de conexión y transferencia. Solo red loopback/WSL, sin benchmark de red dedicado. |
| Límites de medición | Muestreo puntual, cada llamada Docker stats/sonda host demoró 2,2–3,2 s. No acredita serie de 1 s, swap continuo, throttling medido, 60 s de control de fondo ni generador físicamente independiente. No se midió RSS tras drenaje por el error de comprobación posterior. |

Los percentiles de las dos tablas se leen del resumen k6 y no reemplazan el rango más próximo y n exigidos para la medición definitiva. Con 11 solicitudes por tramo, p99 no permite conclusiones sólidas sobre cola larga.

**Resultado del instrumento:** código 1 por la consulta final incorrecta `app.ticket.event_id` (columna inexistente). La ejecución comercial ya había terminado y la primera verificación SQL devolvió zona 1|0|1 y una compra. No se reejecutó la operación. Se volvió a iniciar solo PostgreSQL del proyecto D y se realizó [conciliación de solo lectura con SQL corregido](reconciliation.json), diez consultas código 0. Ticket se relaciona con `purchase_line` y `purchase`, no directamente con event_id. Se comprobó:

- 1 zona GENERAL: capacidad 1, reservadas 0, vendidas 1.
- 1 compra por 1.000 unidades monetarias menores (ARS 10,00), 1 ticket ACTIVE y 1 reserva CONFIRMED.
- 1 trabajo RESERVATION y 1 CONFIRMATION, ambos seq 1, SUCCEEDED, con entradas de diario coincidentes.
- 1 permiso CONSUMED, 2 outbox de trabajo con sent_at, 1 entrada COMPLETED y cola MASS de capacidad 80, ocupación 0, secuencia 1.

La conciliación preserva código 1 original y prueba resultados durables de este caso, sin afirmar que el instrumento completo devolvió código 0. Para una repetición futura sustituir la consulta final errónea por el JOIN de reconciliation.json y conservar la misma aserción. No se acredita la parte de RSS posterior al drenaje ni una segunda restauración de la fixture. Tras detener la aplicación se reinició PostgreSQL de forma aislada solo para leer, se volvió a detener con código 0 y se comprobó `docker ps` sin contenedores activos. Aplicaciones 137, OOMKilled=false; dependencias 0. Volúmenes/redes preservados.

## Dictamen de viabilidad

El piloto evidencia la posibilidad de arrancar el stack y realizar una venta real más SSE y k6 bajo límites 6 CPU/5568 MiB con preparación previa, pero las incidencias de B/C y el error de consulta del instrumento D requieren conservación y corrección verificable antes de una serie comparable. El mínimo L1, restauraciones, coordinador de actores, presión sostenida, harness, expiraciones/devoluciones/carreras, SSE hasta 200 y REV-III-008 quedan pendientes de preparación y ratificación. El caso exitoso unitario no acredita capacidad empírica de 0,5 ingresos comerciales/s, 5,5 asignaciones/s, 8 trabajos útiles/s, pico 120/s o 400 SSE. Propuesta para aprobación: partir de la variante D (preparación real fuera de ventana, 6 CPU, misma RAM) y verificar nuevamente la preparación y condiciones mínimas antes de cerrar 6.1; mantener 5 CPU como referencia ensayada no satisfactoria en preparación. No fijar r_estable, r_perf ni r_cola hasta caracterizar escalones con manifiesto ratificado.


Las copias textuales de instrumentos y evidencias se normalizaron a LF para comprobar bytes versionados en Git; los originales locales permanecen en D:/ticketera-i040-pilot. El [manifiesto SHA-256](SHA256SUMS.txt) identifica las copias documentales seleccionadas, excluyendo README y el propio manifiesto.
