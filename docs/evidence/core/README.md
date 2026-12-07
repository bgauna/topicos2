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
