# Delta — Vistas de escalabilidad

## ADDED Requirements

### Requirement: Recorridos de búsqueda, espera y venta

La Web SHALL usar las APIs reales a través de Gateway para búsqueda, ingreso, consulta de posición, turno y resultado de venta. SHALL distinguir saturación, expiración, reconexión, falta de inventario, rechazo, resultado pendiente y éxito confirmado. El cambio de sesión cancela el canal y descarta respuestas antiguas.

Trazabilidad — RF-019, RF-022, RF-029, RNF-023, ADR-012.

#### Scenario: Cliente busca, espera y accede con turno

- **WHEN** un Cliente filtra eventos, ingresa a uno masivo, recibe posición y usa su turno.
- **THEN** la vista refleja las APIs y SSE reales, distingue trabajo pendiente de una compra confirmada y permite recuperar estado tras red interrumpida.

Criterios — CA-RF-029-01, CA-RNF-023-01.

#### Scenario: Cambio de sesión y errores distinguibles

- **WHEN** el Cliente cambia sesión durante una espera, su turno vence, la cola está llena o el inventario se agota.
- **THEN** no se muestran datos de la sesión anterior y la interfaz identifica cada resultado sin indicar una compra confirmada.

Criterios — CA-RF-029-03, CA-RNF-023-01.

### Requirement: Solicitud y resolución de devoluciones desde Web

La Web SHALL permitir al Cliente solicitar y consultar una devolución de ticket propio y al Administrador resolver solicitudes mediante las APIs autorizadas. La vista refleja el resultado persistido, el rechazo y la falta de resultado sin atribuir efectos inexistentes.

Trazabilidad — RF-015, RF-026, RF-029, RNF-023.

#### Scenario: Solicitud, resolución y error

- **WHEN** un Cliente solicita por un ticket propio, un Administrador resuelve y en otro recorrido la API rechaza una solicitud fuera de plazo o una resolución no autorizada.
- **THEN** las vistas muestran la solicitud o resolución persistida y presentan el rechazo correspondiente sin simular reintegro.

Criterios — CA-RF-026-03, CA-RF-029-01, CA-RF-029-02, CA-RF-029-03.
