# administrative-operations Specification

## Purpose

Esta capacidad permite administrar el Core y consultar su actividad preservando las reglas de los servicios propietarios.

## Requirements

### Requirement: Gestión autorizada del Core

El Core SHALL ofrecer al Administrador autorizado gestión de usuarios, roles y eventos por las operaciones de sus servicios propietarios. La asignación de Event Owner sigue identity-access. La administración conserva las validaciones de event-catalog y ticket-inventory.

Trazabilidad — RF-002, RF-003, RF-004, RF-026, RN-007, AMB-001, AMB-014.

#### Scenario: Gestión administrativa permitida

- **GIVEN** un Administrador autenticado con permisos sobre los recursos de prueba.
- **WHEN** ejecuta las operaciones permitidas de gestión de usuarios, roles y eventos.
- **THEN** cada operación aplica sus reglas y los cambios autorizados quedan registrados.

Criterios — CA-RF-026-01, CA-RF-002-01.

#### Scenario: Cliente sin facultades administrativas

- **GIVEN** un Cliente autenticado.
- **WHEN** intenta una operación reservada al Administrador directamente por API.
- **THEN** se deniega el acceso y no se modifica el recurso.

#### Scenario: Event Owner sin facultades administrativas

- **GIVEN** un Event Owner autenticado.
- **WHEN** intenta administrar roles de usuarios por API.
- **THEN** se deniega la operación y se preservan los roles existentes.

### Requirement: Consulta de actividad

El Core SHALL permitir al Administrador autorizado consultar ventas e información operativa dentro de sus permisos.

Trazabilidad — RF-026, RN-007, AMB-014.

#### Scenario: Consulta de ventas

- **GIVEN** un Administrador habilitado y ventas persistidas.
- **WHEN** consulta las ventas por la API administrativa.
- **THEN** la API devuelve la información de ventas autorizada.

Criterios — CA-RF-026-01.

#### Scenario: Consulta de información operativa

- **GIVEN** un Administrador habilitado y datos operativos del Core.
- **WHEN** consulta la información operativa.
- **THEN** obtiene los datos permitidos para su rol.

Criterios — CA-RF-026-01.

### Requirement: Integridad de ventas e historial

El Core SHALL impedir que la gestión administrativa altere directamente ventas confirmadas cuando afecte el inventario o elimine historial. Las intervenciones utilizan contratos del propietario y respetan la restricción de cancelación de event-catalog.

Trazabilidad — RF-026, RN-007, RN-011, AMB-014, OBS-006.

#### Scenario: Edición que rompe un compromiso

- **GIVEN** una venta confirmada que compromete inventario.
- **WHEN** un Administrador intenta editarla directamente para alterar ese compromiso.
- **THEN** se rechaza el cambio y venta e inventario se conservan.

Criterios — CA-RF-026-02.

#### Scenario: Eliminación indebida del historial

- **GIVEN** una venta confirmada con historial.
- **WHEN** un Administrador intenta eliminar su registro histórico.
- **THEN** se rechaza el cambio y se conservan la venta y su historial.

Criterios — CA-RF-026-02.
