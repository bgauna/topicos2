# Delta — Devoluciones por ticket

## Purpose

Permitir una devolución por ticket con resolución administrativa verificable y una liberación segura de inventario.

## ADDED Requirements

### Requirement: Solicitud elegible y propia

Ticketing SHALL admitir una solicitud pendiente por ticket activo del Cliente al menos 24 horas antes del inicio coordinado del evento, inclusive. La decisión usa el reloj transaccional del propietario. Toda repetición compatible devuelve la solicitud durable conforme a la política de idempotencia.

Trazabilidad — RF-015, RN-007, RN-012, AMB-007, OBS-012.

#### Scenario: Límite inclusivo y devolución parcial

- **GIVEN** dos tickets propios activos y un inicio exactamente 24 horas después del reloj efectivo.
- **WHEN** el Cliente solicita la devolución de uno.
- **THEN** se crea una solicitud pendiente para ese ticket y el segundo sigue activo.

Criterios — CA-RF-015-01.

#### Scenario: Ticket ajeno o fuera de plazo

- **WHEN** el Cliente presenta por API un ticket ajeno, o uno propio con menos de 24 horas de antelación.
- **THEN** la API rechaza la operación y no registra una nueva solicitud ni cambia el inventario.

Criterios — CA-RF-015-02, CA-RF-015-03.

#### Scenario: Dos solicitudes concurrentes y respuesta perdida

- **WHEN** dos solicitudes compatibles compiten por el mismo ticket o la primera respuesta se pierde.
- **THEN** la consulta propia permite recuperar una única solicitud con identidad estable, incluso con claves distintas mientras esté pendiente.

Criterios — CA-RF-015-01, OBS-012.

### Requirement: Resolución administrativa atómica e idempotente

Ticketing SHALL exigir privilegio administrativo vigente para resolver una solicitud. Aprobar SHALL confirmar una sola devolución, invalidar el ticket, registrar el reintegro según su precio histórico y reponer una unidad en una transacción. Rechazar SHALL preservar el compromiso y el ticket. El historial y el evento pendiente SHALL persistir de forma coherente.

Trazabilidad — RF-016, RF-017, RF-026, RN-005, RN-010, RNF-002, RNF-022, OBS-012.

#### Scenario: Aprobación, rechazo e intento de otro rol

- **GIVEN** solicitudes pendientes y cuentas de Administrador y Event Owner.
- **WHEN** el Event Owner intenta resolver directamente y el Administrador aprueba una solicitud y rechaza otra.
- **THEN** el primer actor carece de efecto, la aprobada queda invalidada y reintegrada y la rechazada conserva su ticket, compromiso e historial.

Criterios — CA-RF-016-01, CA-RF-016-02, CA-RF-026-03.

#### Scenario: Competencia, cambio de precio y nueva venta

- **GIVEN** un asiento o una unidad de zona vendido con precio histórico diferente del actual.
- **WHEN** concurren resoluciones y una nueva reserva para la unidad liberada.
- **THEN** solo hay un reintegro histórico y una reposición, y cualquier venta posterior conserva su nuevo compromiso frente a reintentos de la devolución anterior.

Criterios — CA-RF-017-01, RN-001, RN-002.

#### Scenario: Rollback, commit incierto y reentrega

- **WHEN** se fuerza un fallo antes del commit o se pierde la respuesta alrededor del commit y se consulta o reintenta la aprobación.
- **THEN** un aborto confirmado no deja efectos parciales, y una devolución confirmada deja un resultado durable, una reposición y un hecho estable incluso si se reentrega.

Criterios — CA-RF-017-02, CA-RNF-022-01.

#### Scenario: Ticket heredado, fecha en transición y proyección aislada

- **GIVEN** un ticket heredado, una fecha comercial en conciliación y compras confirmadas proyectadas en Recommendations.
- **WHEN** se intenta solicitar durante la discrepancia, luego se concilia fecha y unidad histórica, se confirma una devolución autorizada y se reconstruye la proyección.
- **THEN** la solicitud se bloquea mientras falta evidencia. La devolución conciliada conserva el importe y la unidad original, y la proyección reconstruida mantiene señal, secuencia e invalidaciones de compras existentes.

Criterios — CA-RF-015-01, CA-RF-017-01, CA-RNF-022-02, REV-III-003, OBS-012.
