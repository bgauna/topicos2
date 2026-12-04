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
npm run infra -- bootstrap ticketera-g02-local
npm run infra -- migrate ticketera-g02-local
npm run infra -- verify-owners ticketera-g02-local
npm run infra -- verify-recovery ticketera-g02-local
```

El nombre de proyecto separa redes, contenedores, volúmenes y configuración. Para repetir el procedimiento desde cero, elegir otro nombre, con letras minúsculas, números y guiones. Las pruebas de almacenamiento y recuperación reinician dependencias del proyecto indicado, así que deben ejecutarse de forma exclusiva sobre un proyecto piloto aislado.

`init` genera en `infra/.env.<proyecto>` ocho credenciales hexadecimales distintas y se niega a sobrescribir un archivo existente. El archivo es local e ignorado en Git. [.env.example](.env.example) enumera las variables. Conservar ese archivo junto con el acceso al volumen. `config` valida la configuración sin imprimirla. El servicio PostgreSQL autentica por TCP con SCRAM y `up` espera una consulta SQL real. NATS espera la salud de JetStream en un endpoint de monitoreo local al contenedor.

## Bases, roles y migraciones

| Base           | Rol de migración     | Rol de ejecución    |
| -------------- | -------------------- | ------------------- |
| `identity_db`  | `identity_migrator`  | `identity_runtime`  |
| `catalog_db`   | `catalog_migrator`   | `catalog_runtime`   |
| `ticketing_db` | `ticketing_migrator` | `ticketing_runtime` |

`core_admin` administra la instancia y provisiona bases, roles y permisos. Cada migrador es propietario de los esquemas `app` y `migration` de su base y puede modificar sus objetos. Cada rol de ejecución puede conectar a su propia base y hacer DML sobre tablas futuras de `app` creadas por su migrador. Su acceso a secuencias de ese esquema permite insertar IDs generados. Los roles propietarios carecen de acceso a las otras dos bases y de privilegios de administración de la instancia. El usuario de NATS `infra` se reserva para la comprobación de infraestructura. Sujetos, ACL de aplicación y productores de eventos pertenecen a sus grupos.

La imagen de PostgreSQL inicializa el clúster y la cuenta de infraestructura al encontrar el volumen vacío. El comando `bootstrap` es explícito y repetible, también con un volumen existente. Crea objetos ausentes, aplica los permisos previstos y conserva las contraseñas ya provisionadas. No usar `init` para intentar rotarlas en un entorno existente.

`migrate` ejecuta SQL versionado desde el workspace dueño, con transacción y guarda por base. El cambio y su fila en `migration."SequelizeMeta"` se confirman juntos. La tabla registra el nombre del archivo y puede usarse como almacenamiento de metadatos por una futura configuración de Sequelize con ese esquema y nombre. G02 ejecuta los pilotos con el cliente `psql` de la imagen oficial. Los modelos y el ejecutor de migraciones Sequelize de las aplicaciones quedan para sus grupos.

## Verificaciones y recuperación

- `verify-storage` registra una fila piloto en PostgreSQL y un mensaje con confirmación de JetStream en `G02_PILOT`, sobre `g02.pilot.storage`. Reinicia cada dependencia por separado, comprueba el dato tras el reinicio y verifica que la otra respondió con la misma instancia. La prueba usa un stream acotado de almacenamiento en archivo. `CORE_EVENTS` y la publicación del dominio corresponden a G13.
- `verify-owners` prueba DDL del migrador, DML del rol de ejecución, denegación de DDL y de lectura de metadatos al rol de ejecución, y denegación de conexión a bases ajenas para ambos roles. Usa credenciales reales y compara el motivo del rechazo.
- `verify-recovery` comprueba los datos y versiones existentes, repite el bootstrap y las migraciones, reinicia PostgreSQL y verifica de nuevo datos, versiones y permisos.

Detener y retomar conservando el archivo de configuración y los volúmenes:

```text
npm run infra -- stop ticketera-g02-local
npm run infra -- up ticketera-g02-local
npm run infra -- verify-recovery ticketera-g02-local
```

Los resultados son comprobaciones de dependencias reales y objetos piloto. La CI inicial de G01 conserva las verificaciones unitarias y documentales. Estas verificaciones con Docker se ejecutan explícitamente con `npm run infra`.
