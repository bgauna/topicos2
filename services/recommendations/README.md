# Recommendations — Bloque 1

La base propietaria `recommendations_db` usa dos roles. `recommendations_migrator` posee los esquemas `app` y `migration`. `recommendations_runtime` conecta, lee e inserta preferencias y solo puede actualizar categorías y revisión. La lista vacía actualiza el perfil y conserva su revisión. Repetir el aprovisionamiento conserva las credenciales instaladas. Provisionar sobre una instancia con las bases propietarias del Core ya aisladas, conforme a [infraestructura](../../infra/README.md).

## Arranque local

1. Configurar `RECOMMENDATIONS_DB_HOST`, `RECOMMENDATIONS_DB_PORT`, `RECOMMENDATIONS_MIGRATION_PASSWORD` y `RECOMMENDATIONS_RUNTIME_PASSWORD`. Usar dos contraseñas diferentes de 32 caracteres como mínimo.
2. Con credenciales administrativas disponibles solo para la operación de provisión mediante `POSTGRES_USER` y `POSTGRES_PASSWORD`, ejecutar `npm run provision -w @ticketera/recommendations`. Ejecutar luego `npm run migrate -w @ticketera/recommendations` con la credencial del migrador.
3. Para el proceso de servicio, suministrar solo la credencial de ejecución, `RECOMMENDATIONS_JWT_ISSUER`, `RECOMMENDATIONS_JWT_AUDIENCE`, `RECOMMENDATIONS_JWT_PUBLIC_KEYS`, `RECOMMENDATIONS_IDENTITY_ORIGIN`, `RECOMMENDATIONS_IDENTITY_SERVICE_TOKEN` y `RECOMMENDATIONS_INTERNAL_CLIENTS`. Configurar los parámetros de escucha y TLS del Core si corresponde. Ejecutar `npm run start -w @ticketera/recommendations`.
4. En Identity, autorizar al cliente de servicio `recommendations` con el permiso `identity:authorization:read`. En Recommendations, autorizar el cliente `api-gateway` con `recommendations:preferences:read` y `recommendations:preferences:write`. En Gateway, configurar `GATEWAY_RECOMMENDATIONS_ORIGIN` y `GATEWAY_RECOMMENDATIONS_SERVICE_TOKEN`. Usar tokens distintos por relación. Conservar las credenciales fuera de Git.

El perímetro ofrece liveness y preferencias propias `GET/PUT /api/v1/recommendations/preferences`. Cada solicitud comprueba los privilegios vigentes del Cliente mediante Identity. `categories: []` vacía la selección. Los DTO de ranking y exportación se documentan como reservados en el [contrato OpenAPI](../../packages/contracts/openapi/recommendations.json).

La selección no vacía usa el contrato `categoryDirectory.containsAll(categories, context)`. Recibe categorías canónicas y devuelve si todas existen en el catálogo público proyectado. Un adaptador ausente o indisponible genera HTTP 503 sin persistir cambios. Las pruebas de este bloque inyectan un directorio controlado. El Bloque 2 conectará la proyección local. El arranque estándar de este bloque permite consultar y vaciar preferencias.

## Pruebas

`npm run test:integration -- services/recommendations/test/preferences.integration.js` ejecuta aprovisionamiento, migraciones, permisos, SQL transaccional y las rutas HTTP con PostgreSQL real. Usa el contenedor aislado del Core por defecto. Las pruebas de autorización usan el adaptador HTTP de Identity y tokens válidos con un registro controlado de privilegios para inyectar revocaciones.
