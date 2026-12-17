# Recommendations

La base propietaria `recommendations_db` usa tres roles. `recommendations_migrator` posee los esquemas `app` y `migration`. `recommendations_runtime` conecta, lee e inserta preferencias y solo puede actualizar categorías y revisión. `recommendations_rank` lee proyecciones y perfiles y ejecuta la función de admisión. Una sustitución de preferencias cambia la revisión solo cuando cambia el conjunto. Repetir el aprovisionamiento conserva las credenciales instaladas. Provisionar sobre una instancia con las bases propietarias del Core ya aisladas, conforme a [infraestructura](../../infra/README.md).

## Arranque local

1. Configurar `RECOMMENDATIONS_DB_HOST`, `RECOMMENDATIONS_DB_PORT`, `RECOMMENDATIONS_MIGRATION_PASSWORD` y `RECOMMENDATIONS_RUNTIME_PASSWORD` y `RECOMMENDATIONS_RANK_PASSWORD`. Usar tres contraseñas diferentes de al menos 32 caracteres.
2. Con credenciales administrativas disponibles solo para la operación de provisión mediante `POSTGRES_USER` y `POSTGRES_PASSWORD`, ejecutar `npm run provision -w @ticketera/recommendations`. Ejecutar luego `npm run migrate -w @ticketera/recommendations` con la credencial del migrador.
3. Para el proceso de servicio, suministrar las credenciales de ejecución y ranking, `RECOMMENDATIONS_JWT_ISSUER`, `RECOMMENDATIONS_JWT_AUDIENCE`, `RECOMMENDATIONS_JWT_PUBLIC_KEYS`, `RECOMMENDATIONS_IDENTITY_ORIGIN`, `RECOMMENDATIONS_IDENTITY_SERVICE_TOKEN` y `RECOMMENDATIONS_INTERNAL_CLIENTS`. Configurar los parámetros de escucha y TLS del Core si corresponde. Ejecutar `npm run start -w @ticketera/recommendations`.
4. En Identity, autorizar al cliente de servicio `recommendations` con el permiso `identity:authorization:read`. En Recommendations, autorizar el cliente `api-gateway` con `recommendations:preferences:read`, `recommendations:preferences:write` y `recommendations:rank:read`. En Gateway, configurar `GATEWAY_RECOMMENDATIONS_ORIGIN` y `GATEWAY_RECOMMENDATIONS_SERVICE_TOKEN`. Usar tokens distintos por relación. Conservar las credenciales fuera de Git.

El perímetro ofrece liveness y preferencias propias `GET/PUT /api/v1/recommendations/preferences`. Cada solicitud comprueba los privilegios vigentes del Cliente mediante Identity. `categories: []` vacía la selección. El ranking propio se consulta mediante `GET /api/v1/recommendations` y las exportaciones se identifican como internas en el [contrato OpenAPI](../../packages/contracts/openapi/recommendations.json).

La selección no vacía usa el contrato `categoryDirectory.containsAll(categories, context)`. Recibe categorías canónicas y devuelve si todas existen en el catálogo público proyectado. Un adaptador ausente o indisponible genera HTTP 503 sin persistir cambios. El servidor consulta la generación activa en su propia base. Si la captura o el estado del propietario resultan inciertos, la selección no vacía devuelve HTTP 503. Consultar y vaciar opciones sigue disponible.

## Pruebas

`npm run test:integration -- services/recommendations/test/preferences.integration.js` ejecuta aprovisionamiento, migraciones, permisos, SQL transaccional y las rutas HTTP con PostgreSQL real. Usa el contenedor aislado del Core por defecto. Las pruebas de autorización usan el adaptador HTTP de Identity y tokens válidos con un registro controlado de privilegios para inyectar revocaciones.

## Proyección y exportaciones

Usar la capa optativa `infra/recommendations.compose.yaml` sobre el Compose del Core. Ejecutar las migraciones propietarias y aprovisionar los exportadores con `npm run provision -w @ticketera/owner-snapshot -- catalog` y su equivalente para `ticketing`. Proveer la contraseña de cada rol según el archivo Compose. Configurar el durable definido en `infra/nats/recommendations-consumer.json` sobre `CORE_EVENTS` con la credencial operativa de infraestructura. Los productores conservan sus credenciales y arrancan aunque Recommendations esté detenido.

El exportador admite una materialización por propietario con 15 segundos de tiempo de transacción, conexión dedicada y lotes acotados. La lectura de páginas admite dos solicitudes por segundo por propietario, hasta 100 filas y 256 KiB por página. Recommendations coteja filas, bytes y SHA-256 de los manifiestos. El directorio se habilita tras verificar la captura, combinar los snapshots con el diario y activar una generación en una transacción local.

La captura identifica cada stream por su instante de creación de JetStream y su secuencia. Si Infraestructura recrea `CORE_EVENTS`, debe volver a provisionar el durable `RECOMMENDATIONS` con su configuración aprobada. El servicio vuelve a enlazar el durable y reconstruye desde los propietarios. Una candidatura iniciada sobre el stream anterior queda abandonada. La cuarentena conserva por separado las secuencias reutilizadas.

El ranking usa la política `v1`. La respuesta incluye el minuto UTC evaluado, el modo del perfil y hasta 20 resultados con factores y aportes redondeados por separado a puntos base. PostgreSQL verifica la generación, la revisión global, la revisión del perfil y el reloj antes de responder. Una proyección incierta o un corte de frescura devuelve 503. Recommendations consulta a Identity para autorización y calcula los resultados con datos de su propia base.

## Caché y control de carga

Redis usa la imagen fijada en `infra/recommendations.compose.yaml`, escucha en la red interna y aplica ACL al prefijo `rc:*`. El usuario de aplicación ejecuta únicamente los comandos necesarios para leer, escribir y aplicar la barrera. Configurar `RECOMMENDATIONS_REDIS_URL` y `RECOMMENDATIONS_REDIS_PASSWORD` fuera de Git. El servidor de caché usa memoria acotada de 96 MiB y no persiste datos de ranking.

| Dato           | TTL inicial y alcance                                                                                                |
| -------------- | -------------------------------------------------------------------------------------------------------------------- |
| Ranking propio | 60 s como techo. Se acota también al próximo minuto UTC, al inicio más próximo y al vencimiento de las dependencias. |
| Candidatos     | 120 s. Atributos públicos por generación y época global.                                                             |
| Popularidad    | 300 s. Tramos con cierre de minuto por generación, época global y cobertura de cinco minutos.                        |
| Preferencias   | PostgreSQL directo. La actualización y su invalidación comparten transacción.                                        |

Se puede reducir el TTL de ranking con `RECOMMENDATIONS_RANK_TTL`. `RECOMMENDATIONS_CANDIDATES_TTL` y `RECOMMENDATIONS_POPULARITY_TTL` permiten un máximo de 300 segundos. El TTL conserva su fecha de origen. La guarda PostgreSQL sigue activa ante un acierto Redis. Al recuperar Redis se rota el espacio de claves y se aplican las invalidaciones pendientes para ese espacio antes de habilitarlo.

El rol `recommendations_rank` tiene un límite de ocho conexiones físicas. PostgreSQL decide cada recibo bajo una guarda durable, con 40 admisiones en una ventana móvil de un segundo y cuatro carriles de 10. Cada carril admite dos sesiones de ejecución. Cada recibo permite una consulta de guarda y hasta una consulta consolidada, con un presupuesto SQL de negocio de 300 ms. La conexión se descarta al interrumpir una consulta y el servidor libera su exclusión al terminar la sesión. Un cambio del arranque del primario suspende admisiones hasta que se verifique continuidad del registro. El fallo o exceso de cuota devuelve 503. La caída de Redis conserva este mismo control.

Los registros de `ranking_metrics` informan series por clase, resultado y tipo, con contadores y tiempos acumulados y máximos. Las etiquetas carecen de identificadores de Clientes, compras, snapshots y claves Redis. Los permisos en vuelo se agregan sumando la muestra de cada instancia. Las adquisiciones, denegaciones y recibos sin ejecución se cuentan separadamente de las consultas efectivas.

### Recuperación de admisión PostgreSQL (REV-II-011)

Ante un reinicio o cambio de primario, el ranking responde 503 mientras el arranque vigente difiera del marcador durable. El operador de PostgreSQL debe confirmar un único primario y aislar el anterior, pausar la limpieza de recibos y cotejar el marcador, el último recibo y el historial de restauración o promoción. La fecha del servidor debe haber superado en al menos un segundo la última admisión registrada. Comprobar que el rol `recommendations_rank` conserva ocho conexiones como límite y que no hay sesiones con permisos de admisión ocupados. Si falta el último recibo o no puede demostrarse continuidad, conservar la suspensión y elevar el incidente.

Con evidencia suficiente y autorización humana, ejecutar como propietario de la base esta sentencia parametrizada, dentro de una transacción. El primer parámetro es el marcador anterior comprobado. El segundo es el nuevo arranque verificado. Confirmar una sola fila actualizada y conservar sus valores como evidencia operativa.

```sql
UPDATE app.ranking_admission_clock AS marker
SET primary_started_at = $2::timestamptz
WHERE singleton
  AND marker.primary_started_at = $1::timestamptz
  AND $2::timestamptz = pg_postmaster_start_time()
  AND NOT pg_is_in_recovery()
  AND clock_timestamp() >= marker.last_granted_at + interval '1 second'
  AND marker.last_granted_at = (SELECT max(admitted_at) FROM app.ranking_admission)
  AND NOT EXISTS (
    SELECT FROM pg_locks
    WHERE locktype='advisory' AND classid=710024004 AND objsubid=2 AND granted
  )
RETURNING marker.primary_started_at, marker.last_granted_at;
```

Conservar íntegros los recibos y la marca horaria. Después de confirmar, verificar una lectura admitida con nueva identidad de solicitud y el rechazo al repetir un recibo conservado. Confirmar salud de la proyección antes de declarar recuperado el endpoint. El ensayo local cubre un reinicio del mismo PostgreSQL con su registro durable. La prueba operativa de un failover distribuido requiere un entorno con réplica y evidencia de aislamiento del primario anterior.
