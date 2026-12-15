# Spec Delta

## Purpose

Permitir que cada Cliente gestione sus preferencias y descubra eventos públicos mediante recomendaciones reproducibles basadas en sus propias señales.

## ADDED Requirements

### Requirement: Preferencias privadas del Cliente

Recommendations SHALL permitir consultar y reemplazar las categorías propias a través de Gateway. La titularidad se obtiene de la identidad autenticada vigente. La escritura confirmada afecta las consultas de ese Cliente y la lista vacía elimina sus preferencias explícitas.

Trazabilidad — RF-018, RF-028, RNF-020, AMB-006.

#### Scenario: Guardado y lectura del perfil propio

- **GIVEN** un Cliente autenticado y categorías válidas.
- **WHEN** guarda sus categorías y vuelve a consultar.
- **THEN** obtiene la selección persistida y la siguiente recomendación usa esa selección.

Criterios — CA-RF-028-01, CA-RNF-020-01.

#### Scenario: Aislamiento y rechazo de entradas

- **GIVEN** dos Clientes con categorías distintas y una cuenta sin privilegios vigentes.
- **WHEN** una solicitud intenta indicar otra identidad, enviar categorías inválidas o acceder sin rol válido.
- **THEN** se rechaza según el contrato, sin revelar ni modificar preferencias ajenas.

Criterios — CA-RF-028-01, ADR-006.

### Requirement: Ranking reproducible y explicable

Recommendations SHALL ordenar eventos públicos futuros mediante reglas normalizadas de preferencias, compras, popularidad y proximidad. A igual entrada, instante y versión de política, retorna el mismo orden y explica las señales del perfil que aportaron.

Trazabilidad — RF-018, RNF-020, DF-006, AMB-006.

#### Scenario: Dos perfiles sobre los mismos candidatos

- **GIVEN** dos Clientes con preferencias e historiales distintos y el mismo catálogo de prueba.
- **WHEN** consultan con un instante fijo.
- **THEN** el ranking, la puntuación y la explicación de cada perfil coinciden con los ejemplos aprobados y sus desempates.

Criterios — CA-RF-018-01, CA-RNF-020-01.

#### Scenario: Límite temporal común entre ranking y caché

- **GIVEN** compras en ambos bordes de ventana y resultados calculados a partir de un mismo minuto UTC.
- **WHEN** se consulta en ese minuto y en el siguiente, o alcanza su fecha de inicio un evento devuelto.
- **THEN** cada resultado utiliza la ventana de su minuto, excluye los bordes vencidos y una respuesta anterior al límite no se reutiliza después de vencer.

Criterios — CA-RF-018-01, CA-RNF-020-01, REV-II-001.

#### Scenario: Elegibilidad y cambios en una señal

- **GIVEN** eventos futuros publicados, eventos pasados y eventos en estados no públicos.
- **WHEN** se aplica una actualización conocida del historial o de preferencias.
- **THEN** el ranking converge al esperado según las señales actualizadas y presenta únicamente candidatos elegibles.

Criterios — CA-RF-018-01, CA-RNF-020-01.

#### Scenario: Arranque en frío

- **GIVEN** una proyección disponible y un Cliente sin preferencias ni historial.
- **WHEN** pide recomendaciones.
- **THEN** obtiene el orden por popularidad y proximidad definido para el arranque en frío, identificado en la respuesta.

Criterios — CA-RF-018-02, CA-RF-028-02.

### Requirement: Recorrido web de recomendaciones

La Web SHALL permitir guardar categorías y consultar recomendaciones propias mediante Gateway. Mostrará carga, éxito, arranque en frío, lista vacía y error. Una falla de la API o de la proyección se distingue de un perfil sin señales.

Trazabilidad — RF-028, RNF-023, AMB-006.

#### Scenario: Interacción con APIs reales

- **WHEN** un Cliente guarda categorías y abre sus recomendaciones desde la Web.
- **THEN** la Web llama a las APIs autorizadas y muestra los resultados de ese Cliente con su explicación.

Criterios — CA-RF-028-01, CA-RNF-023-01.

#### Scenario: Estado inicial y falla diferenciados

- **GIVEN** una ejecución con un perfil sin señales y otra con una API indisponible.
- **WHEN** el Cliente abre la vista.
- **THEN** la primera muestra el arranque en frío y la segunda comunica el error sin mostrar datos de otra sesión.

Criterio — CA-RF-028-02.
