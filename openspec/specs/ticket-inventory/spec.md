# ticket-inventory Specification

## Purpose

Esta capacidad gobierna la configuración y disponibilidad de asientos numerados y cupos, y protege los compromisos existentes.

## Requirements

### Requirement: Configuración autorizada de zonas y precios

Ticketing SHALL permitir a un actor autorizado configurar zonas numeradas con asientos identificados de forma única dentro de su zona, zonas no numeradas con cupo y sus precios. Al vender, el ticket numerado identifica su asiento y el no numerado consume una unidad de su zona.

Trazabilidad — RF-006, RF-007, RN-007, AMB-002.

#### Scenario: Configuración de zona numerada

- **GIVEN** un actor autorizado y un evento en preparación.
- **WHEN** configura una zona numerada con asientos identificados y precios.
- **THEN** la zona conserva la configuración para la modalidad numerada.

Criterios — CA-RF-006-01.

#### Scenario: Identificador repetido

- **GIVEN** una zona numerada con un identificador de asiento ya utilizado.
- **WHEN** se intenta agregar otro asiento con el mismo identificador en esa zona.
- **THEN** el cambio se rechaza y se conserva un solo asiento con ese identificador.

Criterios — CA-RF-006-02.

#### Scenario: Configuración de zona por cupo

- **GIVEN** un actor autorizado y un evento en preparación.
- **WHEN** configura una zona no numerada con cupo y precio.
- **THEN** la zona admite la modalidad por cupo.

Criterios — CA-RF-006-01.

#### Scenario: Emisión por modalidad

- **GIVEN** una zona numerada y otra por cupo con disponibilidad y condiciones válidas de compra.
- **WHEN** dos Clientes completan una compra, uno por asiento y otro por zona.
- **THEN** el primer ticket identifica su asiento y el segundo consume una unidad de su zona.

Criterios — CA-RF-007-01.

### Requirement: Exclusividad y capacidad comprometida

Ticketing SHALL decidir sobre el inventario transaccional de PostgreSQL. Un asiento admite como máximo una venta activa y excluye reservas vigentes incompatibles entre sí o con esa venta. Las reservas vigentes más las ventas activas de una zona se mantienen dentro de su cupo, contando una sola vez cada unidad convertida.

Trazabilidad — RF-012, RF-013, RN-001, RN-002, RN-009, RNF-002, AMB-005, OBS-001.

#### Scenario: Último asiento bajo demanda concurrente

- **GIVEN** dos Clientes autorizados y un último asiento disponible.
- **WHEN** ambos intentan reservarlo simultáneamente.
- **THEN** solo uno obtiene una reserva vigente, el otro recibe indisponibilidad y no se genera ninguna venta.

Criterios — CA-RF-012-01.

#### Scenario: Demandas simultáneas por cupo

- **GIVEN** una zona con N unidades libres y demanda simultánea superior a N.
- **WHEN** se procesan las reservas y luego se confirman algunas de las admitidas.
- **THEN** se rechaza el exceso y el compromiso conserva el límite sin contabilizar doble ninguna unidad convertida.

Criterios — CA-RF-013-01.

#### Scenario: Asiento previamente vendido

- **GIVEN** un asiento con venta activa aunque una lectura anterior mostraba disponibilidad.
- **WHEN** un Cliente intenta reservar ese asiento.
- **THEN** la decisión transaccional rechaza la reserva y la venta activa permanece única.

Criterios — CA-RNF-002-01.

### Requirement: Protección de la configuración comprometida

Ticketing SHALL rechazar cambios de zonas, asientos o cupos que invaliden reservas vigentes o ventas activas. Las reservas y compras preservan sus precios conforme a ticket-reservations y ticket-purchases.

Trazabilidad — RF-006, RN-002, RN-011, AMB-002.

#### Scenario: Reducción de capacidad incompatible

- **GIVEN** una zona con reservas vigentes y ventas activas.
- **WHEN** se intenta reducir el cupo por debajo del total comprometido.
- **THEN** se rechaza el cambio y se conservan la capacidad, las reservas y las ventas.

Criterios — CA-RF-006-03.

#### Scenario: Cambio de asiento incompatible

- **GIVEN** asientos comprometidos por reservas vigentes o ventas activas.
- **WHEN** se intenta cambiar su configuración de forma incompatible.
- **THEN** se rechaza el cambio sin alterar los compromisos ni la configuración anterior.

Criterios — CA-RF-006-03.
