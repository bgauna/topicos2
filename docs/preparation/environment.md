# Verificación del entorno · P-005 y P-005.1

## P-005.1 · Estado vigente

**Preparación operativa básica completada el 25 de noviembre de 2026.** El bloqueo registrado en P-005 quedó resuelto. La terminal convencional selecciona Node.js 24.22.3 LTS desde la instalación del sistema. Docker responde a las consultas. Quedan pendientes la ejecución efectiva de contenedores y las pruebas de aplicación.

| Comprobación | Terminal convencional · Briant + Fernando | Ejecución de Codex desde el repositorio |
| --- | --- | --- |
| `node --version` | `v24.22.3` | `v24.22.3` |
| `npm.cmd --version` | `11.5.1` | `11.5.1` |
| `openspec.cmd --version` | `2.2.0` | `2.2.0` |
| `openspec.cmd list` | `No active changes found.` | `No active changes found.` |
| `where.exe node` | Resultado no informado. | Primera coincidencia: `C:\Program Files\nodejs\node.exe`. El runtime incluido en Codex aparece después. |
| `docker info` | Resultado no informado. | Docker Desktop respondió con servidor 28.0.4, tres contenedores registrados y cero en ejecución. |
| `docker ps` | Resultado no informado. | Listado vacío, sin contenedores activos. |

Los siete comandos repetidos por Codex terminaron con código 0. El registro de la solicitud y la respuesta está en la [bitácora P-005.1](../bitacora/P-005.1.md).

## P-005 · Antecedente histórico

La tabla y los comandos siguientes corresponden al estado observado durante P-005, antes de la actualización de Node.js.

Comprobaciones realizadas el 25 de noviembre de 2026. **Confirmado** indica un resultado observado. **Pendiente** identifica una acción requerida. **Bloqueado** indica que el requisito no se cumple en el entorno comprobado. **No comprobado** identifica pruebas fuera de esta ejecución.

| Elemento | Estado | Resultado |
| --- | --- | --- |
| Sistema operativo | Confirmado | Windows 11 Home Single Language, 64 bits, compilación 26200. |
| Node.js seleccionado para el proyecto | Confirmado | **24.22.3 LTS Krypton**, reproducible mediante `.nvmrc`. Node.js publica la versión y distribuye binarios para Windows. |
| Node.js seleccionado por el PATH | Bloqueado | La terminal prioriza el ejecutable del sistema **22.14.0**. No cumple la referencia del proyecto ni el mínimo declarado por OpenSpec 2.2.0. |
| Node.js dentro de Codex | Confirmado | **24.22.3** obtenido mediante un ejecutable incluido en Codex. En la sesión también aparece como candidato secundario de resolución. Se usó explícitamente para verificar OpenSpec sin cambiar el PATH. |
| Node.js 24.22.3 en una terminal convencional | Pendiente | No se comprobó una instalación de 24.22.3 accesible fuera de Codex. Activar esa versión y volver a verificar la resolución del ejecutable y OpenSpec. |
| npm | Confirmado | **11.5.1** en el entorno actual. Volver a comprobar al seleccionar Node.js 24.22.3 en una terminal convencional. |
| Git | Confirmado | **2.49.0.windows.1**. |
| Docker CLI | Confirmado | **28.0.4**, build `b8034c0`. |
| Docker Compose | Confirmado | **2.34.0-desktop.1**. |
| Motor Docker | Confirmado | El servidor respondió **28.0.4** y `docker ps` terminó correctamente sin contenedores activos. El bloqueo de conexión registrado en P-004 no se reprodujo. |
| Ejecución de contenedores | No comprobado | La ejecución se limitó a consultas del motor. |
| OpenSpec | Confirmado | **2.2.0**. El manifiesto instalado declara Node.js `>=22.20.0`. El arranque y las consultas funcionaron también bajo el runtime de Node.js 24.22.3 incluido en Codex. |
| Integración de OpenSpec | Confirmado | Perfil `custom`, esquema `spec-driven`, alcance de proyecto y 11 skills en `.agents/skills/`. `bulk-archive` y `onboard` quedan deshabilitados. |
| Aplicación, Compose del proyecto y CI | No comprobado | Los artefactos ejecutables se incorporarán en sus incrementos. |

La identificación de LTS y la disponibilidad del binario se comprobaron en el [anuncio oficial de Node.js 24.22.3](https://nodejs.org/en/blog/release/v24.22.3) y el [archivo de distribución](https://nodejs.org/en/download/archive/v24.22.3). Se seleccionó esa revisión exacta para que `.nvmrc` sea reproducible y satisfaga el mínimo del CLI.

## Comandos y resultados observados

| Consulta | Resultado |
| --- | --- |
| `Get-CimInstance Win32_OperatingSystem` | Identificó Windows, arquitectura y compilación. |
| `node --version`, `Get-Command node -All`, `where.exe node` | El ejecutable convencional 22.14.0 aparece primero. La ejecución explícita de Node.js incluido en Codex devolvió 24.22.3. |
| `npm.cmd --version`, `npm.cmd root -g`, `git --version` | Confirmaron npm, la ubicación necesaria para consultar el manifiesto de OpenSpec y la versión de Git. |
| `docker --version`, `docker compose version`, `docker info --format '{{.ServerVersion}}'`, `docker ps` | Las versiones coincidieron con la tabla. Las dos consultas al motor devolvieron código 0. |
| `openspec.cmd --version`, `openspec.cmd list` | Informaron 2.2.0 y ningún change activo. El éxito de estas consultas con el entorno actual no acredita que Node.js 22.14.0 cumpla el requisito del paquete. |
| `openspec config get profile`, `openspec config get workflows` | Perfil `custom`. Workflows: `propose`, `explore`, `new`, `continue`, `apply`, `update`, `ff`, `sync`, `archive` y `verify`. |
| `openspec list --json`, `openspec list --specs --json`, `openspec list --archived --json` | Con Node.js 24.22.3 de Codex se identificó la raíz correcta, con cero changes activos, cero archivados y cero specs. |
| `openspec validate --all --no-interactive --json`, `openspec schema validate spec-driven` | El CLI informó cero elementos de aplicación y esquema válido. Aún no existe contenido de un change que pueda validarse. |

## Acciones que quedaron pendientes en P-005

Activa Node.js **24.22.3** en una terminal convencional y vuelve a ejecutar `node --version`, `npm --version`, `openspec --version` y `openspec list`. Antes de las tareas que usen contenedores vuelve a comprobar el motor con `docker info` y `docker ps`. Esta comprobación no descargó ni ejecutó imágenes de prueba.

## I-005 · Verificación de solo lectura

El 4 de diciembre de 2026 se verificó el repositorio de I-005 en `C:\Users\Apuntes\Documents\topicos2`, Windows NT `10.0.26300.0`. El registro preserva las comprobaciones anteriores de P-005 y P-005.1. La consulta actual seleccionó `C:\Program Files\nodejs\node.exe`, `C:\Program Files\nodejs\npm.ps1`, `C:\Users\Apuntes\AppData\Roaming\npm\openspec.ps1`, `C:\Program Files\Git\cmd\git.exe` y el cliente `docker.exe` de Docker Desktop. `where.exe node` confirmó la prioridad del ejecutable de la instalación del sistema.

| Comando | Código | Resultado |
| --- | ---: | --- |
| `node --version` | 0 | v24.22.3, coincide con `.nvmrc`. |
| `npm --version` | 0 | 11.5.1. |
| `openspec --version` | 0 | 2.2.0. |
| `git --version` | 0 | 2.49.0.windows.1. |
| `docker --version` | 0 | Cliente 28.0.4. |
| `docker compose version` | 0 | Compose v2.34.0-desktop.1. |
| `docker context show` | 0 | `desktop-linux`. |
| `docker version` | 0 | Cliente y motor 28.0.4. Servidor Docker Desktop 4.40.0, motor Linux. |
| `docker info` | 0 | El motor respondió en el contexto `desktop-linux`. |
| `docker ps` | 0 | El motor respondió y devolvió una lista vacía. |

El informe de continuidad anterior registró `docker ps` con código 1 y un error de conexión al canal `dockerDesktopLinuxEngine`. En I-005 el motor respondió a las consultas. La ejecución efectiva de contenedores sigue pendiente.

Antes de iniciar G02, repetir `docker version`, `docker info`, `docker ps` y `docker compose version`, y ejecutar `docker run --rm hello-world` en una interacción autorizada. Registrar comando, resultado y código de salida antes de iniciar el grupo. La comprobación de `hello-world` puede descargar la imagen. El arranque y la persistencia de PostgreSQL y JetStream reales corresponden a G02. Las aplicaciones funcionales y sus pruebas corresponden a los grupos propietarios. [Condición de entrada a G02](../../openspec/changes/archive/2026-12-07-core-ticketing/tasks.md#2-entorno-propietario-y-arranque)


## I-007 · Condición operativa de G02

La comprobación del 4 de diciembre de 2026 en `feature/core-g02` usó Node.js `24.22.3` desde la instalación del sistema, npm `11.5.1` y OpenSpec `2.2.0`. `.nvmrc` coincide con Node. El contexto de Docker fue `desktop-linux`.

| Consulta | Código | Resultado |
| --- | ---: | --- |
| `node --version`, `npm --version`, `openspec --version` | 0 cada una | Versiones indicadas arriba. |
| `docker context show` | 0 | `desktop-linux`. |
| `docker version` | 0 | Cliente y motor 28.0.4. Docker Desktop 4.40.0 con motor Linux. |
| `docker info` | 0 | Motor consultado en `desktop-linux`. |
| `docker ps` | 0 | Lista vacía antes del ensayo. |
| `docker compose version` | 0 | v2.34.0-desktop.1. |
| `docker run --rm hello-world` | 0 | El motor creó y ejecutó un contenedor y este imprimió el saludo oficial. |

Se cumplió la condición operativa de entrada de G02. El [procedimiento de infraestructura](../../infra/README.md) y la [bitácora I-007](../bitacora/I-007.md) registran por separado el arranque, el aislamiento y la persistencia con motores reales.

## I-007 · Reanudación operativa de G02 (REV-048)

El 5 de diciembre de 2026, en `feature/core-g02`, se comprobó el restablecimiento del motor Linux después de la incidencia del día anterior. La comprobación usó Node.js `24.22.3` (igual a `.nvmrc`) y npm `11.5.1`.

| Comando | Código | Evidencia |
| --- | --- | --- |
| `wsl.exe --version` | 0 | WSL 2.4.13.0; kernel 5.15.167.4-1. |
| `docker version`, `docker desktop version` | 0 ambos | Docker Desktop 4.101.0, compilación 247714. Cliente y motor 29.10.1. El servidor informó `linux/amd64`. |
| `docker info`, `docker context show` | 0 ambos | Contexto `desktop-linux`, 8 CPU y 7,643 GiB de RAM. Cero contenedores y una imagen al iniciar nuestras comprobaciones. |
| `docker ps -a`, `docker image ls` | 0 ambos | Sin contenedores. La única imagen era `hello-world:latest`, ya presente antes de nuestra ejecución. |
| `docker volume ls`, `docker compose ls --all` | 0 ambos | Sin volúmenes ni proyectos Compose al inicio. Los proyectos piloto anteriores no estaban disponibles en ese contexto. |
| `docker compose version` | 0 | Docker Compose v5.8.1. |
| `docker run --rm hello-world` | 0 | El cliente ejecutó el contenedor en el motor Linux y recibió `Hello from Docker!`. |

El inventario refleja el momento de la comprobación. El informe inicial del equipo indicaba cero imágenes. La ausencia de los volúmenes anteriores impidió volver a consultar sus datos. La [bitácora I-007](../bitacora/I-007.md) documenta por separado los resultados del piloto creado al reanudar.
