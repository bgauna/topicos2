# Delta — Admisión y turnos de venta masiva

## Purpose

Ordenar el acceso de Clientes por evento y proteger la venta del propietario ante demanda superior a la capacidad.

## ADDED Requirements

### Requirement: Alta demanda efectiva y cerco comercial

El sistema SHALL activar o desactivar alta demanda únicamente mediante una operación autenticada y autorizada por evento. Ticketing SHALL confirmar su guarda de modo y generación antes de declarar la transición efectiva. Cierre y cancelación cercan toda nueva operación incompatible y preservan los compromisos existentes.

Trazabilidad — RF-020, RF-021, RN-011, AMB-009, OBS-010.

#### Scenario: Operación autorizada y transición interrumpida

- **WHEN** un actor sin permiso intenta activar, o la operación autorizada pierde una respuesta durante la coordinación.
- **THEN** la primera se rechaza, la segunda se recupera por identidad, y durante la incertidumbre ninguna ruta alternativa elude la guarda del propietario.

Criterios — CA-RF-020-03, OBS-010.

#### Scenario: Cierre comercial y generación anterior

- **WHEN** se cierra un evento masivo y luego se intenta usar un turno de su generación anterior.
- **THEN** se rechaza la nueva escritura, se reconocen resultados ya confirmados cuando corresponde y no se borran ni reponen ventas por el cierre.

### Requirement: Capacidad, identidad y FIFO por evento

Waiting Room SHALL admitir entradas bajo capacidad configurable por evento y registrar una sola entrada activa por Cliente. La secuencia de ingreso se determina al admitir duraderamente. Los turnos SHALL asignarse FIFO y las solicitudes nuevas excedentes recibirán HTTP 429 sin crear entradas.

Trazabilidad — RF-020, RF-021, RN-008, RN-013, RNF-011, DF-007.

#### Scenario: Saturación independiente y repetición

- **GIVEN** dos eventos de capacidades independientes, uno lleno, y un Cliente ya admitido en el evento lleno.
- **WHEN** una identidad nueva intenta entrar al evento lleno, otra entra al evento libre y el Cliente admitido repite concurrentemente.
- **THEN** el primero obtiene 429, el segundo entra y la repetición recupera la entrada activa sin elevar la capacidad.

Criterios — CA-RF-020-01, CA-RF-020-02, CA-RF-020-04.

#### Scenario: Asignación bajo competencia

- **GIVEN** A, B y C admitidas en ese orden.
- **WHEN** compiten varios asignadores y una entrega posterior llega antes que A.
- **THEN** las posiciones elegibles reciben turno A, B y C en el orden de admisión sin saltar una cabecera elegible.

Criterios — CA-RF-021-01.

### Requirement: Turno acotado y aplicado por el propietario

Ticketing SHALL comprobar identidad, evento, generación, alcance y vigencia efectiva del turno para toda reserva o compra nueva de alta demanda, incluso por API directa. Un turno autoriza como máximo una reserva y una compra. Revocación y abandono SHALL ser efectivos cuando la guarda propietaria los confirme.

Trazabilidad — RF-008, RF-010, RF-021, RN-013, OBS-010.

#### Scenario: Uso directo no autorizado y vencimiento exacto

- **WHEN** una API propietaria recibe un turno ausente, ajeno, vencido en el instante efectivo, ya consumido o de otra generación.
- **THEN** rechaza la escritura nueva y el inventario no cambia.

Criterios — CA-RF-021-02, OBS-010.

#### Scenario: Uso concurrente, recuperación y revocación

- **WHEN** compiten dos usos del mismo turno o una revocación compite con una escritura válida.
- **THEN** el orden de la guarda permite un solo vínculo durable. Una repetición propia compatible recupera el resultado aunque el turno haya vencido o sido revocado después.

#### Scenario: Revocación adelantada y acuse tardío

- **GIVEN** una concesión en tránsito o una generación retirada y un permiso revocado o consumido registrado duraderamente.
- **WHEN** se reordenan los comandos, se pierde el acuse y reinician ambos propietarios.
- **THEN** la concesión tardía no instala ni reactiva el permiso y Waiting Room libera la capacidad como máximo una vez a partir de la evidencia terminal.

Criterios — CA-RF-020-04, CA-RF-021-02, REV-III-002, OBS-010.
