# event-catalog Specification

## Purpose

Esta capacidad permite preparar, publicar y consultar eventos, y define cuándo un evento puede ofrecer entradas a la venta.

## Requirements

### Requirement: Propiedad y gestión comercial del evento

Catalog SHALL conservar un único Event Owner por evento. Permitirá al propietario la gestión de eventos propios y al Administrador las intervenciones autorizadas, aplicando identity-access. Los estados comerciales son DRAFT, PUBLISHED, CANCELLED y FINISHED.

Trazabilidad — RF-003, RF-005, RF-025, RN-006, AMB-001, AMB-013.

#### Scenario: Creación con datos mínimos y consulta posterior

- **GIVEN** un Event Owner autorizado con título, descripción, categoría, organizador, participantes, ubicación y fecha para un evento.
- **WHEN** guarda el evento, configura zonas, asientos cuando proceden y precios mediante las operaciones propietarias, y consulta el resultado.
- **THEN** obtiene los datos guardados, la configuración autorizada y el estado DRAFT con un único propietario.

Criterios — CA-RF-025-01.

#### Scenario: Datos mínimos incompletos

- **GIVEN** un Event Owner autorizado cuya solicitud omite un dato obligatorio del evento.
- **WHEN** intenta guardar la solicitud incompleta.
- **THEN** la operación se rechaza y no persiste un cambio inválido.

Criterios — CA-RF-025-01.

#### Scenario: Gestión por el propietario

- **GIVEN** un Event Owner y un evento propio en preparación.
- **WHEN** actualiza un dato permitido y consulta nuevamente.
- **THEN** el cambio queda registrado para ese evento.

Criterios — CA-RF-005-01.

#### Scenario: Intento sobre evento ajeno

- **GIVEN** un Event Owner que no es propietario del evento.
- **WHEN** intenta modificarlo o publicarlo directamente.
- **THEN** el evento conserva sus datos y estado.

Criterios — CA-RF-003-02.

### Requirement: Publicación y oferta efectiva

Catalog SHALL publicar eventos con datos e inventario válidos y ofrecer el listado y detalle de eventos publicados. La oferta comprable SHALL exigir además habilitación efectiva de Ticketing. Las vistas y la publicación comercial no autorizan por sí mismas la admisión de nuevas reservas ni la confirmación de compras.

Trazabilidad — RF-005, RF-008, RN-011, AMB-002, ADR-007.

#### Scenario: Publicación y habilitación válidas

- **GIVEN** un evento DRAFT con datos e inventario válidos y su propietario autorizado.
- **WHEN** publica el evento y se confirma la habilitación efectiva en Ticketing.
- **THEN** el evento queda PUBLISHED y el Cliente lo puede consultar como comprable.

Criterios — CA-RF-005-01.

#### Scenario: Publicación sin inventario válido

- **GIVEN** un evento DRAFT cuya configuración de inventario exigida aún no está preparada.
- **WHEN** su propietario intenta publicarlo.
- **THEN** no se completa la publicación y la venta no queda habilitada.

#### Scenario: Listado y detalle de eventos publicados

- **GIVEN** un evento publicado y otro en borrador.
- **WHEN** el Cliente consulta el catálogo y el detalle del publicado.
- **THEN** la API devuelve los datos públicos del publicado y el borrador no se ofrece como publicado.

Criterios — CA-RF-005-01.

#### Scenario: Compra en evento no elegible

- **GIVEN** casos DRAFT, CANCELLED, FINISHED y PUBLISHED con venta sin habilitar o ya cerrada.
- **WHEN** un Cliente intenta comprar por API en cada caso.
- **THEN** Ticketing rechaza las compras y el inventario no cambia.

Criterios — CA-RF-005-02.

### Requirement: Cierre comercial sin pérdida de compromisos

Catalog y Ticketing SHALL impedir nuevas reservas y compras después del cierre efectivo y preservar ventas e historial. La cancelación de eventos con ventas confirmadas queda inhabilitada hasta aprobar la política correspondiente. Una cancelación no borra ventas ni repone inventario vendido automáticamente.

Trazabilidad — RF-005, RF-006, RF-008, RN-011, AMB-002, ADR-007, OBS-006.

#### Scenario: Cancelación con ventas confirmadas

- **GIVEN** un evento con ventas confirmadas y sin una política de cancelación aprobada para ese caso.
- **WHEN** un actor autorizado intenta cancelarlo.
- **THEN** la cancelación no se habilita y el estado comercial, ventas e inventario comprometido se conservan.

#### Scenario: Cierre efectivo y compra posterior

- **GIVEN** un evento cuya venta se cerró efectivamente o cuyo estado es FINISHED.
- **WHEN** se intenta una compra nueva.
- **THEN** no se confirma la compra ni se modifica el inventario por el intento.

Criterios — CA-RF-005-02.
