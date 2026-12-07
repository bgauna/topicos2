# ticket-reservations Specification

## Purpose

Esta capacidad define el apartado temporal del inventario y los efectos excluyentes de confirmar una reserva o dejarla vencer.

## Requirements

### Requirement: Reserva temporal autorizada

Ticketing SHALL admitir nuevas reservas solo para un Cliente autorizado cuando el evento esté publicado, el inventario esté preparado, la venta esté efectivamente habilitada y exista disponibilidad según ticket-inventory. Las vistas, lecturas previas y proyecciones no autorizan reservas. Cada nueva reserva vence al cumplirse su duración configurable, inicialmente de 10 minutos, y preserva el precio cuando queda acordado según OBS-004.

#### Scenario: Reserva válida de asiento

- **GIVEN** un evento publicado, con inventario preparado y venta efectivamente habilitada, un asiento disponible y un Cliente autorizado.
- **WHEN** el Cliente solicita reservar ese asiento.
- **THEN** obtiene la reserva y otro Cliente no puede reservar ese mismo asiento mientras siga vigente.

Criterios — CA-RF-008-01.

#### Scenario: Reserva válida por cupo

- **GIVEN** un evento elegible para reservas, una zona con una última unidad disponible y dos Clientes autorizados.
- **WHEN** el primero reserva esa unidad y el segundo intenta reservarla.
- **THEN** la primera reserva conserva la unidad y la segunda petición se rechaza.

Criterios — CA-RF-008-01.

#### Scenario: Inventario indisponible

- **GIVEN** un evento elegible para reservas cuyo asiento o cupo solicitado ya está comprometido.
- **WHEN** el Cliente solicita una reserva.
- **THEN** se rechaza la solicitud sin crear un nuevo compromiso.

Criterios — CA-RF-008-01.

#### Scenario: Duración inicial de diez minutos

- **GIVEN** un evento elegible, un Cliente autorizado, inventario disponible y la configuración inicial de 10 minutos.
- **WHEN** se crea una reserva a un instante conocido.
- **THEN** su vencimiento ocurre 10 minutos después de su creación.

Criterios — CA-RF-009-03.

#### Scenario: Duración alternativa

- **GIVEN** un evento elegible, un Cliente autorizado, inventario disponible y una duración alternativa configurada.
- **WHEN** se crea una reserva.
- **THEN** su vencimiento corresponde a la duración configurada.

Criterios — CA-RF-009-03.

#### Scenario: Reservas incompatibles simultáneas

- **GIVEN** un evento elegible y dos Clientes autorizados que compiten por el mismo asiento libre.
- **WHEN** las dos solicitudes se superponen.
- **THEN** solo una obtiene el asiento, como exige ticket-inventory.

Criterios — CA-RF-012-01. Trazabilidad — RF-005, RF-008, RF-009, RN-011, DF-002, AMB-002, ADR-007. Trazabilidad complementaria — RN-001, RN-002, RN-007, RNF-002, AMB-003, OBS-001, OBS-004.

#### Scenario: Evento en borrador

- **GIVEN** un evento DRAFT y un Cliente autorizado.
- **WHEN** el Cliente solicita una reserva por API.
- **THEN** se rechaza y el compromiso de inventario permanece intacto.

#### Scenario: Evento publicado sin habilitación

- **GIVEN** un evento PUBLISHED cuya venta todavía está deshabilitada.
- **WHEN** el Cliente solicita una reserva.
- **THEN** se rechaza sin apartar inventario.

#### Scenario: Venta cerrada

- **GIVEN** un evento cuya venta se cerró efectivamente.
- **WHEN** el Cliente solicita una nueva reserva.
- **THEN** se rechaza sin crear un nuevo compromiso.

#### Scenario: Evento cancelado o finalizado

- **GIVEN** casos CANCELLED y FINISHED.
- **WHEN** el Cliente solicita una reserva en cada caso.
- **THEN** ambas solicitudes se rechazan y el inventario conserva su estado.

### Requirement: Expiración con liberación única

Ticketing SHALL dejar sin vigencia la reserva al alcanzar su vencimiento y liberar sus unidades exactamente una vez, incluso ante repeticiones concurrentes. Una reserva vencida no puede convertirse en venta.

Trazabilidad — RF-009, RN-004, RNF-002, AMB-003, OBS-002.

#### Scenario: Expiración normal

- **GIVEN** una reserva vigente con inventario apartado.
- **WHEN** alcanza su vencimiento y se procesa su expiración.
- **THEN** queda vencida y el inventario apartado vuelve a estar disponible.

Criterios — CA-RF-009-01.

#### Scenario: Expiración repetida y concurrente

- **GIVEN** una reserva que alcanza su vencimiento.
- **WHEN** se procesa la expiración simultáneamente desde dos ejecuciones y se repite después.
- **THEN** queda vencida y las unidades se liberan exactamente una vez.

Criterios — CA-RF-009-01.

### Requirement: Exclusión entre confirmación y vencimiento

Ticketing SHALL decidir la vigencia en el instante efectivo de la transición. Confirmación y vencimiento son excluyentes. Una confirmación válida convierte el mismo compromiso en venta y el vencimiento posterior no lo libera. Una confirmación fuera de vigencia no emite compra ni tickets.

Trazabilidad — RF-009, RF-010, RN-004, RN-009, RNF-002, AMB-003, OBS-001, OBS-002.

#### Scenario: Confirmación válida gana la carrera

- **GIVEN** una reserva próxima a vencer, pago aprobado y un reloj controlado.
- **WHEN** la confirmación se concreta antes del vencimiento mientras compite con la expiración.
- **THEN** queda una compra, las mismas unidades pasan a vendidas y la expiración posterior no las repone.

Criterios — CA-RF-009-04, CA-RF-010-01.

#### Scenario: Vencimiento gana la carrera

- **GIVEN** una reserva próxima a vencer, pago aprobado y un reloj controlado.
- **WHEN** la expiración adquiere efecto antes de concretarse la confirmación.
- **THEN** se libera el inventario una vez y la confirmación no crea compra ni tickets.

Criterios — CA-RF-009-04.

#### Scenario: Confirmación efectiva tardía

- **GIVEN** una solicitud recibida antes del vencimiento cuya transición se demora hasta que la reserva pierde vigencia.
- **WHEN** se intenta confirmar después del límite efectivo.
- **THEN** no se emiten tickets ni se reconsumen las unidades liberadas.

Criterios — CA-RF-009-02, CA-RF-009-04.
