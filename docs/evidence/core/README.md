# Evidencia del Core

## Mockups académicos

Las capturas corresponden a la entrada independiente `/mockups/`, con datos ficticios. La comprobación automatizada recorre todas las pantallas y selecciona éxito, rechazo, error de API e indisponibilidad por actor.

| Actor | Estado favorable | Indisponibilidad |
| --- | --- | --- |
| Cliente | [Captura](mockups/cliente.png) | [Captura](mockups/cliente-indisponible.png) |
| Event Owner | [Captura](mockups/propietario.png) | [Captura](mockups/propietario-indisponible.png) |
| Administrador | [Captura](mockups/administrador.png) | [Captura](mockups/administrador-indisponible.png) |

Ejecutar `npm run build:web` y `npm run evidence:mockups -w @ticketera/web -- ../../reports/mockups`. El script usa Chromium local; configurar `CHROME_BIN` si no está en una de las rutas habituales.

## Recorridos funcionales y actualización independiente

`npm run test:core` prepara un proyecto Compose aislado, usa imágenes versionadas, genera las identidades TLS del piloto, migra los propietarios, siembra el Administrador y ejecuta los recorridos contra Gateway. El test inspecciona las escrituras propietarias, detiene y reconstruye solo Catalog, registra ambas identidades de imagen y container, y coteja Identity y los datos antes y después. Los resultados y las capturas de este recorrido se publican en el artefacto de CI `core-verificacion`.

Los reportes del artefacto distinguen pruebas unitarias, integración y recorridos de Core. Las capturas funcionales las escribe la prueba de Chromium en `reports/core`. Los mockups nunca se usan como sustituto de las operaciones reales.

La [CI 47846222595](https://github.com/bgauna/topicos2/actions/runs/47846222595) completó los dos jobs sobre `ed0340e`. Sus [reportes y capturas funcionales](https://github.com/bgauna/topicos2/actions/runs/47846222595/artifacts/16071991230) registran los recorridos de los tres actores en un proyecto limpio.

| Comprobación | Resultado observado |
| --- | --- |
| Catalog antes de la actualización | `core-dev`, imagen `c0c27e6770e9`, contenedor `529e8253567c`. |
| Catalog durante la detención | Gateway devolvió 503 para el detalle público. Identity aceptó el inicio de sesión y el diagnóstico administrativo devolvió un resultado parcial. |
| Catalog después de la actualización | `core-compatible-b`, imagen `44983692085a`, contenedor `16e84af658b0`. El detalle volvió a responder 200 con el mismo evento. |
| Identity | Se conservó el mismo contenedor `fbd6d94e2200`, la imagen `77b72c3db4b8` y la hora de arranque. |
| Datos propietarios | Cinco usuarios en Identity, un evento en Catalog, una compra y una entrada en Ticketing. |

El ejercicio reconstruye el mismo código compatible con una etiqueta de versión distinta y prueba su sustitución independiente en Compose.
