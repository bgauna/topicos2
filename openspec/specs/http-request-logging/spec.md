# http-request-logging Specification

## Purpose

Esta capacidad establece la trazabilidad de cada solicitud HTTP convencional y protege las credenciales en los registros operativos.

## Requirements

### Requirement: Registro previo al envío

El Core SHALL registrar con Pino el resultado y la duración de cada solicitud HTTP convencional, sea exitosa o fallida. La medición monotónica abarca desde recepción hasta preparar la respuesta e incluye autenticación, autorización y procesamiento ejecutados. El registro se realiza antes de enviar la respuesta.

Trazabilidad — RNF-009, AMB-011, ADR-010.

#### Scenario: Duración controlada y orden de registro

- **GIVEN** una solicitud exitosa con instantes controlados de recepción, autenticación, autorización, procesamiento y preparación de respuesta.
- **WHEN** se ejecuta el recorrido y se observa el orden de registro y envío.
- **THEN** Pino registra éxito y duración desde recepción hasta preparación, incluidas las tres fases, antes de enviar la respuesta.

Criterios — CA-RNF-009-01.

#### Scenario: Fallo de autenticación

- **GIVEN** una solicitud cuyas credenciales son rechazadas.
- **WHEN** se prepara la respuesta de autenticación fallida.
- **THEN** Pino registra el resultado y el tiempo de las fases ejecutadas antes de enviarla.

Criterios — CA-RNF-009-01.

#### Scenario: Denegación de autorización

- **GIVEN** una identidad autenticada sin permiso sobre el recurso.
- **WHEN** el backend deniega la operación.
- **THEN** Pino registra la denegación y el tiempo hasta preparar la respuesta, incluida la autorización, antes del envío.

Criterios — CA-RNF-009-01.

#### Scenario: Error de validación

- **GIVEN** una solicitud con entrada que incumple el contrato.
- **WHEN** se prepara la respuesta de rechazo.
- **THEN** el registro identifica el fallo y su duración antes de enviar la respuesta.

#### Scenario: Error de servidor

- **GIVEN** una solicitud que encuentra un error interno controlado.
- **WHEN** el servicio prepara la respuesta fallida.
- **THEN** Pino registra el resultado de error y la duración hasta preparar la respuesta antes de enviarla.

Criterios — CA-RNF-009-01.

### Requirement: Correlación de solicitudes

El Core SHALL registrar y propagar Request ID y Correlation ID según el contrato de integración, de modo que los registros puedan asociarse a una solicitud y al flujo al que pertenece.

Trazabilidad — RNF-009, ADR-010.

#### Scenario: Propagación de identificadores

- **GIVEN** un flujo autorizado que atraviesa el Gateway y un servicio del Core.
- **WHEN** los componentes procesan y registran sus solicitudes.
- **THEN** los registros se relacionan mediante los identificadores de solicitud y correlación propagados conforme al contrato.

### Requirement: Redacción de información sensible

El Core SHALL excluir contraseñas, JWT y demás credenciales sensibles de los registros operativos convencionales, incluso en fallos.

Trazabilidad — RNF-013, RNF-009, AMB-011, ADR-010.

#### Scenario: Credenciales en solicitudes exitosas y rechazadas

- **GIVEN** cuentas y credenciales conocidas de prueba usadas en solicitudes exitosas y fallidas.
- **WHEN** se inspeccionan los registros estructurados resultantes.
- **THEN** ninguna contraseña, JWT ni otra credencial sensible de prueba aparece en los registros.

Criterios — CA-RNF-013-01.

#### Scenario: Error con datos sensibles

- **GIVEN** una solicitud cuyo error controlado involucra un dato sensible.
- **WHEN** se registra el error.
- **THEN** el registro conserva el resultado operativo sin exponer el dato sensible.

Criterios — CA-RNF-013-01.
