# G02 · Infraestructura propietaria del Core

Compose inicia PostgreSQL y NATS JetStream en una red interna. Cada dependencia tiene su propio volumen y carece de puertos publicados en el host. El cliente oficial de NATS se ejecuta bajo demanda en esa red. Los workspaces de aplicación se incorporan a la topología cuando sus grupos entreguen procesos funcionales.

## Arranque comprobado

Desde la raíz, usar Node.js 24.22.3, npm y Docker Compose con un motor de contenedores Linux disponible. Antes del primer arranque comprobar `docker version`, `docker info`, `docker ps`, `docker compose version` y `docker run --rm hello-world`.

```text
npm ci
npm run infra -- init ticketera-g02-local
npm run infra -- config ticketera-g02-local
npm run infra -- up ticketera-g02-local
npm run infra -- status ticketera-g02-local
npm run infra -- verify-storage ticketera-g02-local
npm run infra -- provision-stream ticketera-g02-local
npm run infra -- bootstrap ticketera-g02-local
npm run infra -- migrate ticketera-g02-local
npm run infra -- verify-owners ticketera-g02-local
npm run infra -- verify-recovery ticketera-g02-local
```

El nombre de proyecto separa redes, contenedores, volúmenes y configuración. Para repetir el procedimiento desde cero, elegir otro nombre, con letras minúsculas, números y guiones. Las pruebas de almacenamiento y recuperación reinician dependencias del proyecto indicado, así que deben ejecutarse de forma exclusiva sobre un proyecto piloto aislado.

`init` genera en `infra/.env.<proyecto>` once credenciales hexadecimales distintas y se niega a sobrescribir un archivo existente. El archivo es local e ignorado en Git. [.env.example](.env.example) enumera las variables. En un entorno anterior, conservar las credenciales y volúmenes existentes y agregar los tres valores NATS nuevos, independientes y de 48 caracteres hexadecimales, antes de recrear el contenedor NATS. `config` valida la configuración sin imprimirla. PostgreSQL autentica por TCP con SCRAM y `up` espera una consulta SQL real. NATS espera la salud de JetStream en un endpoint de monitoreo local al contenedor.

## Bases, roles y migraciones

| Base           | Rol de migración     | Rol de ejecución    |
| -------------- | -------------------- | ------------------- |
| `identity_db`  | `identity_migrator`  | `identity_runtime`  |
| `catalog_db`   | `catalog_migrator`   | `catalog_runtime`   |
| `ticketing_db` | `ticketing_migrator` | `ticketing_runtime` |

`core_admin` administra la instancia y provisiona bases, roles y permisos. Cada migrador es propietario de los esquemas `app` y `migration` de su base y puede modificar sus objetos. Cada rol de ejecución puede conectar a su propia base y hacer DML sobre tablas futuras de `app` creadas por su migrador. Su acceso a secuencias de ese esquema permite insertar IDs generados. Los roles propietarios carecen de acceso a las otras dos bases y de privilegios de administración de la instancia. El usuario de NATS `infra` administra el stream y comprueba la infraestructura. Los publicadores se autentican por separado y cada uno tiene su subject de escritura y su prefijo de respuestas.

La imagen de PostgreSQL inicializa el clúster y la cuenta de infraestructura al encontrar el volumen vacío. El comando `bootstrap` es explícito y repetible, también con un volumen existente. Crea objetos ausentes, aplica los permisos previstos y conserva las contraseñas ya provisionadas. No usar `init` para intentar rotarlas en un entorno existente.

`migrate` ejecuta SQL versionado desde el workspace dueño, con transacción y guarda por base. El cambio y su fila en `migration."SequelizeMeta"` se confirman juntos. La tabla registra el nombre del archivo y puede usarse como almacenamiento de metadatos por una futura configuración de Sequelize con ese esquema y nombre. G02 ejecuta los pilotos con el cliente `psql` de la imagen oficial. Los modelos y el ejecutor de migraciones Sequelize de las aplicaciones quedan para sus grupos.

## Verificaciones y recuperación

- `verify-storage` registra una fila piloto en PostgreSQL y un mensaje con confirmación de JetStream en `G02_PILOT`, sobre `g02.pilot.storage`. Reinicia cada dependencia por separado, comprueba el dato tras el reinicio y verifica que la otra respondió con la misma instancia. La prueba usa un stream acotado de almacenamiento en archivo.
- `provision-stream` crea o verifica `CORE_EVENTS` y el consumidor duradero de integración. Mantiene 7 días de retención, 256 MiB, almacenamiento en archivo, descarte de nuevas publicaciones al saturar, ventana de deduplicación de 2 minutos y una réplica de desarrollo. Si detecta deriva de configuración, se detiene antes de modificar recursos existentes.
- `verify-owners` prueba DDL del migrador, DML del rol de ejecución, denegación de DDL y de lectura de metadatos al rol de ejecución, y denegación de conexión a bases ajenas para ambos roles. Usa credenciales reales y compara el motivo del rechazo.
- `verify-recovery` comprueba los datos y versiones existentes, repite el bootstrap y las migraciones, reinicia PostgreSQL y verifica de nuevo datos, versiones y permisos.

El control `verify-migration-rollback` exige indicar un nombre de proyecto piloto aislado y usa `identity_migrator` contra PostgreSQL real. Antes de la prueba comprueba que cada base conserve solo el dato y la versión del piloto. Las dos fixtures se encuentran en `infra/postgres/fixtures/`, fuera de las rutas que recorre `migrate`.

```text
npm run infra -- verify-migration-rollback ticketera-g02-local
```

La prueba ejecuta DDL y DML dentro de `migrate.sql` y provoca una división por cero. Exige la marca de llegada a la instrucción fallida, código de salida 3 de `psql` y SQLSTATE `22012`. Con nuevas conexiones comprueba que el objeto y la versión fallidos estén ausentes y compara los datos e historiales previos. Luego ejecuta una versión auxiliar válida dos veces y comprueba un objeto, una fila y una versión. Una transacción final retira únicamente la tabla y las entradas auxiliares identificadas por el ID de la prueba y coteja los tres pilotos originales.

**Condición aprobada en AP-077.** Antes de incorporar las primeras migraciones de negocio de Identity, G04 deberá demostrar que la configuración efectiva de Sequelize reconoce el historial de las migraciones piloto, preserva su versionado y evita volver a ejecutar migraciones aplicadas.

Detener y retomar conservando el archivo de configuración y los volúmenes:

```text
npm run infra -- stop ticketera-g02-local
npm run infra -- up ticketera-g02-local
npm run infra -- verify-recovery ticketera-g02-local
```

Los resultados corresponden a dependencias reales y objetos piloto. La CI conserva las verificaciones unitarias y documentales de G01 en un job separado.

## Checkouts Windows

`.gitattributes` fija LF para los tipos de archivo ejecutables y de configuración, más la documentación Markdown de `infra/` que comprueba Prettier. La regla funciona también con `core.autocrlf=true`. Un checkout existente puede conservar CRLF porque aplicar los atributos no reescribe por sí solo los archivos locales.

Antes de actualizarlo, revisar `git status --short`, el diff de trabajo y el índice. Para preservar cambios pendientes y preferencias, preparar una copia temporal separada con los atributos vigentes o un checkout nuevo del commit cuando esté publicado. No ejecutar una restauración indiscriminada ni una renormalización global. Verificar con `git check-attr text eol -- <ruta>`, `git ls-files --eol -- <ruta>` y `npm run format:check`.

## Verificación en CI

El job **Infraestructura del Core** ejecuta estos comandos en Linux con un proyecto Compose propio de la corrida y el intento. La etapa final detiene las dependencias aunque falle una comprobación, siempre que se haya generado la configuración local. Si no se crearon contenedores, la CLI lo informa. Un fallo real durante la detención mantiene el código de error. Los archivos locales de credenciales y los volúmenes del runner no se publican como artefactos.

## Waiting Room en el Bloque 3

Waiting Room escucha en el puerto interno 3005 con TLS. Su base `waiting_room_db` tiene un migrator de hasta dos conexiones y un runtime de hasta ocho. Cada instancia runtime abre hasta cuatro conexiones. Configurar conjuntamente `WAITING_ROOM_MIGRATION_PASSWORD` y `WAITING_ROOM_RUNTIME_PASSWORD` para que el bootstrap cree roles y esquema. Ejecutar `node services/waiting-room/scripts/migrate.js` con la credencial de migración antes del arranque del runtime. `coreProject` ejecuta esta secuencia en la prueba de Compose.

Gateway autentica el salto hacia Waiting Room con credencial propia. Waiting Room verifica JWT y consulta privilegios vigentes de Identity con un permiso de solo lectura. Otra credencial autoriza las operaciones de coordinación con Ticketing. La activación de alta demanda inicia deshabilitada. Habilitar `WAITING_ROOM_ALLOW_ACTIVATION=true` solo después del despliegue de la guarda sobre todas las réplicas escritoras de Ticketing. Para volver a un binario anterior, drenar el modo masivo y verificar las generaciones retiradas antes de retirar la guarda.

El reparador consulta Ticketing por HTTPS sin retener transacciones durante la llamada. Usa hasta cuatro leases globales de tres segundos y admite hasta 20 llamadas de reconciliación en una ventana de un segundo. Los terminales de generaciones retiradas se conservan al menos 30 días. Las compras y los permisos vinculados a reservas permanecen en el historial.

La migración 002 de Waiting Room incorpora la planificación persistente de despacho e inspección. El asignador revalida el fence y la cabecera entre concesiones. Las revocaciones y las inspecciones debidas tienen prioridad sobre ofertas nuevas, y se aplaza una oferta nueva si otros eventos necesitan reparación y esperan carril. Los registros operativos `waiting-repair-debt` exponen el número de reparaciones debidas (`due`), las que superan cinco segundos (`overdue`) y la antigüedad máxima (`oldest_ms`). Consultar los tiempos y las condiciones de capacidad en [I-035](../docs/bitacora/I-035.md).

## Procesamiento asíncrono en el Bloque 4

Aplicar la migración 010 de Ticketing antes de desplegar los procesos de trabajo. Los proyectos nuevos generan dos secretos hexadecimales independientes mediante `infra init`: `MASS_WORK_PUBLISHER_PASSWORD` y `MASS_WORK_CONSUMER_PASSWORD`. En proyectos existentes deben añadirse con valores nuevos y distintos mediante la configuración local de infraestructura, preservando las demás credenciales. `infra provision-stream` provisiona y coteja `MASS_SALE_WORK` y su consumidor durable `MASS_SALE_WORKERS`. El stream de dominio y el de devoluciones conservan sus políticas.

Ticketing necesita además `TICKETING_WAITING_ROOM_ORIGIN` y `TICKETING_WAITING_ROOM_SERVICE_TOKEN`. La ACL de Waiting Room concede a esa credencial exclusivamente la lectura de páginas de posiciones. El despliegue de Compose del Core configura ambos extremos.

Las rutas de solicitud masiva devuelven 202 después de persistir trabajo y outbox. Los consumidores confirman la señal JetStream tras consultar un resultado terminal durable. Dos carriles comerciales y cuatro de reparación consultan PostgreSQL de forma independiente. El límite de 256 trabajos pendientes es por evento y el avance de cada prefijo se registra en el diario propietario. Los registros `mass-work-debt` exponen cantidad y antigüedad de deuda.
