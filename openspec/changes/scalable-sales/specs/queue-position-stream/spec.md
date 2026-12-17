# Delta — Posición y estado en tiempo real

## Purpose

Exponer el estado de la entrada propia desde Gateway y recuperar su posición actual al reconectar la vista del Cliente.

## ADDED Requirements

### Requirement: Instantánea propia y actualizaciones SSE

Waiting Room y Gateway SHALL entregar mediante SSE la posición inicial y sus cambios al Cliente autenticado que posee la entrada del evento. Al reconectar SHALL recuperar el estado actual; una venta concluida, un turno o una entrada terminal se distinguen de una posición en espera.

Trazabilidad — RF-022, RN-007, OBS-011, ADR-012.

#### Scenario: Posición inicial y avance

- **WHEN** la entrada autenticada comienza a esperar y se asignan o eliminan posiciones anteriores.
- **THEN** la vista recibe la posición inicial y la posición propia actualizada, sin datos de otros Clientes.

Criterios — CA-RF-022-01.

#### Scenario: Reconexión con posición cambiada

- **WHEN** se pierde la conexión, cambia el estado de la cola y el Cliente vuelve a autenticarse y conectar.
- **THEN** el primer mensaje refleja el estado actual y una versión de otro cliente o generación no condiciona la lectura.

Criterios — CA-RF-022-02.

### Requirement: Canales autenticados y acotados

Cada apertura y reconexión SHALL validar identidad, evento y titularidad. Los canales cierran con sesión vencida, revocada o no verificable, y aplican límites de conexiones, heartbeat y cierre por lentitud. Las credenciales viajan fuera de la URL y de los logs.

Trazabilidad — RF-022, RNF-013, OBS-011.

#### Scenario: Entrada ajena, expiración e indisponibilidad de identidad

- **WHEN** otra identidad pide la entrada, el token vence, se revoca la autorización o falla su revalidación.
- **THEN** se rechaza la apertura o se cierra el canal existente dentro del límite definido, sin revelar posición ajena ni habilitar escrituras.

Criterios — CA-RNF-013-01, OBS-011.

#### Scenario: Heartbeat, saturación y lector lento

- **WHEN** una conexión queda inactiva, un lector se atrasa o se exceden las conexiones autorizadas.
- **THEN** el sistema mantiene el heartbeat previsto, limita memoria y conexiones, y permite recuperar el estado actual después de volver a conectar.

#### Scenario: Cabecera en oferta y cambio durante suscripción

- **GIVEN** una cabecera `OFFERING` pendiente de acuse y entradas `WAITING` posteriores.
- **WHEN** una suscripción coincide con la instalación del permiso, se omite un aviso y después se reconecta con un lease anterior.
- **THEN** la cabecera cuenta como espera hasta la publicación confirmada del turno. La revisión durable recupera posición o terminal vigente y el lease viejo no restablece un canal ni eleva la cuota.

Criterios — CA-RF-022-01/02, REV-III-004, OBS-011.
