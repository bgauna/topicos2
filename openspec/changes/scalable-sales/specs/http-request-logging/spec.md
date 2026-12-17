# Delta — Registro de canales SSE

## ADDED Requirements

### Requirement: Apertura y cierre medidos por separado

Gateway y Waiting Room SHALL registrar en Pino el resultado y tiempo hasta aceptación o rechazo desde la recepción, incluyendo autenticación y autorización. Tras una apertura, SHALL registrar por separado el cierre, su motivo y la duración del canal. La correlación no incluye tokens ni credenciales.

Trazabilidad — RNF-009, RNF-013, AMB-011, ADR-010, OBS-011.

#### Scenario: Instantes controlados de apertura y cierre

- **WHEN** se establece un canal autenticado con instantes conocidos de recepción, aceptación y finalización.
- **THEN** el registro de apertura precede a la entrega inicial y mide recepción a aceptación, y el registro de cierre mide aceptación a finalización.

Criterios — CA-RNF-009-02.

#### Scenario: Rechazo y cierre con credenciales de prueba

- **WHEN** se inspeccionan la URL y los registros de una apertura exitosa, un rechazo y un cierre.
- **THEN** los logs permiten correlacionar los resultados sin exponer contraseñas, bearer ni credenciales internas, y conservan la medición HTTP convencional aplicable.

Criterios — CA-RNF-009-01, CA-RNF-013-01.
