# Delta — Búsqueda avanzada de eventos

## ADDED Requirements

### Requirement: Filtros públicos combinables

Catalog SHALL buscar eventos publicados en PostgreSQL, aplicar AND entre tipo o categoría, organizador, participante y rango de inicio, y comparar el texto sin distinción de mayúsculas o acentos. Cada límite de fecha SHALL representar un instante explícito. Un rango válido sin coincidencias retorna una lista vacía.

Trazabilidad — RF-019, RNF-021, DF-008, AMB-008.

#### Scenario: Intersección, bordes e inexistencia

- **GIVEN** eventos que cumplen cada subconjunto, límites de inicio y coincidencias en borrador.
- **WHEN** se consulta el conjunto de filtros o una combinación válida sin resultados.
- **THEN** se devuelve la intersección pública, con inicio inclusivo y fin exclusivo, o la lista vacía que corresponda.

Criterios — CA-RF-019-01, CA-RF-019-02.

### Requirement: Relevancia y páginas deterministas

Catalog SHALL ordenar en PostgreSQL por puntuación ponderada de campos coincidentes, luego por instante de inicio e identificador ascendentes. La API SHALL limitar cada página y ligar su cursor a la consulta normalizada. En un conjunto estable, una página posterior continúa sin duplicar resultados.

Trazabilidad — RF-019, RNF-021, AMB-008.

#### Scenario: Variaciones de texto, relevancia y empates

- **GIVEN** eventos y participantes con acentos, mayúsculas, distintas puntuaciones y empates.
- **WHEN** se repite una búsqueda con variantes equivalentes y se recorre más de una página.
- **THEN** PostgreSQL devuelve el mismo orden, resuelve empates por inicio e identificador y no duplica eventos por coincidencias múltiples de participante.

Criterios — CA-RF-019-03, CA-RNF-021-01.

#### Scenario: Cursor incompatible y entrada inválida

- **WHEN** se cambia un filtro con un cursor vigente o se pasa una fecha, límite o cursor inválido.
- **THEN** la API identifica el error de validación y conserva la consulta original sin efectos.
