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

#### Scenario: Hechos concurrentes con la activación

- **GIVEN** una generación candidata conciliada y hechos llegando de forma concurrente.
- **WHEN** se intenta activar la candidata y ocurre un hecho antes o después del corte, o falla la transacción de traspaso.
- **THEN** el cambio de referencia y versión es atómico. Todo hecho confirmado queda en la generación legible, sin efectos duplicados. Una activación abortada conserva la referencia anterior.

Criterios — CA-RNF-007-02, REV-II-005.

#### Scenario: Eliminación de derivados y replay tardío

- **GIVEN** snapshots vencidos, generaciones abandonadas y compras proyectadas que alcanzaron su plazo.
- **WHEN** actúa la limpieza y después se reentrega una compra ya purgada.
- **THEN** se invalidan las lecturas vencidas, se eliminan únicamente derivados según sus plazos y el replay no reincorpora compras purgadas. Se preservan preferencias y registros autoritativos.

Criterios — CA-RNF-007-02, REV-II-006.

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

#### Scenario: Snapshot fuera de presupuesto

- **GIVEN** una exportación autorizada que excede un límite de filas, bytes, tiempo o recursos, o se solapa con otra exportación del mismo propietario.
- **WHEN** se intenta materializar o publicar el snapshot.
- **THEN** el propietario aplica el presupuesto documentado, comunica la denegación y nunca entrega el resultado parcial como snapshot completo. Las operaciones normales conservan su acceso.

Criterios — OBS-007, REV-II-004.
