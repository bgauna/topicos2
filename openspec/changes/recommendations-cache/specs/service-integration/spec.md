# Spec Delta

## ADDED Requirements

### Requirement: Proyecciones recuperables de Recommendations

Recommendations SHALL mantener proyecciones propias de catálogo y compras mediante hechos versionados. El efecto y la deduplicación se confirman juntos antes del ACK. El servicio SHALL recuperar historial anterior a la retención mediante lecturas autorizadas de los propietarios, con corte comprobable y reconciliación.

Trazabilidad — RNF-020, RNF-007, RNF-022, OBS-007, ADR-004, ADR-005, ADR-009.

#### Scenario: Inicio con historial fuera de retención

- **GIVEN** una proyección vacía y hechos previos fuera de JetStream.
- **WHEN** se inicializa desde fuentes autorizadas y llegan hechos durante las exportaciones.
- **THEN** el corte y la reconciliación producen catálogo e historial equivalentes a los registros autorizados, sin pérdida ni duplicación.

Criterios — CA-RNF-020-01, CA-RNF-007-02, OBS-007.

#### Scenario: Reentrega después del commit

- **GIVEN** un hecho cuyo efecto se confirmó y cuyo ACK se perdió.
- **WHEN** se reentrega ese hecho, incluso fuera de la ventana de deduplicación del transporte.
- **THEN** se reconoce el efecto previo y no se suma de nuevo una compra ni se retrocede una revisión de catálogo.

Criterios — CA-RNF-007-01, CA-RNF-022-02.

#### Scenario: Interrupción o corte incompleto

- **GIVEN** una reconstrucción interrumpida o una brecha detectada en la captura.
- **WHEN** se recupera el servicio.
- **THEN** reanuda desde evidencia durable o reinicia un corte verificable. Mientras el historial sea incierto informa indisponibilidad sin confundirlo con ausencia de señales.

Criterios — CA-RNF-007-02, OBS-007.

### Requirement: Independencia y límites de integración

Catalog y Ticketing SHALL conservar sus escrituras y la compatibilidad de los hechos existentes durante una caída de Recommendations. Las exportaciones para reconstrucción SHALL ser internas, acotadas y autorizadas por destino. Cada servicio conserva la propiedad de su base.

Trazabilidad — RNF-020, RNF-006, RNF-014, RNF-022, ADR-004, ADR-005.

#### Scenario: Consumidor indisponible durante una venta

- **WHEN** Recommendations está desconectado y Ticketing confirma una compra válida.
- **THEN** la compra y su outbox se confirman localmente y la proyección incorpora el hecho al recuperar el consumidor.

Criterios — CA-RNF-007-01, CA-RNF-022-02.

#### Scenario: Exportación sin credenciales autorizadas

- **WHEN** un Cliente, otro servicio o un solicitante sin el permiso de exportación intenta usar el contrato de recuperación.
- **THEN** el propietario rechaza la solicitud y no devuelve datos proyectables ni acceso a su almacenamiento.

Criterios — RNF-013, RNF-014, ADR-006.
