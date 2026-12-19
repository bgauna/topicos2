# Delta — Verificación de escalabilidad

## Purpose

Comprobar capacidad, orden, inventario y recuperación mediante mediciones reproducibles en un entorno aislado.

## ADDED Requirements

### Requirement: Plan y medición reproducibles

El incremento SHALL fijar y ratificar infraestructura, datos, recursos, usuarios, tasas, duración, perfiles, umbrales y validez antes de la serie definitiva de k6. La prueba completa SHALL ejecutarse separada de CI y registrar throughput, p95, p99, errores, cola, espera, procesamiento, recursos y SSE por separado.

Trazabilidad — RNF-012, RNF-019, DF-009, AMB-010, DEV-008.

#### Scenario: Plan parametrizado y tres ejecuciones comparables

- **WHEN** se coteja el plan con k6 y se repite el perfil bajo las mismas condiciones documentadas.
- **THEN** los resultados permiten evaluar tres repeticiones independientes contra umbrales fijados de antemano y separar 429 esperados, errores inesperados y carga no generada.

Criterios — CA-RNF-012-01, CA-RNF-019-01.

#### Scenario: Piloto y caracterización de un entorno académico compartido

- **GIVEN** un plan local con recursos, límites operativos, fixture proporcional y regla de selección documentados, sujeto a ratificación humana.
- **WHEN** se verifica el entorno mediante piloto y posteriormente se caracterizan escalones independientes de carga restaurando los datos.
- **THEN** se documenta disponibilidad, recursos compartidos, capacidad estable o saturación observada y toda medición no comparable. El piloto y la caracterización quedan separados de las repeticiones definitivas y se conserva la regla de selección aprobada, RSS del SUT, carga del generador y límites observados.
- **AND** la serie definitiva requiere un manifiesto previamente congelado y aprobado, sin alegar equivalencia con la infraestructura dedicada original ni alterar las garantías de negocio.

Criterios — CA-RNF-012-01, CA-RNF-019-01, REV-III-005, REV-III-006.

#### Scenario: Capacidad de canales y coste de guarda en GENERAL

- **WHEN** se evalúan progresivamente las conexiones SSE auténticas y, por separado, la fixture de REV-III-008 con 3.000 tickets GENERAL.
- **THEN** se registran cuotas, latencias, RSS, recuperación, recursos y restricciones de comparabilidad, y el coste de las consultas bajo guardas reales con restauración y cotejo propietario.
- **AND** cualquier volumen o topología condicionados cuya viabilidad no se acredite queda identificado como pendiente; los objetivos históricos permanecen trazables.

Criterios — CA-RF-022-01/02, CA-RNF-012-01, CA-RNF-019-01, REV-III-004, REV-III-008.

### Requirement: Integridad y recuperación bajo carga

Las verificaciones SHALL cubrir asientos numerados, cupo por zona, saturación, pérdida de consumidores, expiraciones, devoluciones y coexistencia de venta convencional y masiva. Cada ejecución coteja secuencias, resultados durables, reposiciones e inventario después del drenaje. Una violación de orden, unicidad o capacidad impide aprobar aunque se alcancen los objetivos de latencia.

Trazabilidad — RN-001 a RN-005, RNF-006, RNF-011, RNF-012, RNF-019.

#### Scenario: Última unidad y recuperación con consumidores múltiples

- **WHEN** la carga compite por la última unidad de ambas modalidades y se interrumpe un consumidor antes o después del commit.
- **THEN** se documentan la recuperación, el orden, la ausencia de sobreventa y la conservación de resultados durables.

Criterios — CA-RNF-006-04, CA-RNF-012-01, CA-RNF-011-01.

#### Scenario: Medición estable, expiraciones y corrida inconclusa

- **GIVEN** perfiles ratificados con mezcla, permisos, vigencia, cupo y criterio de censura definidos antes de la serie.
- **WHEN** se miden por separado estabilidad y expiraciones, y el generador pierde la carga en una repetición.
- **THEN** cada perfil se evalúa con su umbral propio. Se preserva la corrida inconclusa, se verifica la integridad y se requieren las tres repeticiones válidas y satisfactorias previstas.

Criterios — CA-RNF-012-01, CA-RNF-019-01, REV-III-005, REV-III-006.
