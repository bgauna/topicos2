# Delta — Verificación de escalabilidad

## Purpose

Comprobar capacidad, orden, inventario y recuperación mediante mediciones reproducibles en un entorno aislado.

## ADDED Requirements

### Requirement: Plan y medición reproducibles

El incremento SHALL fijar y ratificar antes de medir la infraestructura, datos, recursos, usuarios, tasa, duración, perfiles y umbrales de k6. La prueba completa SHALL ejecutarse separada de CI y registrar throughput, p95, p99, errores, cola, espera y procesamiento por separado.

Trazabilidad — RNF-012, RNF-019, DF-009, AMB-010, DEV-008.

#### Scenario: Plan parametrizado y dos ejecuciones comparables

- **WHEN** se coteja el plan con k6 y se repite el perfil bajo las mismas condiciones documentadas.
- **THEN** los resultados permiten evaluar cada ejecución contra umbrales fijados de antemano y separar 429 esperados, errores inesperados y carga no generada.

Criterios — CA-RNF-012-01, CA-RNF-019-01.

### Requirement: Integridad y recuperación bajo carga

Las verificaciones SHALL cubrir asientos numerados, cupo por zona, saturación y pérdida de consumidores. Cada ejecución coteja secuencias, resultados durables, reposiciones e inventario después del drenaje. Una violación de orden, unicidad o capacidad impide aprobar aunque se alcancen los objetivos de latencia.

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
