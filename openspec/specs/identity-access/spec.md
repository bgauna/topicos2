# identity-access Specification

## Purpose

Esta capacidad establece la identidad de los usuarios del Core y los permisos efectivos sobre las operaciones y recursos protegidos.

## Requirements

### Requirement: Alta pública y Administrador inicial

Identity SHALL permitir el registro público solo como Cliente y crear mediante seed la cuenta de Administrador inicial. La primera versión excluye recuperación de contraseña y delegación entre Event Owners.

Trazabilidad — RF-024, AMB-001.

#### Scenario: Registro de Cliente

- **GIVEN** un visitante con datos válidos.
- **WHEN** se registra en la API pública.
- **THEN** la cuenta creada tiene rol Cliente.

Criterios — CA-RF-024-01.

#### Scenario: Solicitud de alta con privilegios

- **GIVEN** un visitante que indica un rol privilegiado.
- **WHEN** envía su registro público.
- **THEN** no obtiene privilegios de Administrador ni de Event Owner y cualquier cuenta creada por ese flujo tiene rol Cliente.

Criterios — CA-RF-024-01.

#### Scenario: Inicio de sesión del Administrador inicial

- **GIVEN** un entorno limpio inicializado con el seed.
- **WHEN** el Administrador generado inicia sesión y solicita una operación de su rol.
- **THEN** existe la cuenta inicial y su operación autorizada se completa.

Criterios — CA-RF-024-02.

### Requirement: Autenticación de solicitudes protegidas

Identity SHALL emitir un JWT tras autenticar credenciales válidas. El backend SHALL verificar el JWT de las solicitudes protegidas y rechazar credenciales ausentes, inválidas, manipuladas o vencidas antes de ejecutar la operación.

Trazabilidad — RF-001, RF-023, DF-003.

#### Scenario: Autenticación válida

- **GIVEN** una identidad habilitada con credenciales válidas y permiso sobre la operación.
- **WHEN** inicia sesión e invoca la operación con su JWT válido.
- **THEN** la operación se ejecuta bajo su identidad.

Criterios — CA-RF-001-01, CA-RF-023-01.

#### Scenario: Credenciales de inicio inválidas

- **GIVEN** una persona sin sesión que presenta credenciales inválidas.
- **WHEN** intenta iniciar sesión y acceder a una operación protegida.
- **THEN** no obtiene un JWT válido y el backend deniega el acceso.

Criterios — CA-RF-001-02.

#### Scenario: Acceso sin autenticación

- **GIVEN** una solicitud sin JWT.
- **WHEN** intenta ejecutar una operación protegida.
- **THEN** el backend deniega la operación.

Criterios — CA-RF-001-02.

#### Scenario: JWT inválido o manipulado

- **GIVEN** un JWT inválido y otro manipulado para la prueba.
- **WHEN** se invoca una operación protegida con cada uno.
- **THEN** ambas solicitudes se rechazan antes de ejecutar la operación.

Criterios — CA-RF-023-01.

#### Scenario: JWT vencido

- **GIVEN** un JWT cuya vigencia terminó.
- **WHEN** se invoca una operación protegida.
- **THEN** se rechaza la solicitud antes de ejecutar la operación.

Criterios — CA-RF-023-01.

### Requirement: Autorización efectiva por rol y recurso

El backend SHALL verificar el rol habilitado y el acceso al recurso en cada operación protegida. El Event Owner solo gestiona eventos propios y el Cliente solo consulta tickets propios. Las capacidades propietarias aplican el mismo control en sus operaciones.

Trazabilidad — RF-002, RF-003, RN-006, RN-007, AMB-001, OBS-005.

#### Scenario: Operaciones autorizadas por rol

- **GIVEN** un Administrador, un Event Owner propietario y un Cliente con condiciones de compra satisfechas.
- **WHEN** gestionan un recurso permitido, publican el evento propio y compran para un evento listado, respectivamente.
- **THEN** cada operación autorizada se completa bajo el rol correspondiente.

Criterios — CA-RF-002-01.

#### Scenario: Publicación solicitada por Cliente

- **GIVEN** una cuenta de Cliente autenticada.
- **WHEN** invoca directamente la API de publicación.
- **THEN** el backend deniega el acceso y el evento conserva su estado.

Criterios — CA-RF-003-01.

#### Scenario: Gestión de un evento ajeno

- **GIVEN** un Event Owner propietario de A y ajeno a B.
- **WHEN** invoca directamente las operaciones de modificación y publicación de B.
- **THEN** ambas solicitudes se rechazan y B conserva sus datos y estado.

Criterios — CA-RF-003-02.

#### Scenario: Consulta de ticket ajeno

- **GIVEN** un Cliente autenticado y un ticket de otra persona.
- **WHEN** intenta consultarlo directamente por API.
- **THEN** se deniega el acceso sin exponer los datos del ticket.

Criterios — CA-RF-003-03.

### Requirement: Asignación del rol Event Owner

Identity SHALL permitir asignar Event Owner a un Cliente únicamente mediante un Administrador autorizado.

Trazabilidad — RF-004, RN-007, DF-004, AMB-001.

#### Scenario: Promoción administrativa

- **GIVEN** un Administrador autorizado y una cuenta Cliente.
- **WHEN** el Administrador asigna Event Owner a esa cuenta.
- **THEN** el nuevo rol queda registrado para esa cuenta.

Criterios — CA-RF-004-01.

#### Scenario: Autopromoción denegada

- **GIVEN** un Cliente autenticado.
- **WHEN** intenta asignarse Administrador y Event Owner mediante solicitudes directas a la API.
- **THEN** ambos cambios se rechazan y la cuenta conserva su rol.

Criterios — CA-RF-004-02.

### Requirement: Protección de contraseñas

Identity SHALL persistir contraseñas como hashes bcrypt. La exclusión de credenciales de los registros se verifica también en http-request-logging.

Trazabilidad — RNF-013.

#### Scenario: Persistencia de contraseña protegida

- **GIVEN** una cuenta de prueba con una contraseña conocida.
- **WHEN** se inspecciona la credencial persistida.
- **THEN** la contraseña se almacena como hash bcrypt y la contraseña en claro no aparece en su registro persistente.

Criterios — CA-RNF-013-01.
