# core-web-journeys Specification

## Purpose

Esta capacidad define los recorridos web del Core y los estados que cada actor debe poder reconocer al usar el sistema.

## Requirements

### Requirement: Mockups académicos por actor

La entrega SHALL incluir mockups en Vue para Cliente, Event Owner y Administrador que representen los recorridos y estados de éxito, error e indisponibilidad aplicables. Su revisión es independiente de la integración funcional.

Trazabilidad — RF-027, RNF-023, DF-010, AMB-015, EA-003, ADR-012.

#### Scenario: Revisión visual de los tres recorridos

- **GIVEN** los mockups de los tres roles.
- **WHEN** se recorren las pantallas previstas en el Core.
- **THEN** cada flujo muestra sus pantallas y los estados de éxito, error e indisponibilidad cuando correspondan.

Criterios — CA-EA-003-01.

### Requirement: Vistas integradas con APIs reales

Las vistas funcionales SHALL usar Vue 3, Vite y JavaScript y consumir las APIs reales del Core mediante Gateway. Los servicios backend conservan la autoridad de permisos e inventario.

Trazabilidad — RF-027, RNF-023, DF-010, AMB-015, ADR-012.

#### Scenario: Integración y autoridad verificables

- **GIVEN** vistas funcionales y APIs ejecutándose con identidades de los tres roles.
- **WHEN** se ejercitan los recorridos del Core y se inspeccionan dependencias, tráfico y un rechazo de permiso del backend.
- **THEN** las vistas usan el stack aprobado y APIs reales y reflejan el rechazo sin ejecutar la operación protegida.

Criterios — CA-RNF-023-01.

### Requirement: Recorrido funcional del Cliente

La Web SHALL permitir al Cliente registrarse, iniciar sesión, listar eventos, consultar detalle, elegir asiento o zona, reservar, comprar y consultar sus tickets propios.

Trazabilidad — RF-027, RNF-023, AMB-015.

#### Scenario: Recorrido completo de compra

- **GIVEN** una instancia del Core con frontend y APIs disponibles y un evento publicado y habilitado.
- **WHEN** el Cliente se registra, inicia sesión, lista y consulta el evento, selecciona asiento o zona, reserva, compra y consulta su ticket.
- **THEN** las vistas ejercitan las APIs y el ticket consultado corresponde a la compra persistida.

Criterios — CA-RF-027-01.

### Requirement: Recorrido funcional del Event Owner

La Web SHALL permitir al Event Owner iniciar sesión, gestionar eventos propios, configurar zonas y asientos, publicar y consultar el resultado de las operaciones.

Trazabilidad — RF-027, RNF-023, AMB-015.

#### Scenario: Gestión y publicación de evento propio

- **GIVEN** un Event Owner con credenciales válidas e inventario configurable.
- **WHEN** inicia sesión, gestiona su evento, configura zonas y asientos y publica.
- **THEN** la interfaz refleja el resultado de las operaciones autorizadas y el evento publicado aparece en la API de listado.

Criterios — CA-RF-027-02.

### Requirement: Recorrido funcional del Administrador

La Web SHALL permitir al Administrador iniciar sesión, gestionar usuarios, roles y eventos y consultar ventas e información operativa conforme a administrative-operations.

Trazabilidad — RF-026, RF-027, RNF-023, AMB-014, AMB-015.

#### Scenario: Gestiones y consultas administrativas

- **GIVEN** un Administrador con credenciales válidas y datos de prueba del Core.
- **WHEN** inicia sesión y accede a usuarios, roles, eventos, ventas e información operativa.
- **THEN** las vistas consumen las APIs y muestran los resultados permitidos.

Criterios — CA-RF-027-03.

### Requirement: Estados observables de la interfaz

La Web SHALL distinguir éxito, error devuelto por API, fallo de red, acceso denegado, indisponibilidad de inventario, reserva vencida y pago rechazado. La confirmación visible exige un resultado confirmado por el backend.

Trazabilidad — RF-027, RNF-023, AMB-015.

#### Scenario: Indisponibilidad y error de API

- **GIVEN** un asiento ocupado y una respuesta de error controlada en otra operación.
- **WHEN** el Cliente intenta reservar el asiento y luego realiza la operación que falla.
- **THEN** la interfaz distingue indisponibilidad y error y no presenta una compra confirmada.

Criterios — CA-RF-027-04.

#### Scenario: Fallo de red durante una operación

- **GIVEN** un recorrido funcional cuya conexión con el Gateway se interrumpe.
- **WHEN** una vista queda sin un resultado confirmado de la API.
- **THEN** la interfaz indica el fallo de comunicación y no atribuye éxito a la operación.

#### Scenario: Acceso denegado

- **GIVEN** una cuenta sin permiso sobre un recurso.
- **WHEN** la API deniega su operación.
- **THEN** la vista presenta el acceso denegado sin mostrar resultados reservados para un rol autorizado.

#### Scenario: Reserva vencida o pago rechazado

- **GIVEN** una reserva vencida y, en un recorrido separado, una reserva vigente con pago rechazado.
- **WHEN** el Cliente realiza el paso correspondiente de compra.
- **THEN** la vista distingue vencimiento de rechazo de pago y no indica que se emitieron tickets.
