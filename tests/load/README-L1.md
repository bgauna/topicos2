# Aprovisionamiento reanudable L1 · I-042

Instrumentos de verificación experimental de `scalable-sales`, exclusivos de la comprobación mínima de 6.1. No son generadores de carga comercial ni ejecutables de producción. No alteran reservas, compras, seguridad, presupuestos, contratos o reglas de negocio. La aplicación de referencia es el árbol integrado en `010a1debc907355b0c01ead3ba30886685802dca`.

## Estrategia

- Fixture de 1 Admin, 10 Owners, 1.200 Clientes, 250 eventos publicados, 500 compras y tickets históricos, dos calientes NUMBERED/GENERAL de 500 unidades y un control convencional de 100. Los históricos utilizan exclusivamente 247 eventos de fondo.
- Se usan las APIs reales mediante Gateway, serialmente. Las consultas de comprobación son SELECT de las bases propietarias del proyecto, por canales psql locales de diagnóstico. No se escribe directamente en bases de datos.
- Las etiquetas, emails sintéticos, identificadores de operación y claves comerciales admitidas por los contratos se derivan del proyecto, semilla 2026 y un índice lógico. Las entidades con UUID emitido por el dueño mantienen ese UUID en el manifiesto durable y restauraciones; no se fuerzan IDs de entidad en rutas que no aceptan dichos campos.
- Las contraseñas se derivan mediante HMAC de un secreto aleatorio por fixture y el email. El secreto y la credencial Admin inicial se guardan antes de iniciar el stack en un directorio privado fuera del repo. Ninguna contraseña, token, cuerpo de autenticación, clave privada ni hash de contraseña se escribe en el journal o evidencia. El operador crea y restringe el directorio privado al usuario.
- `journal.ndjson` se escribe de forma aditiva con fsync antes de emitir una mutación y en cada resultado. Cada operación utiliza un identificador determinista, intento 1, ruta/método, status/código, efecto verificado o bloqueo. Un checkpoint PREPARED/RESPONSE sin VERIFIED se concilia por lectura propietaria antes de continuar; no reenvía automáticamente una mutación. Se detiene ante ambigüedad, incompatibilidad o efecto ausente tras la observación acotada. Las consultas/autenticaciones sin efecto comercial pueden reintentarse tras verificar identidad vigente.
- La primera alta de Cliente interrumpe controladamente el proceso después de la respuesta 201 y antes de la lectura de verificación (código 75). Se conserva el stack y la credencial. `resume` verifica la identidad y efecto ya registrado, no repite el POST, y continúa con actores pendientes. El lock exclusivo impide dos escritores. Un lock de proceso ausente puede recuperarse tras comprobar el PID. No se reinicia ni recrea un proyecto cuyo estado de arranque no pueda demostrarse.
- La preparación no tiene los límites aplicados a la ventana de verificación. Después de obtener L1 se aplican 6 CPU/5568 MiB por contenedor conforme al plan I-040, se comprueban límites efectivos, se recoge una muestra basal y se detienen aplicaciones escritoras antes de respaldar. No se ejecuta caracterización ni serie de k6.
- Dos restauraciones en volúmenes y contenedores propios independientes con red none. Tar físico de PostgreSQL y JetStream quiescentes, hashes de archivos antes de arranque, verificación SQL y manifiestos canónicos SHA-256 de 23 conjuntos de datos, metadata de streams/consumidores y Redis nuevo frío sin volumen. No se incluyen respaldos crudos (contienen metadatos de autenticación) en el repo. Los clones se detienen y sus volúmenes se conservan. No se inicia el stack aplicativo completo en los clones; se verifica el estado de las fuentes y proyecciones persistidas, el broker y Redis frío, sin tráfico comercial.

## Ejecución local

Desde la raíz del repo y con dependencias aprobadas instaladas. Antes de crear redes comprobar rutas, subredes Docker, memoria libre, disco C:/D: y ausencia de proyectos competidores. El ejemplo es el proyecto de I-042; usar siempre un proyecto y directorios nuevos, sin reutilizar recursos anteriores.

```powershell
$project = 'ticketera-i042-l1-a'
$env:L1_PROJECT = $project
$env:L1_OUTPUT = 'D:/ticketera-i042-l1-a'
$env:L1_PRIVATE = 'D:/ticketera-i042-private-a'
New-Item -ItemType Directory -Path $env:L1_OUTPUT,$env:L1_PRIVATE
$account = [Security.Principal.WindowsIdentity]::GetCurrent().Name
icacls $env:L1_PRIVATE /inheritance:r /grant:r "${account}:(OI)(CI)F"
# Ejemplos de subredes exclusivamente si se verifica que no existen solapes.
docker network create --internal --subnet 10.178.201.0/26 --label "com.docker.compose.project=$project" --label com.docker.compose.network=core --label com.docker.compose.version=5.8.1 "${project}_core"
docker network create --subnet 10.178.201.64/26 --label "com.docker.compose.project=$project" --label com.docker.compose.network=edge --label com.docker.compose.version=5.8.1 "${project}_edge"
node --check tests/load/l1-prepare.mjs
node tests/load/l1-prepare.mjs start
# Esperar salida 75, verificar un PREPARED, un RESPONSE 201 y CONTROLLED_INTERRUPTION.
node tests/load/l1-prepare.mjs resume
# Únicamente si código 0 y fixtureComplete: restauración independiente.
node --check tests/load/l1-restore.mjs
node tests/load/l1-restore.mjs
```

Si la preparación sale 1, conservar el journal, directorio secreto y recursos, identificar el efecto incierto, solicitar decisión ante bloqueo material. No repetir operaciones no conciliadas. Si falla el instrumento de restauración, conservar backup y resultados previos; no sobrescribir ningún clon. Un identificador de intento separado `L1_RESTORE_BATCH` debe utilizarse solo tras comprobar estado de origen y aprobar el diagnóstico pertinente. Si el instrumento de cotejo se interrumpe después de detener escritores y antes de respaldar, `L1_RESTORE_QUIESCENT=true` verifica explícitamente aplicaciones detenidas y PostgreSQL/JetStream/Redis originales activos, vuelve a comprobar los límites ya aplicados y reanuda el cotejo sin arrancar escritores ni modificar datos. Para detener controladamente solo el stack propio, obtener sus contenedores por label exacto `com.docker.compose.project`, revisar nombres y detenerlos sin down -v, prune ni eliminación de redes o volúmenes.

Archivos de salida: journal, progreso, informe start/resume, manifiesto de entidades y operaciones, restore-result-a.json, respaldos locales bajo restore-a. La evidencia seleccionada de cada interacción incluye hashes, no credenciales ni respaldos de volumen. Las salidas de preparación son diagnósticas y no entran en las tres repeticiones de carga definitivas.

OpenSpec permanece 21/26 y tareas 6.1–6.5 abiertas durante esta intervención. Cualquier ampliación a L2, Rev-III-008, SSE masiva, generación de tráfico, caracterización y ratificación de cierre sigue su autorización respectiva.
