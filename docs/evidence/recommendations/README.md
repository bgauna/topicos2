# Evidencia funcional y mediciones de Recommendations

La [CI 49951696371](https://github.com/bgauna/topicos2/actions/runs/49951696371) verificó el HEAD `08fa979d768d115551ad4ab5cdaa400c7c378f11` del [PR #23](https://github.com/bgauna/topicos2/pull/23). El runner probó el árbol `ab8bc58b8ebef2332475d520965dd3e1bc04bd55`. Se seleccionaron siete archivos del [artefacto 17070231819](https://github.com/bgauna/topicos2/actions/runs/49951696371/artifacts/17070231819) y se conservaron sus bytes originales. El ZIP de origen medía 1.884.340 bytes y su SHA-256 era `5dbbb7ef76b223f65d2f84703b79d493bdd73cfe335c710ca7b19cf2ec1e1d41`.

| Archivo | Evidencia | Bytes | SHA-256 |
| --- | --- | ---: | --- |
| [01-inicio-en-frio.png](01-inicio-en-frio.png) | Selección inicial sin preferencias. | 82.821 | `b759c9d90f8e0397d64de82305a8821f836a440a653450ce981926f24dec21b5` |
| [02-rank-teatro.png](02-rank-teatro.png) | Perfil de teatro, puntuación y explicación de señales. | 96.633 | `24f9a8a14c1f2d37c9c4e1dd7fdbacd764d16887cba5dc4015e68d74d6e7f02e` |
| [03-rank-musica.png](03-rank-musica.png) | Segundo Cliente con un ranking distinto. | 82.203 | `435aaf70830a64e588ee7201f29c14ab40b6c14b076dd996a3e4a282611e7793` |
| [04-indisponibilidad.png](04-indisponibilidad.png) | Caída controlada. Las referencias visibles identifican solicitudes del piloto. | 83.925 | `31fc872f83c4186e7d8e09d25d59e6dfa87be3c4c95980d61bd80afef4ff0648` |
| [05-lista-vacia.png](05-lista-vacia.png) | Respuesta válida sin candidatos elegibles. | 63.186 | `89f418c9faf09b1ed15a1fc3f8572dd79a0dc9b734c38c160c0b2b5316b0d97d` |
| [capacity.json](capacity.json) | Materialización, paginación, impacto y rechazo de exceso por propietario. | 2.156 | `19eafaab541ebd1dc626c166478df68c6b32c1603dcd77bc957ec3f4ed4f3d59` |
| [cache-comparison.json](cache-comparison.json) | Dos muestras de ocho consultas al mismo perfil con y sin Redis. | 1.365 | `4a08b2ee8d6943ea19e6459327fc2b70caa77377fd8d6a6dbfdc3e9d3b1e62ae` |

Chromium recorrió Gateway y los servicios reales usando datos sintéticos. La inspección de las capturas encontró títulos, preferencias ficticias y referencias operativas del piloto. Los dos JSON contienen mediciones agregadas. Los siete archivos suman 412.289 bytes.

## Reportes y reproducción

| Entrada del artefacto | Resultado cotejado en el ZIP | Comando desde la raíz |
| --- | --- | --- |
| `unit.json` | 129/129 | `npm test -- --reporter=default --reporter=json --outputFile=reports/unit.json` |
| `integration.json` | 140/140 | `npm run test:integration -- --reporter=default --reporter=json --outputFile=reports/integration.json` |
| `core.json` | 3/3 | `npm run test:core -- --reporter=default --reporter=json --outputFile=reports/core.json` |

Los reportes suman 272 casos distintos. El comando de contratos vuelve a ejecutar 68 casos ya incluidos en las pruebas generales. Los reportes completos se referencian en la CI y se regeneran con los comandos indicados. Las cinco capturas y los dos JSON se regeneran en `reports/recommendations/` siguiendo la [guía de demostración](../../preparation/recommendations-closure.md#instalación-verificación-y-demostración). Los nuevos tiempos e identificadores dependen del entorno de ejecución.

Desde esta carpeta, `Get-ChildItem -File *.png,*.json | Get-FileHash -Algorithm SHA256` permite cotejar los siete hashes locales con la tabla. Los mismos hashes se obtienen con `sha256sum -- *.png *.json` en Linux.
