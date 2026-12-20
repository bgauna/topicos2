# I-042 — Aprovisionamiento L1 reanudable

Base integrada `010a1debc907355b0c01ead3ba30886685802dca`, continuación de [I-041](../I-041/README.md). Fuente de ejecución [instrumento](../../../../tests/load/l1-prepare.mjs), [restauración](../../../../tests/load/l1-restore.mjs) y [procedimiento](../../../../tests/load/README-L1.md).

La aprobación de Briant y Fernando cubre exclusivamente preparación reanudable, verificación y publicación Draft. No se realizaron series de estrés, ni se alteraron presupuestos, lógica de negocio, rutas públicas, stack o artefactos normativos.

## Preparación completa

Proyecto `ticketera-i042-l1-a` con redes propias core 10.178.201.0/26 y edge 10.178.201.64/26, sin solapes detectados con redes y rutas existentes. Node 24.22.3, npm 11.5.1 y Docker 29.10.1, Linux/WSL2, 8 CPU lógicas y ~7,64 GiB de RAM del motor. Disco C libre inicial 17.760.202.752 bytes y D ~278,37 GB. Almacén privado D:/ticketera-i042-private-a con ACL de herencia deshabilitada y una regla de acceso del usuario, verificado sin revelar su contenido. No hay secretos en esta carpeta de evidencia.

- [Setup](setup.json), arranque 83,193 s.
- [Inicio](start-report.json): código 75 por interrupción controlada tras primera alta Cliente, luego de respuesta 201 y antes de VERIFICATION. El stack propio siguió activo.
- [Reanudación](resume-report.json): código 0; 22 min 2,080 s desde reanudar hasta cotejo completo. Preparación serial por APIs reales, sin límites experimentales aplicados durante ese periodo.
- [Manifiesto](manifest.json), SHA-256 lógico `a3d2b3865d25d67d35debb4bef57d4515224633c737764f79516dd6e8a530561`, IDs de dueño reales y determinismo de identidades externas/operaciones.
- [Journal completo saneado](journal.ndjson) y [resumen](preparation-summary.json). El primer registro Cliente tiene un PREPARED, un RESPONSE 201, CONTROLLED_INTERRUPTION y una VERIFIED por owner-reconciled-on-resume con el mismo UUID, verificación de sesión y sin reenvío de POST.
- 2978 operaciones PREPARED y 2978 VERIFIED, cero identificadores de preparación duplicados, estados HTTP de mutaciones 266/200, 2460/201 y 252/202. No se observaron 504 nuevos durante las mutaciones de preparación; conservar los 504 registrados en I-040/I-041 con su cronología. El éxito de esta corrida no demuestra resolución definitiva de una causa intermitente ni ejecuta un escenario de 504 inducido.

| Conteo fuente | Resultado |
| --- | ---: |
| Clientes habilitados | 1.200 |
| Owners habilitados | 10 |
| Admin | 1 |
| Eventos publicados | 250 |
| Compras históricas | 500 |
| Tickets ACTIVE | 500 |
| Asientos habilitados caliente NUMBERED | 500 |
| Unidades GENERAL caliente libres | 500 |
| Control convencional libre | 100 |
| Compras calientes/control | 0 |
| Reservas CONFIRMED | 500 |
| Modalidad MASS, calientes | 2 |
| Proyecciones catálogo/compras | 250/500, healthy true |

El instrumento cotejó cada escritura contra el dueño; la verificación de conteos y proyección completó la preparación. Las compras unitarias se hicieron a ARS 100,00 sobre eventos de fondo. Todos los scripts de preparación se ejecutaron antes de formatear la fuente con Prettier y agregar la restricción de directorios distintos; esas modificaciones no cambian las operaciones realizadas ni los parámetros ya comprobados en esta ejecución. No se repite preparación por ese motivo.

La sonda host durante preparación registró muestras programadas cada segundo, CPU máxima 100 % puntual y memoria libre mínima 2.178.670.592 bytes. La preparación no constituye una ventana de carga definitiva; no atribuir performance del SUT a sus tiempos ni clasificar la CPU máxima como capacidad comercial.

## Restauración y límites


### Incidencia del instrumento y regularización

El [intento A de restauración](restore-result-a.json) verificó los límites efectivos y muestra basal con 10 servicios, detuvo escritores y devolvió código 1 en `Proyección catálogo no coincide` antes de crear respaldos. No se modificó el volumen ni se reejecutó ninguna escritura comercial. [Diagnóstico](projection-diagnostic.json) compara los 250 eventos y las proyecciones activas: los 250 textos de categoría difieren en la representación original (ej. Teatro→teatro), y los 250 coinciden después de la normalización oficial `category.parse` de contracts (trim, minúsculas, NFC; D-II-01). Revision, estado, título y fecha coinciden. El instrumento comparaba texto original con representación normalizada; no se encontró defecto funcional de la proyección. Se corrigió la comparación reutilizando el contrato aprobado.

Se agregó recuperación de cotejo en fuente quiescente con `L1_RESTORE_BATCH=b`, `L1_RESTORE_QUIESCENT=true`: verifica los siete escritores detenidos y los tres componentes originales de datos activos, vuelve a comprobar límites, sin arrancar escritores ni repetir preparación. Conserva el intento A para auditoría y utiliza directorio de backup y volúmenes nuevos.


### Resultado completo

[Restauración B](restore-result-b.json), código 0, ejecución efectivamente registrada 20/12/2026 19:17:07–19:17:53 UTC después de la continuación de I-042 (la preparación y el intento A corresponden al 19/12). El origen permaneció quiescente entre ambos intentos en la comprobación previa a B; no se presupone continuidad instrumental ni se incluye ese intervalo en los tiempos de prueba.

| Comprobación | Origen | Restauración 1 | Restauración 2 |
| --- | --- | --- | --- |
| Conteo e integridad de L1 | 1211 usuarios, 250 eventos, 500 compras y tickets, dos calientes completos | Coincide | Coincide |
| Manifiestos canónicos | 23 conjuntos de datos propietarios y derivados, SHA-256 por conjunto | 23/23 iguales | 23/23 iguales |
| PostgreSQL, archivos antes de arranque | Huella canónica fuente | Igual | Igual |
| JetStream, archivos antes de arranque | Huella canónica fuente | Igual | Igual |
| Arranque JetStream | health OK, tres streams | Estado igual | Estado igual |
| CORE_EVENTS | 1000 mensajes, seq 1–1000 | Igual | Igual |
| Recommendations | 1000 entregados y ACK, 0 pendientes; 250 eventos/500 compras proyectados | Igual | Igual |
| CORE_INTEGRATION | 1000 pendientes, sin entregas (consumidor de infraestructura independiente) | Igual | Igual |
| MASS_SALE_WORK y REFUND_EVENTS | 0 mensajes | Igual | Igual |
| Redis frío | Persistencia deshabilitada; origen PONG | Nuevo, PONG | Nuevo, PONG |

Las verificaciones de fuente y clones acreditan relaciones por identidad, titularidad de eventos, participantes y puertas publicadas, precio histórico ARS 100,00, revisión de precio, reservas confirmadas con compra/ticket/attempt únicos, inventario íntegro con 500 unidades vendidas solo en fondo y outbox enviados (500 hechos de Catalog más 500 de compra). Proyecciones activas coinciden en IDs, atributos canónicos y relaciones con compras. La fuente quiescente se respalda tras detener PostgreSQL y JetStream; las aplicaciones anteriores salieron 137 sin OOM, por lo que no se atribuye cierre aplicativo gracioso. Los datos y estados se cotejaron realmente tras la detención. Solo se verifica recuperación de datos y dependencias con ambas instancias nuevas, no se inició el frontend ni se ejecutaron operaciones comerciales en clones.

- Respaldo PostgreSQL: 20.451.073 bytes, SHA-256 `1888a92342ebe6c2ed5978abcb3aa86e4eefb3ae0074aaf6abf2a54803b3846a`.
- Respaldo JetStream: 175.648 bytes, SHA-256 `6f2060954495fc6b1a2228fc9ee9d5c974a517aec66aa7dcc9eeb19cf97cfd10`.
- Cuatro volúmenes restaurados coinciden en huella de contenido antes de iniciar motores. Archivos de backup permanecen en D:/ticketera-i042-l1-a/restore-b, directorio con ACL restringida; nunca se incorporan a Git.
- Límites efectivos: 6.000.000.000 NanoCPU, 5.838.471.168 bytes (5.568 MiB), MemorySwap igual a Memory por contenedor. El intento A guarda los datos Docker stats de línea basal y B verifica nuevamente la configuración conservada, tras preparación. Se separa explícitamente de mediciones futuras.
- Tras la verificación no quedaron contenedores activos del proyecto o clones. Se preservaron volúmenes, redes, fuente y respaldos propios. Disco final observado C: 19.499.884.544 bytes y D: 278.348.578.816 bytes.
- El journal completo tiene 2978 operaciones únicas, SHA-256 `dc22a1d761ee16af1a0e5f5fb49ffb1d21dfa7c16b025a5ac033e63645aa14af`. El manifiesto y el journal son insumos de restore; no se exponen contraseñas.

## Dictamen

Se acreditó L1 completa, reanudación de checkpoint sin repetir la escritura, dos restauraciones de datos completas e integridad propietaria y derivada bajo la referencia local ratificada. La verificación de 6 CPU/5568 MiB es posterior a preparación, previo a respaldar. Se preservan la diferencia de normalización comprobada y los resultados de ambos intentos, junto a los 504 históricos. No se ejecutó una venta masiva en los clones ni se midieron tasas/latencias de perfil. La autorización formal de cierre 6.1 y la de iniciar 6.2 siguen pendientes; la serie de 6.3 no se ejecutó. El estado OpenSpec permanece 21/26.

[SHA-256 de copias documentales](SHA256SUMS.txt). Copias textuales normalizadas a LF, sin modificar datos lógicos; fuentes y respaldos originales se conservan fuera del repo. El SHA del journal se coteja con sus bytes exactos.
