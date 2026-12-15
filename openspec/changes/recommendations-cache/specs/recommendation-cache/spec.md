# Spec Delta

## Purpose

Reducir las lecturas repetidas de recomendaciones y candidatos con vigencia, invalidación y degradación controladas, preservando la privacidad y la autoridad transaccional del Core.

## ADDED Requirements

### Requirement: Caché de lectura con frescura acotada

Recommendations SHALL aplicar Cache-Aside sobre datos derivados con TTL configurable por tipo. Las entradas vencidas o invalidadas se vuelven a cargar desde su fuente autorizada. Una repoblación concurrente SHALL respetar la revisión ya invalidada y el límite de frescura documentado.

Trazabilidad — RNF-010, AMB-012, OBS-008.

#### Scenario: Acierto, expiración e invalidación

- **GIVEN** una entrada vigente y el origen disponible.
- **WHEN** se consulta con acierto, después de expirar y tras una invalidación por NATS en ejecuciones separadas.
- **THEN** el acierto reutiliza la entrada y los fallos cargan desde el origen sin servir la revisión invalidada.

Criterio — CA-RNF-010-01.

#### Scenario: Cambio de minuto con datos de lectura reutilizables

- **GIVEN** candidatos y tramos de popularidad todavía vigentes y un ranking del minuto anterior.
- **WHEN** se consulta después del cambio de minuto.
- **THEN** el ranking anterior vence y se evalúa la nueva ventana a partir de dependencias compatibles y vigentes.

Criterio — CA-RNF-010-01, REV-II-001.

#### Scenario: Repoblación concurrente y mensajes reordenados

- **GIVEN** una lectura antigua que aún no escribió en caché y una invalidación más reciente.
- **WHEN** la lectura intenta poblar la caché tras la invalidación y luego llega una invalidación anterior.
- **THEN** la entrada anterior no vuelve a ser visible ni se reduce la versión de invalidación.

Criterios — CA-RNF-010-01, OBS-008.

### Requirement: Aislamiento y política por tipo

Las entradas personalizadas SHALL quedar aisladas por identidad y sujetas a autorización vigente. La política de cada dato SHALL identificar origen, ubicación, TTL, invalidación y degradación, y justificar caché de cliente, CDN, proceso y distribución.

Trazabilidad — RNF-010, AMB-012.

#### Scenario: Consultas de Clientes distintos

- **GIVEN** dos Clientes con resultados distintos y la caché activa.
- **WHEN** ambos solicitan el mismo tipo de dato de forma consecutiva.
- **THEN** cada respuesta corresponde a su propia identidad.

Criterio — CA-RNF-010-02.

#### Scenario: Cotejo de la política

- **WHEN** se compara la configuración con la matriz de políticas de Etapa II.
- **THEN** cada dato cacheable tiene origen, ubicación, TTL e invalidación trazables y las ubicaciones excluidas tienen una justificación.

Criterio — CA-RNF-010-04.

### Requirement: Degradación acotada e inventario autoritativo

Si Redis falla, Recommendations SHALL recurrir a su origen únicamente dentro de los límites configurados y comunicar indisponibilidad al superar esos límites. Reservas y confirmaciones SHALL decidir su vigencia e inventario mediante las guardas transaccionales de Ticketing en PostgreSQL.

Trazabilidad — RNF-010, RNF-018, AMB-012, RN-001, RN-002, RN-004, RN-009.

#### Scenario: Origen protegido ante caída de Redis

- **GIVEN** Redis indisponible y solicitudes concurrentes por debajo y por encima del límite.
- **WHEN** las solicitudes piden datos cacheables desde más de una instancia.
- **THEN** se sirve únicamente el fallback admitido, el exceso recibe un error controlado y las consultas al origen permanecen dentro del presupuesto global.

Criterio — CA-RNF-010-03.

#### Scenario: Medición de un acierto y una recomposición

- **WHEN** se observa un acierto válido de ranking y se fuerza luego una recomposición por fallo de caché.
- **THEN** la telemetría separa accesos Redis, lecturas de guarda, recomposiciones, admisiones y sentencias SQL ejecutadas.

Criterios — CA-RNF-010-03, REV-II-002.

#### Scenario: Reemplazo mientras se consume la cuota

- **GIVEN** una instancia con permisos activos y solicitudes ya admitidas.
- **WHEN** se reinicia o se solapa con un reemplazo durante la misma ventana de admisión.
- **THEN** las instancias comparten el mismo presupuesto persistido, los permisos ocupados no se duplican y la medición distingue admisión de ejecución.

Criterios — CA-RNF-010-03, REV-II-003.

#### Scenario: Asiento vendido pese a una lectura obsoleta

- **GIVEN** un dato de lectura obsoleto sembrado en Redis que muestra disponible un asiento ya vendido.
- **WHEN** se intenta reservar ese asiento.
- **THEN** Ticketing rechaza según PostgreSQL y se conserva un único ticket activo.

Criterio — CA-RNF-018-01.

#### Scenario: Confirmación con reserva vencida

- **GIVEN** una vista obsoleta en Redis y una reserva vencida en PostgreSQL.
- **WHEN** se intenta confirmar la compra.
- **THEN** se rechaza sin reconsumir inventario ni emitir tickets.

Criterio — CA-RNF-018-02.
