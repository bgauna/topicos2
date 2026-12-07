# ticket-purchases Specification

## Purpose

Esta capacidad convierte reservas autorizadas en compras con tickets y protege los efectos persistentes ante reintentos y concurrencia.

## Requirements

### Requirement: Confirmación y emisión autorizadas

Ticketing SHALL confirmar la compra tras un pago simulado aprobado, por el Cliente titular, para un evento publicado y habilitado y una reserva vigente al concretarse la transición. Emitirá los tickets y conservará el importe, la moneda y el precio de línea acordados en el historial, convirtiendo el mismo compromiso en venta.

Trazabilidad — RF-010, RF-011, RN-004, RN-007, RN-009, RN-011, RNF-002, DF-001, AMB-003, OBS-004.

#### Scenario: Compra válida con unidades reservadas

- **GIVEN** un Cliente titular, un evento listado PUBLISHED y habilitado, una reserva vigente y pago aprobado.
- **WHEN** se concreta la confirmación durante la vigencia.
- **THEN** se registra una compra con sus tickets propios y las mismas unidades pasan a vendidas sin aumentar el compromiso total.

Criterios — CA-RF-010-01.

#### Scenario: Reserva ajena

- **GIVEN** un Cliente autenticado y una reserva vigente de otro Cliente.
- **WHEN** intenta confirmar su compra.
- **THEN** se deniega la operación sin emitir tickets ni alterar el inventario.

#### Scenario: Reserva vencida

- **GIVEN** un pago aprobado y una reserva que perdió su vigencia.
- **WHEN** se intenta confirmar la compra.
- **THEN** se rechaza sin emitir tickets ni consumir inventario liberado.

Criterios — CA-RF-009-02.

#### Scenario: Evento no habilitado

- **GIVEN** un evento PUBLISHED sin habilitación efectiva de venta.
- **WHEN** se intenta confirmar una compra.
- **THEN** la compra se rechaza y el inventario no cambia.

Criterios — CA-RF-005-02.

#### Scenario: Precio reservado e historial

- **GIVEN** una reserva vigente cuyo precio ya fue acordado conforme a la política a concretar en OBS-004.
- **WHEN** un cambio de precio válido para nuevas solicitudes ocurre antes de su confirmación y se consulta después la compra confirmada.
- **THEN** la compra conserva el precio de la reserva y posteriores cambios no alteran su historial.

### Requirement: Simulación de rechazo y nuevo intento

Ticketing SHALL conservar la reserva hasta su vencimiento si el simulador rechaza el pago, sin emitir tickets ni confirmar compra. El Cliente podrá iniciar otro intento durante la vigencia según el contrato de compra.

Trazabilidad — RF-011, DF-001, AMB-003, OBS-003.

#### Scenario: Pago rechazado

- **GIVEN** una reserva vigente y el simulador configurado para rechazar.
- **WHEN** el Cliente intenta pagar.
- **THEN** se informa el rechazo, la reserva sigue vigente hasta su vencimiento y no se crean compras ni tickets.

Criterios — CA-RF-011-01.

#### Scenario: Nuevo intento dentro de la vigencia

- **GIVEN** una reserva aún vigente después de un rechazo.
- **WHEN** el Cliente inicia un nuevo intento conforme al contrato y se aprueba el pago durante la vigencia.
- **THEN** puede confirmar una única compra y se emiten sus tickets una sola vez.

Criterios — CA-RF-011-02.

### Requirement: Alcance y compatibilidad de la clave

Ticketing SHALL asociar la clave con usuario y operación, retenerla inicialmente 24 horas y comparar un hash del contenido. Un reenvío compatible se vincula al resultado original con un único efecto persistente. Reutilizar una clave retenida con contenido incompatible dentro de su alcance devuelve HTTP 409 Conflict.

Trazabilidad — RF-014, RN-003, RNF-003, AMB-004, OBS-003.

#### Scenario: Repetición después de perder la respuesta

- **GIVEN** una compra confirmada con respuesta perdida y clave aún retenida.
- **WHEN** el Cliente repite operación, clave y contenido.
- **THEN** se reconoce la compra original sin emitir más tickets ni consumir de nuevo las unidades.

Criterios — CA-RF-014-01, CA-RNF-006-01.

#### Scenario: Repetición después de recibir la respuesta

- **GIVEN** una compra confirmada con respuesta recibida y clave retenida.
- **WHEN** el Cliente repite la misma solicitud.
- **THEN** se reconoce el resultado original sin efectos adicionales.

Criterios — CA-RF-014-03.

#### Scenario: Solicitudes idénticas concurrentes

- **GIVEN** dos solicitudes con igual usuario, operación, clave y contenido dentro de la retención.
- **WHEN** se procesan simultáneamente.
- **THEN** solo queda una confirmación y un efecto de inventario.

Criterios — CA-RF-014-02, CA-RNF-003-01.

#### Scenario: Contenido incompatible durante las 24 horas

- **GIVEN** una clave registrada a hora conocida con la retención inicial de 24 horas.
- **WHEN** antes de que venza, el mismo Cliente usa esa clave y operación con contenido distinto.
- **THEN** la diferencia de hash se detecta, la API devuelve HTTP 409 Conflict y no hay efectos nuevos.

Criterios — CA-RF-014-04, CA-RNF-003-02.

#### Scenario: Claves iguales de usuarios distintos

- **GIVEN** dos Clientes con reservas válidas sobre inventario distinto.
- **WHEN** usan el mismo valor de clave para sus compras.
- **THEN** cada resultado se vincula a su propio usuario y sus unidades.

Criterios — CA-RF-014-05.

#### Scenario: Separación entre operaciones

- **GIVEN** una clave retenida dentro de una operación de un Cliente.
- **WHEN** se recibe el mismo valor para otra operación dentro del contrato que también exige clave.
- **THEN** la segunda operación se evalúa en su propio alcance y no se confunde con el resultado anterior.

### Requirement: Unicidad persistente de compra

Ticketing SHALL admitir a lo sumo una compra confirmada por reserva, incluso con claves diferentes o con la retención vencida. La protección persiste independientemente de la clave.

Trazabilidad — RF-012, RF-014, RN-003, RN-009, RNF-002, RNF-003, AMB-004.

#### Scenario: Confirmaciones concurrentes con claves distintas

- **GIVEN** una reserva exclusiva vigente para un asiento y dos solicitudes con claves distintas y pago aprobado.
- **WHEN** ambas intentan confirmar simultáneamente.
- **THEN** solo se confirma una compra, queda un ticket activo y hay un único consumo de inventario.

Criterios — CA-RF-012-02.

#### Scenario: Reintento después de la retención

- **GIVEN** una compra confirmada y un reloj que supera las 24 horas iniciales de retención.
- **WHEN** se reintenta confirmar su reserva cuando la clave ya no está retenida.
- **THEN** la unicidad persistente impide otra compra, otros tickets o nuevo consumo.

Criterios — CA-RF-014-06.

### Requirement: Consulta de tickets propios

Ticketing SHALL permitir al titular consultar los tickets emitidos de sus compras autorizadas. Las consultas de terceros se deniegan conforme a identity-access.

Trazabilidad — RF-003, RF-010, RN-007.

#### Scenario: Consulta propia

- **GIVEN** un Cliente con compra confirmada y tickets emitidos.
- **WHEN** consulta sus tickets.
- **THEN** obtiene los tickets de su compra.

#### Scenario: Consulta ajena denegada

- **GIVEN** un Cliente autenticado y un ticket ajeno.
- **WHEN** consulta directamente ese ticket.
- **THEN** se deniega el acceso y no se exponen datos del ticket.

Criterios — CA-RF-003-03.
