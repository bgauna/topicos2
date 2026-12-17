# Delta — Trabajo durable de venta masiva

## Purpose

Procesar solicitudes de venta con varios consumidores conservando orden verificable, recuperación e inventario íntegro.

## ADDED Requirements

### Requirement: Recepción durable y trabajo acotado

Ticketing SHALL persistir la solicitud y su publicación pendiente antes de aceptar el trabajo, y exponer un resultado consultable por su titular. Las repeticiones compatibles recuperan la misma identidad. El propietario limita el trabajo pendiente y separa los comandos de los hechos registrados tras una venta confirmada.

Trazabilidad — RF-021, RNF-011, RNF-022, RN-003, OBS-009.

#### Scenario: Transporte inactivo, reintento y capacidad

- **WHEN** JetStream no responde después de aceptar un trabajo, la respuesta HTTP se pierde o el límite de trabajo se alcanza.
- **THEN** el trabajo aceptado sigue recuperable por la misma identidad, el exceso recibe un rechazo explícito y ninguna compra se presenta como confirmada antes de su commit.

Criterios — CA-RNF-011-01, CA-RNF-022-01, OBS-009.

### Requirement: Procesamiento en orden de negocio

En cada evento y generación Ticketing SHALL resolver posiciones de reserva según el orden de turno, y las solicitudes de confirmación en su orden durable de recepción. Una posición resuelta consta como éxito, rechazo definitivo, abandono o vencimiento. El bloqueo, reintento o la entrega adelantada de otra posición no autorizan el avance.

Trazabilidad — RF-021, RN-008, RNF-011, OBS-009.

#### Scenario: Varios consumidores, tiempos distintos y dos eventos

- **GIVEN** A, B y C con distintos tiempos, mensajes reordenados y otro evento independiente.
- **WHEN** los consumidores intentan ejecutar una posición posterior antes de resolver su cabecera.
- **THEN** el diario demuestra el orden de procesamiento de cada fase y el otro evento progresa. Se cotejan por separado admisión inicial, turno, procesamiento y compra confirmada.

Criterios — CA-RF-021-01, CA-RF-021-03, CA-RNF-011-01.

#### Scenario: Cabecera sin selección y retiro autorizado

- **WHEN** la primera posición sigue elegible sin presentar selección, y después vence o se abandona de forma confirmada.
- **THEN** la siguiente no se adelanta mientras la anterior sea elegible y avanza tras su resolución durable.

Criterios — CA-RF-021-03, OBS-009.

### Requirement: Recuperación sin efectos duplicados

Ante caída de trabajador, reentrega o confirmación de commit incierta, Ticketing SHALL recuperar la identidad y el estado durable antes de reejecutar. La compra, el cambio de inventario y el hecho pendiente se confirman en una transacción propietaria, y una entrega repetida solo recupera el resultado durable.

Trazabilidad — RN-001 a RN-004, RNF-006, RNF-022, OBS-009.

#### Scenario: Caída antes y después del commit

- **WHEN** se detiene el consumidor antes del commit y, en otro caso, después del commit y antes del ACK.
- **THEN** otro consumidor recupera la misma posición, conserva el orden, y no duplica compra, ticket, inventario ni outbox.

Criterios — CA-RNF-006-04, CA-RF-021-03.

#### Scenario: Reconciliación de brecha, expiración y cursor

- **GIVEN** una cabecera sin evidencia completa, otra posición elegible de la misma fase y un evento independiente.
- **WHEN** se pierde una página o un acuse, vence la cabecera y otro consumidor recupera el cursor durable después de un reinicio.
- **THEN** ningún cursor avanza sin resultado terminal comprobado de la posición previa, y el evento independiente puede continuar. En régimen sano se verifica la cota de detección y resolución acordada desde la expiración efectiva.

Criterios — CA-RF-021-03, CA-RNF-011-01, REV-III-001, OBS-009.
