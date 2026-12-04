# Ticketera virtual

Trabajo Final de Tópicos II — 2026. Responsables: **Briant + Fernando**.

Proyecto de una plataforma de venta de entradas para eventos. El Cliente consulta eventos, reserva y compra tickets. El Event Owner administra y publica sus eventos. El Administrador gestiona usuarios, roles y operaciones autorizadas. El objetivo es mantener la integridad del inventario bajo concurrencia y ampliar el sistema con recomendaciones, devoluciones y venta masiva.

**Estado actual.** La Fase 0 está cerrada y la planificación de la Etapa I está aprobada e integrada en `stage/core-ticketing` mediante el PR documental #3. El change activo es `core-ticketing`. Las fundaciones del monorepo y su cierre están integrados mediante los PR #4 y #5. G02 incorpora la infraestructura local de PostgreSQL y NATS JetStream y los objetos piloto por propietario. Las etapas II y III corresponden a incrementos posteriores. [Cierre de Fase 0](docs/preparation/closure.md) · [Verificación del entorno](docs/preparation/environment.md)

## Arquitectura y etapas

La arquitectura aceptada separa responsabilidades por servicio. La Web consume APIs a través del Gateway. Identity gestiona identidad y roles. Catalog administra eventos. Ticketing es propietario de inventario, reservas y compras, con PostgreSQL como fuente de verdad. Los servicios persistentes usan bases propias. Los casos asíncronos usan NATS JetStream y Transactional Outbox según el diseño.

| Etapa | Change previsto | Alcance |
| --- | --- | --- |
| I · Core | `core-ticketing` | Web Vue, Gateway, Identity, Catalog y Ticketing. Identidad, eventos, inventario, reservas, compra y observabilidad. |
| II · Recomendaciones y caché | `recommendations-cache` | Recommendations, preferencias, proyecciones, Redis y vistas de recomendaciones. |
| III · Escalabilidad | `scalable-sales` | Waiting Room, colas y SSE. Devoluciones en Ticketing, búsqueda avanzada en Catalog y pruebas de estrés. |

Cada etapa se gestiona como un solo change de OpenSpec. Consulta el [panorama de arquitectura](docs/architecture/overview.md), los [ADR aceptados](docs/architecture/adr/README.md) y los [controles de auditoría](docs/architecture/review-controls.md).

## Stack aprobado

- JavaScript vanilla ES6+ con ESM, Node.js **24.22.3 LTS**, Express, Vue 3 y Vite.
- PostgreSQL, Sequelize, NATS con JetStream, Redis desde II, Docker y Docker Compose.
- JWT, bcrypt, Zod, OpenAPI, Swagger UI, Pino y Server-Sent Events desde III.
- Vitest, Supertest, Testcontainers y k6 en III. npm y npm Workspaces, Git, GitHub, GitHub Actions, ESLint, Prettier y OpenSpec.

## Estructura

**Presente:** `docs/` contiene la consigna, requisitos, arquitectura, bitácora y preparación. [OpenSpec](openspec/) contiene la configuración y el [change activo `core-ticketing`](openspec/changes/core-ticketing/). `openspec/specs/` es el destino de las especificaciones principales tras su incorporación autorizada. [.agents/skills/](.agents/skills/) contiene la integración de Codex. En la raíz están esta guía, las instrucciones y la configuración básica de desarrollo.

**Objetivo conceptual** según [ADR-002](docs/architecture/adr/ADR-002.md):

| Rutas previstas | Etapa o finalidad |
| --- | --- |
| `apps/api-gateway/`, `apps/web/` | I · Entrada de APIs y Web. |
| `services/identity/`, `services/catalog/`, `services/ticketing/` | I · Servicios del Core. |
| `services/recommendations/` | II · Recomendaciones. |
| `services/waiting-room/` | III · Sala de espera. |
| `packages/contracts/`, `infra/` | Contratos y configuración de infraestructura a medida que se autoricen. |
| `.github/workflows/`, `tests/load/` | Automatización de CI en el incremento correspondiente y cargas completas en III. |

Estas rutas futuras se materializarán mediante tareas autorizadas. G01 materializa los seis workspaces del Core. Su implementación funcional corresponde a los grupos de cada componente.

## Preparar el entorno

1. Desde la raíz, activa **Node.js 24.22.3** con tu gestor de versiones o con la distribución oficial disponible para tu sistema. [.nvmrc](.nvmrc) fija la versión, y su lectura depende del gestor. Con un gestor compatible que ya tenga la versión instalada, usa `nvm use` si reconoce `.nvmrc`; en Windows con nvm-windows, indica la versión explícitamente con `nvm use 24.22.3`. El archivo por sí solo no instala ni cambia Node.js.
2. Comprueba la versión efectiva en una terminal convencional. En PowerShell, `Get-Command node` y `where.exe node` ayudan a identificar qué ejecutable tiene prioridad. La instalación de Node.js 24.22.3 se comprobó en I-005. La disponibilidad de Docker se comprueba por equipo antes de iniciar el trabajo con contenedores. [Registro de I-005](docs/preparation/environment.md#i-005--verificación-de-solo-lectura)
3. Comprueba Git, npm, Docker CLI, Docker Compose, el motor de Docker y OpenSpec 2.2.0 con los comandos de abajo. Usa `openspec.cmd` si Windows restringe el shim de PowerShell. La guía de contribución explica cómo usar las skills y la configuración existente.

```text
node --version
npm --version
git --version
docker --version
docker compose version
docker info
docker ps
openspec --version
openspec list
```

El manifiesto raíz y el workflow de CI usan la versión de Node.js fijada en `.nvmrc`. [.nvmrc](.nvmrc) · [Distribución oficial Node.js 24.22.3 LTS](https://nodejs.org/en/download/archive/v24.22.3) · [Contribución y uso de OpenSpec](CONTRIBUTE.md)

## Comandos de desarrollo de G01

| Comando | Comprobación |
| --- | --- |
| `npm ci` | Instala las dependencias a partir del lockfile y enlaza los workspaces. |
| `npm run lint` | Comprueba los archivos JavaScript de G01. |
| `npm run format:check` | Comprueba formato de código, manifiestos y configuración de CI. |
| `npm run config:check` | Verifica la coincidencia entre `.nvmrc`, el manifiesto raíz y Node.js en ejecución. |
| `npm test` | Ejecuta las pruebas unitarias de los contratos de configuración. |
| `npm run openspec:check` | Valida estrictamente `core-ticketing` con OpenSpec 2.2.0 incluido en el lockfile. |

[Bitácora de G01](docs/bitacora/I-006.md)

## Infraestructura local de G02

G02 incorpora PostgreSQL y NATS JetStream en Docker Compose, con volúmenes separados, red privada y bases propietarias para Identity, Catalog y Ticketing. Consulta el [procedimiento comprobado](infra/README.md) para arrancar, migrar, verificar aislamiento y retomar el entorno conservando sus datos.

## Documentación

- [Consigna académica](docs/sources/trabajo-final-topicos-ii-2026.pdf) y [requisitos consolidados](docs/requirements.md).
- [Guía de contribución](CONTRIBUTE.md) e [instrucciones para agentes](AGENTS.md).
- [Índice de bitácora](docs/bitacora/indice.md) y [plantilla](docs/bitacora/plantilla.md).
