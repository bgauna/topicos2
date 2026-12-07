# Tasks

Plan de implementación para revisión de Briant + Fernando. Los requisitos observables están en los nueve [deltas](specs/) y los mecanismos en el [diseño aprobado y precisado](design.md). AP-038, AP-039 y REV-022 a REV-024 se registran en [ADR-013](../../../../docs/architecture/adr/ADR-013.md). Cada grupo aterriza sus contratos, pruebas y documentación en la misma unidad de trabajo. Los bloques A–W del prompt corresponden a G01–G23. Las pruebas de integración requieren motor real cuando se indican.

## 1. Fundaciones del monorepo

**G01 · Bloque A.** Workspaces y contratos. Precedencia técnica y de contratos: ninguna. Decisiones DT-I-001, DT-I-009, DT-I-013. Referencias RNF-016, RNF-017. Cierre del grupo: fundaciones reproducibles, configuración validada y CI inicial, con resultados registrados y revisión humana para integrar.

- [x] 1.1 Crear los manifiestos ESM de los workspaces aprobados, incluido `packages/contracts`, fijar Node según `.nvmrc` y generar el lockfile. Verificar `npm ci` desde checkout limpio y la resolución de cada workspace.
- [x] 1.2 Definir scripts raíz y la estructura inicial de contratos sin modelos compartidos. Verificar formato, lint y validación de configuración con un caso Zod válido y otro rechazado.
- [x] 1.3 Configurar CI inicial con Node fijado, `npm ci`, lint, formato, validación de la configuración disponible y OpenSpec 2.2.0. Registrar ejecución válida y fallo ante una infracción deliberada.

## 2. Entorno propietario y arranque

**G02 · Bloque B.** Infra, PostgreSQL y JetStream. Precedencia técnica y de contratos: G01. Decisiones DT-I-001, DT-I-002, DT-I-013. Referencias RNF-014, RNF-015, DF-011, DF-012, REV-027 y REV-035. Cierre del grupo: infraestructura y datos piloto verificados con PostgreSQL y JetStream reales, persistencia ante reinicio, resultados registrados y revisión humana para integrar. Los procesos funcionales se incorporan en sus grupos.

**Condición de entrada a G02.** Antes de iniciar el grupo, registrar comando, resultado y código de salida de `docker version`, `docker info`, `docker ps`, `docker compose version` y `docker run --rm hello-world`. G02 y sus grupos dependientes esperan a que la comprobación esté satisfecha.

- [x] 2.1 Configurar Compose con redes privadas, volúmenes y readiness. Iniciar PostgreSQL y NATS JetStream reales, verificar el arranque, reiniciar cada dependencia por separado y comprobar disponibilidad, persistencia y operación de la dependencia no intervenida.
- [x] 2.2 Inicializar de forma reproducible las bases y roles propietarios con permisos separados de migración y ejecución. Probar escritura propia y denegación en base ajena con PostgreSQL real.
- [x] 2.3 Documentar y reproducir el arranque inicial, las migraciones piloto y la recuperación con datos conservados.

## 3. Frontera HTTP, contratos y bitácora

**G03 · Bloque C.** Gateway y servicios. Precedencia técnica y de contratos: G01. Decisiones DT-I-009, DT-I-011. Referencias RNF-009, RNF-013, RNF-016, CA-RNF-009-01. Cierre del grupo: evidencia de Supertest y reloj controlado, resultados registrados y revisión humana para integrar.

- [x] 3.1 Definir adaptadores Express, Zod y contrato común de errores sanitizados; verificar éxito, ruta inexistente, entrada inválida y errores de negocio con Supertest.
- [x] 3.2 Implementar Pino, Request ID y Correlation ID y finalizador previo al envío; probar medición monotónica, tiempos de autenticación/autorización, correlación y ausencia de secretos en éxito, rechazo y error interno.
- [x] 3.3 Publicar contratos HTTP iniciales OpenAPI de los resultados realmente expuestos y verificar ejemplos válidos e inválidos desde CI.

## 4. Identity y roles

**G04 · Bloque D.** Identity. Precedencia técnica y de contratos: G02, G03. Decisiones DT-I-002, DT-I-007, DT-I-009. Referencias RF-001, RF-002, RF-003, RF-004, RF-023, RF-024, RNF-013, OBS-005. Cierre del grupo: evidencia de PostgreSQL y Supertest, resultados registrados y revisión humana para integrar.

- [x] 4.1 Migrar usuarios y roles, normalización, bcrypt y seed administrativo idempotente; verificar registro exclusivo Cliente, credenciales protegidas y seed en base limpia.
- [x] 4.2 Emitir y validar JWT RS256, claims, rotación, expiración y auth_version; probar JWT válido, inválido, manipulado, vencido y acceso sin token. Probar además el inicio de sesión con credenciales inválidas y una cuenta deshabilitada.
- [x] 4.3 Implementar promoción, consulta interna de privilegios vigentes y contratos OpenAPI; probar promoción autorizada, autopromoción y versión obsoleta. Probar el rechazo del JWT anterior a una promoción.

## 5. Gateway y fronteras de confianza

**G05 · Bloque E.** Gateway y servicios. Precedencia técnica y de contratos: G03, G04. Decisiones DT-I-007, DT-I-009, DT-I-011. Referencias RF-003, RN-007, RNF-005, RNF-006, OBS-005, REV-023. Cierre del grupo: evidencia de Supertest e integración HTTP, resultados registrados y revisión humana para integrar.

- [x] 5.1 Implementar enrutamiento, verificación JWT, descarte de cabeceras no confiables y propagación correlacionada; probar cabeceras falsas y rutas internas no expuestas.
- [x] 5.2 Autenticar servicio y ACL por operación, con autorización fresca y fallo seguro ante Identity caído. Probar en rutas controladas acceso directo, credencial inválida, cuenta deshabilitada, rol obsoleto, fallo seguro de Identity y denegación por rol y titularidad con recursos de prueba.
- [x] 5.3 Aplicar presupuesto temporal y reconsulta/reenvío permitido para operaciones identificadas; verificar timeout incierto, error sanitizado y ausencia de reintento de escrituras no seguras.

## 6. Modelo comercial y outbox de Catalog

**G06 · Bloque F.** Catalog. Precedencia técnica y de contratos: G02, G05. Decisiones DT-I-001, DT-I-002, DT-I-008, DT-I-009, DT-I-010. Referencias RF-005, RF-025, RN-006, RNF-022, REV-008. Cierre del grupo: evidencia de API y transacciones reales, resultados registrados y revisión humana para integrar.

- [x] 6.1 Migrar eventos, participantes, estados, revisiones, intenciones y outbox del propietario; verificar constraints, consulta propia y aislamiento PostgreSQL. Definir y validar `CatalogEventRevised v1` según DT-I-010 antes de su primera persistencia. Cubrir Event ID estable, metadatos, versión, revisión y payload.
- [x] 6.2 Implementar creación, edición y consultas privadas, y persistir revision comercial y evento pendiente en el mismo commit cuando corresponda; probar rechazo por propietario ajeno y rollback sin evento. Comparar el evento propio y el evento ajeno antes y después de editar. Validar el evento antes de persistirlo con la mutación en el mismo commit y probar el rollback de ambos.
- [x] 6.3 Documentar contratos privados y comerciales de este grupo y probar datos completos, campos faltantes, NATS inactivo y hecho pendiente recuperable sin afirmar que se despachó. Con NATS caído, inspeccionar el pendiente recuperable.

## 7. Persistencia de inventario y precio

**G07 · Bloque G.** Ticketing. Precedencia técnica y de contratos: G02, G05. Decisiones DT-I-002, DT-I-003, DT-I-006, DT-I-009. Referencias RF-006, RF-007, RF-012, RF-013, RN-001, RN-002, AP-038, OBS-001, OBS-004. Cierre del grupo: evidencia de Migraciones y pruebas de restricciones, resultados registrados y revisión humana para integrar.

- [x] 7.1 Migrar puerta, zonas, asientos, ocupaciones y guardas de configuración según modelo relacional; probar rechazos de NULL incompatibles, duplicados, modalidad, cupo negativo, exceso y claves cruzadas.
- [x] 7.2 Crear configuración local autorizada con revisión esperada y aritmética exacta; probar 0.00, negativos, precisión extra y overflow rechazados, y 0.01 aceptado.
- [x] 7.3 Proteger compromisos y clasificar la escritura bajo guarda; documentar y probar el rechazo de cambios críticos por ruta local y de compromisos incompatibles. Preparar compromisos persistidos en la base propietaria cuando aún no exista el flujo que los produce. Comprobar con barreras el orden de guardas de DT-I-003 y verificar que el rollback conserva configuración y compromisos.

## 8. Preparación, publicación y apertura

**G08 · Bloque H.** Catalog y Ticketing. Precedencia técnica y de contratos: G06, G07. Decisiones DT-I-003, DT-I-007, DT-I-008, DT-I-009, DT-I-010. Referencias RF-005, RF-006, RN-011, REV-023, REV-024, OBS-005, OBS-006. Cierre del grupo: evidencia de Comandos durables e integración, resultados registrados y revisión humana para integrar.

- [x] 8.1 Implementar PUBLISH y prepare/open con operationId, revisión, generación, digest, acuse y escritura atómica del outbox de publicación; verificar publicación con puerta abierta solo tras preparación válida. Reutilizar el contrato de G06 para `PUBLISHED` dentro del commit propietario. Probar publicación propia válida, inventario inválido y rechazo por Cliente y Owner ajeno. Comparar estado, puerta y outbox.
- [x] 8.2 Implementar consulta interna autorizada de intención y reanudación de comandos con credencial de servicio; probar JWT de usuario vencido, cambio de rol e intención ya autorizada tras reinicio, alcance incompatible y credencial interna inválida.
- [x] 8.3 Exponer y documentar consulta y repetición comercial por operación estable; probar pérdida de respuesta, mismo ID compatible/incompatible y acuse histórico separado del estado actual.

## 9. Catálogo público y lecturas privadas

**G09 · Bloque I.** Catalog, Gateway y Ticketing. Precedencia técnica y de contratos: G08. Decisiones DT-I-001, DT-I-008, DT-I-009. Referencias RF-005, RF-007, RF-025, AP-039, REV-020, RN-007. Cierre del grupo: evidencia de API pública/privada y dependencias fallidas, resultados registrados y revisión humana para integrar.

- [x] 9.1 Implementar listado y detalle solo PUBLISHED y autorización privada Owner/Admin; verificar los cuatro estados, acceso directo no público e inventario ajeno denegado. Preparar estados terminales con datos controlados en la base propietaria cuando aún no exista el flujo que los produce.
- [x] 9.2 Componer disponibilidad orientativa por Gateway con visibilidad acreditada; probar OPEN, CLOSED, PENDING, UNKNOWN, caída de Catalog, caída de Ticketing y que acceso directo no divulgue inventario.

## 10. Reserva y precio congelado

**G10 · Bloque J.** Ticketing. Precedencia técnica y de contratos: G07, G08, G09. Decisiones DT-I-002, DT-I-003, DT-I-004, DT-I-006, DT-I-009. Referencias RF-008, RF-009, RF-012, RF-013, RN-001, RN-002, AP-038, OBS-001, OBS-004. Cierre del grupo: evidencia de Concurrencia PostgreSQL y precio exacto, resultados registrados y revisión humana para integrar.

- [x] 10.1 Migrar reservas, líneas e instantáneas de precio y definir contrato de vigencia configurable inicialmente de 10 minutos; verificar modalidad, cotización obsoleta y precio congelado. Comprobar diez minutos y una duración alternativa configurada desde un instante conocido.
- [x] 10.2 Implementar reserva de asiento, cupo y múltiples unidades bajo guardas en orden; probar último asiento, demanda por cupo, recursos compatibles y rollback completo. Verificar la reserva autorizada bajo su titular y rechazar solicitudes con rol incompatible o titularidad ajena donde corresponda, sin un compromiso adicional. Comprobar con barreras el orden de guardas de DT-I-003 y el estado de inventario y reserva tras rollback.
- [x] 10.3 Probar por API el rechazo de reserva en DRAFT, CANCELLED, FINISHED, PUBLISHED sin habilitación y puerta cerrada sin efectos, con contratos actualizados. Preparar datos terminales controlados en las bases propietarias cuando aún no exista el flujo que los produce.

## 11. Expiración recuperable

**G11 · Bloque K.** Ticketing. Precedencia técnica y de contratos: G10. Decisiones DT-I-003, DT-I-004, DT-I-011. Referencias RF-009, RN-004, CA-RF-009-01 a 04, OBS-002. Cierre del grupo: evidencia de PostgreSQL real, barreras y reloj, resultados registrados y revisión humana para integrar.

- [x] 11.1 Implementar worker de lotes y selección persistente sin invertir guardas, tomando clock_timestamp() después de bloqueos; verificar límite exacto, atraso y liberación única.
- [x] 11.2 Ejercitar expiración simultánea, repetición, rollback y reinicio, con evidencia persistente y sin liberar ventas. Las carreras contra confirmación se integran en G14. Preparar un compromiso vendido controlado en Ticketing para comprobar que el worker lo conserva. Usar barreras para verificar orden de guardas y conservación de inventario y reservas después del rollback.

## 12. Confirmación, idempotencia y tickets

**G12 · Bloque L.** Ticketing. Precedencia técnica y de contratos: G10, G11. Decisiones DT-I-002, DT-I-003, DT-I-004, DT-I-005, DT-I-006, DT-I-009, DT-I-010. Referencias RF-010, RF-011, RF-012, RF-014, RN-003, RN-009, RNF-003, REV-022, OBS-003, OBS-004. Cierre del grupo: evidencia de Supertest y PostgreSQL real, resultados registrados y revisión humana para integrar.

- [x] 12.1 Migrar intentos, compras, líneas, tickets, claves y outbox con unicidad por reserva y digest inmutable. Definir y validar `PurchaseConfirmed v1` antes de su primera persistencia, con Event ID estable, metadatos, versión y payload. Verificar la validación del contrato y las restricciones persistentes.
- [x] 12.2 Implementar simulador determinista y confirmación con guardas, SHA-256, attemptRef, clave y precio histórico; probar aprobación, rechazo, conservación, nuevo intento válido y compra duplicada con claves distintas. Confirmar compra, inventario, tickets, resultado idempotente y outbox en la misma transacción. Con la operación disponible, comprobar el orden de guardas, el rollback antes del commit y la compra persistida con NATS caído. Probar el rechazo de confirmación de una reserva ajena y de compra en DRAFT, CANCELLED, FINISHED y PUBLISHED sin habilitación o con puerta cerrada. Verificar ausencia de compra y cambios de inventario en los rechazos.
- [x] 12.3 Implementar retención de 24 horas, limpieza, recuperación compatible y 409 de conflicto; probar misma clave concurrente, intentos con otra clave, poda y pérdida de respuesta sin nuevo efecto. Probar reenvío tras respuesta recibida, reenvío tras pérdida, contenido incompatible, igual clave de dos usuarios sobre inventario distinto y aislamiento por dos identificadores versionados de operación en el adaptador de prueba con el mismo usuario y clave sobre PostgreSQL real.
- [x] 12.4 Exponer contratos de reserva, intento y tickets propios; probar titularidad, intentos persistidos y ausentes, recuperación con puerta cerrada o vencimiento, y preservación de historial privado de eventos terminales. Probar consulta ajena de reserva, intento, compra o ticket donde corresponda, con denegación, ausencia de datos privados y estado persistente intacto.

## 13. Publicadores recuperables y JetStream

**G13 · Bloque M.** Catalog, Ticketing y NATS. Precedencia técnica y de contratos: G06, G08, G12. Decisiones DT-I-010, DT-I-011, DT-I-013. Referencias RNF-005, RNF-006, RNF-022, ADR-005, ADR-009, REV-008. Cierre del grupo: evidencia de JetStream y PostgreSQL reales, resultados registrados y revisión humana para integrar.

- [x] 13.1 Consumir los contratos de G06 y G12, configurar streams, subjects, ACL y `Nats-Msg-Id`, y cotejar ambos mensajes con un consumidor de integración autorizado. Verificar payload y confirmación de transporte en JetStream real.
- [x] 13.2 Implementar reclamación por token y lease, ACK de publicación, despacho posterior a confirmación, backoff y recuperación; probar broker indisponible, ACK perdido, reinicio, múltiples publicadores, lease vencido y repetición fuera de ventana. Registrar el despacho después del ACK y comprobar recuperación con el mismo Event ID sin repetir el efecto de negocio.

## 14. Cierre y carreras transversales

**G14 · Bloque N.** Catalog y Ticketing. Precedencia técnica y de contratos: G08, G10, G11, G12. Decisiones DT-I-003, DT-I-004, DT-I-005, DT-I-007, DT-I-008. Referencias RF-005, RF-009, RF-010, RN-011, REV-023, REV-024, OBS-001 a OBS-006. Cierre del grupo: evidencia de Barreras y estado persistente, resultados registrados y revisión humana para integrar.

- [x] 14.1 Implementar cierre temporal, finalización, cancelación, reapertura y cambio crítico por intención; probar ruta incorrecta, operación incompatible, reapertura y comandos atrasados.
- [x] 14.2 Probar carreras deterministas de cierre frente a reserva/compra, cancelación contra compra y rechazo durable sin cambiar puerta ni generación efectiva ni dejar intención activa. Con PostgreSQL real y dos conexiones de prueba, provocar un `40P01` controlado y comprobar rollback confirmado, reintento de la transacción completa y compromiso final. Ejecutar el cierre real y verificar rechazo de una compra nueva y conservación de compromisos.
- [x] 14.3 Probar ambos órdenes confirmación/expiración, espera hasta perder vigencia y reapertura con reservas anteriores y precio inalterado; registrar invariantes y estado final. Obtener un `40001` real con una transacción aislada de prueba configurada para provocar el conflicto y verificar su tratamiento conservando `READ COMMITTED` en los flujos del Core. Con Vitest determinista, comprobar hasta dos reintentos tras rollback confirmado, backoff con jitter según DT-I-003, presupuesto, agotamiento, timeout y ausencia de reintento ante rechazo de negocio.

## 15. Operaciones administrativas

**G15 · Bloque O.** Identity, Catalog, Ticketing y Gateway. Precedencia técnica y de contratos: G05, G06, G12, G13, G14. Decisiones DT-I-007, DT-I-009, DT-I-011. Referencias RF-026, RN-007, CA-RF-026-01, CA-RF-026-02. Cierre del grupo: evidencia de Supertest y estado protegido, resultados registrados y revisión humana para integrar.

- [x] 15.1 Exponer gestiones y consultas de usuarios, roles, eventos, ventas y diagnóstico bajo permisos existentes; verificar promoción, consultas operativas, retrasos, outbox y respuestas parciales seguras.
- [x] 15.2 Probar prohibiciones de edición directa de ventas o eliminación histórica y acceso Cliente/Event Owner a operaciones administrativas; publicar OpenAPI con permisos y errores. Usar usuarios, roles, eventos y ventas persistidos. Comparar roles, venta, inventario e historial tras los rechazos.

## 16. Consolidación de contratos

**G16 · Bloque P.** Gateway, servicios y contracts. Precedencia técnica y de contratos: G09, G12, G14, G15. Decisiones DT-I-009, DT-I-013. Referencias RNF-001, RNF-016, CA-RNF-016-01, EA-004. Cierre del grupo: evidencia de Swagger UI, OpenAPI y detección de deriva, resultados registrados y revisión humana para integrar.

- [x] 16.1 Consolidar OpenAPI incremental y Swagger UI, con autenticación, esquemas, errores y ejemplos; comprobar compatibilidad de contratos y que la API rechaza la desviación de control. Verificar compatibilidad del contrato entre la versión previa y la versión aditiva bajo despliegue solapado.

## 17. Mockups académicos

**G17 · Bloque Q.** Web y documentación. Precedencia técnica y de contratos: G01. Decisiones DT-I-012. Referencias RF-027, EA-003, CA-EA-003-01. Cierre del grupo: evidencia de Revisión visual de tres actores, resultados registrados y revisión humana para integrar.

- [x] 17.1 Crear mockups Vue para Cliente, Event Owner y Administrador según recorridos aprobados; revisar éxito, rechazo, error e indisponibilidad y guardar evidencia visual por actor.

## 18. Fundamentos Web

**G18 · Bloque R.** Web. Precedencia técnica y de contratos: G03, G04. Decisiones DT-I-009, DT-I-012. Referencias RF-027, RNF-023, ADR-012. Cierre del grupo: evidencia de Build, navegación y sesión, resultados registrados y revisión humana para integrar.

- [x] 18.1 Implementar Vue/Vite con History API, composables, cliente HTTP y componentes de estado; probar build, navegación, errores y JWT solo en memoria.
- [x] 18.2 Integrar sesión real y control visual de recorridos con respaldo backend; verificar sesión vencida, fallo de red y negación sin almacenar credenciales en el navegador.

## 19. Recorrido funcional del Cliente

**G19 · Bloque S.** Web y Gateway. Precedencia técnica y de contratos: G09, G10, G11, G12, G18. Decisiones DT-I-005, DT-I-006, DT-I-009, DT-I-012. Referencias RF-027, RNF-023, REV-015, REV-022, ADR-013. Cierre del grupo: evidencia de API real y recuperación tras recarga, resultados registrados y revisión humana para integrar.

- [x] 19.1 Integrar alta, sesión, catálogo y detalle, selección, cotización, reserva y vigencia; verificar compra solo elegible y estados de cupo, precio y vencimiento. Distinguir asiento ocupado de error de API y comprobar ausencia de confirmación.
- [x] 19.2 Integrar simulación, confirmación e historial con referencias no secretas en sessionStorage; probar recarga, otro usuario, ATTEMPT_NOT_FOUND, ausencia de almacenamiento, mismo intento e incertidumbre sin compra adicional. Distinguir reserva vencida de pago rechazado y comprobar que ambos recorridos carecen de tickets emitidos.

## 20. Recorrido funcional del Event Owner

**G20 · Bloque T.** Web, Catalog y Ticketing. Precedencia técnica y de contratos: G06, G07, G08, G14, G18. Decisiones DT-I-008, DT-I-009, DT-I-012. Referencias RF-027, RNF-023, REV-018, REV-023, REV-024. Cierre del grupo: evidencia de API real, operación estable y rechazo ajeno, resultados registrados y revisión humana para integrar.

- [x] 20.1 Conectar eventos propios, edición, zonas, asientos, precios y publicación; comprobar estado de inventario y denegación de recurso ajeno.
- [x] 20.2 Conectar seguimiento de intenciones, cierre, cambios críticos y reapertura con operationId estable; verificar respuesta perdida, estado pendiente, reintento y error API.

## 21. Recorrido funcional del Administrador

**G21 · Bloque U.** Web y Gateway. Precedencia técnica y de contratos: G15, G18. Decisiones DT-I-007, DT-I-009, DT-I-012. Referencias RF-026, RF-027, RNF-023. Cierre del grupo: evidencia de API real y permisos, resultados registrados y revisión humana para integrar.

- [x] 21.1 Conectar usuarios, promoción, eventos, ventas y diagnóstico; verificar permisos efectivos, respuesta parcial, integridad de historial y estados de carga/error.

## 22. CI y calidad integral

**G22 · Bloque V.** GitHub Actions y monorepo. Precedencia técnica y de contratos: G13, G14, G16, G17, G19, G20, G21. Decisiones DT-I-001, DT-I-009, DT-I-013. Referencias RNF-016, RNF-017, EA-001, EA-005, DEV-007. Cierre del grupo: evidencia de Evidencia CI reproducible, resultados registrados y revisión humana para integrar.

- [x] 22.1 Extender CI inicial a Supertest, Testcontainers, contratos, build Vue y reportes con Node fijado y npm ci; demostrar detección de fallos sin ocultar resultados.
- [x] 22.2 Comprobar entornos equivalentes, documentación de comandos y rutas de contribución con suites existentes por grupo; conservar reportes y diagnósticos. Conservar el procedimiento y el reporte de compatibilidad para repetir la actualización independiente.

## 23. Verificación integral del Core

**G23 · Bloque W.** Core completo. Precedencia técnica y de contratos: G13, G14, G16, G17, G19, G20, G21, G22. Decisiones DT-I-001, DT-I-003, DT-I-004, DT-I-005, DT-I-007, DT-I-008, DT-I-010, DT-I-011, DT-I-012, DT-I-013. Referencias RM-001 a RM-003, EA-001 a EA-006, OBS-001 a OBS-006. Cierre del grupo: evidencia de Acta, recorridos reales y resultados, resultados registrados y revisión humana para integrar.

- [x] 23.1 Verificar desde entorno limpio migraciones, seed, arranque, contratos y recorridos completos de los tres actores. Registrar evidencia de Vue contra APIs y mockups por separado. Con Catalog e Identity en ejecución, reconstruir y desplegar únicamente una versión compatible de Catalog mediante Compose. Registrar versiones y estado antes y después, verificar datos y contrato de Catalog y observar Identity disponible sin reconstrucción. Comprobar respuesta segura de una operación dependiente durante la indisponibilidad temporal y repetirla con éxito tras recuperar Catalog. Inspeccionar las escrituras reales de Identity, Catalog y Ticketing en sus bases propietarias.
- [x] 23.2 Ejecutar verificación transversal con PostgreSQL y JetStream reales, fallos, reinicio, concurrencia, permisos, privacidad y logs; contrastar resultados persistentes con controles OBS. Verificar pérdida de conexión alrededor del commit, resultado incierto y reconciliación mediante identidad estable, con inventario conservado y una sola compra.
- [x] 23.3 Cotejar trazabilidad, artefactos, resultados de suites y CI y documentación de uso; registrar hallazgos y revisión humana previa a cualquier solicitud de archivado.

## Dependencias y ejecución futura

Cada fila es una unidad sugerida de ejecución en I-006 y siguientes, después de la auditoría I-005 y de autorización específica. Las dependencias señaladas son técnicas, de contrato o de datos, y deben estar verificadas antes de usar sus resultados. Los grupos independientes pueden adelantarse tras sus precedentes. G17 puede progresar con recorridos ya aprobados y G18 depende de la sesión real. G14 verifica las carreras que requieren compra. G07, G09, G10 y G11 emplean datos controlados en las bases propietarias para los estados que todavía no pueden generar mediante la API. G12 y G14 verifican después los recorridos de compra y cierre con las operaciones disponibles.

| Grupo y tareas | Bloque y objetivo | Dependencias | Componente | Evidencia y condición de revisión | Rama futura orientativa |
| --- | --- | --- | --- | --- | --- |
| G01 · 1.1–1.3 | A · Fundaciones del monorepo | — | Workspaces y contratos | `npm ci`, configuración y CI inicial; PR y revisión humana | feature/core-g01 |
| G02 · 2.1–2.3 | B · Entorno propietario y arranque | G01 | Infra, PostgreSQL y JetStream | Docker operativo como condición de entrada. Compose inicial, persistencia y roles; PR y revisión humana | feature/core-g02 |
| G03 · 3.1–3.3 | C · Frontera HTTP, contratos y bitácora | G01 | Gateway y servicios | Supertest y reloj controlado; PR y revisión humana | feature/core-g03 |
| G04 · 4.1–4.3 | D · Identity y roles | G02, G03 | Identity | PostgreSQL y Supertest; PR y revisión humana | feature/core-g04 |
| G05 · 5.1–5.3 | E · Gateway y fronteras de confianza | G03, G04 | Gateway y servicios | Supertest e integración HTTP con recursos controlados; PR y revisión humana | feature/core-g05 |
| G06 · 6.1–6.3 | F · Modelo comercial y outbox de Catalog | G02, G05 | Catalog | Contrato `CatalogEventRevised v1` previo a persistir, API y transacciones reales; PR y revisión humana | feature/core-g06 |
| G07 · 7.1–7.3 | G · Persistencia de inventario y precio | G02, G05 | Ticketing | Migraciones y pruebas de restricciones; PR y revisión humana | feature/core-g07 |
| G08 · 8.1–8.3 | H · Preparación, publicación y apertura | G06, G07 | Catalog y Ticketing | Contrato de G06 reutilizado, comandos durables e integración; PR y revisión humana | feature/core-g08 |
| G09 · 9.1–9.2 | I · Catálogo público y lecturas privadas | G08 | Catalog, Gateway y Ticketing | API pública/privada y dependencias fallidas; PR y revisión humana | feature/core-g09 |
| G10 · 10.1–10.3 | J · Reserva y precio congelado | G07, G08, G09 | Ticketing | Concurrencia PostgreSQL y precio exacto; PR y revisión humana | feature/core-g10 |
| G11 · 11.1–11.2 | K · Expiración recuperable | G10 | Ticketing | PostgreSQL real, barreras y reloj; PR y revisión humana | feature/core-g11 |
| G12 · 12.1–12.4 | L · Confirmación, idempotencia y tickets | G10, G11 | Ticketing | Contrato `PurchaseConfirmed v1` previo a persistir, Supertest y PostgreSQL real; PR y revisión humana | feature/core-g12 |
| G13 · 13.1–13.2 | M · Publicadores recuperables y JetStream | G06, G08, G12 | Catalog, Ticketing y NATS | Contratos de G06 y G12, JetStream y PostgreSQL reales; PR y revisión humana | feature/core-g13 |
| G14 · 14.1–14.3 | N · Cierre y carreras transversales | G08, G10, G11, G12 | Catalog y Ticketing | Barreras y estado persistente; PR y revisión humana | feature/core-g14 |
| G15 · 15.1–15.2 | O · Operaciones administrativas | G05, G06, G12, G13, G14 | Identity, Catalog, Ticketing y Gateway | Supertest y estado protegido; PR y revisión humana | feature/core-g15 |
| G16 · 16.1–16.1 | P · Consolidación de contratos | G09, G12, G14, G15 | Gateway, servicios y contracts | Swagger UI, OpenAPI y detección de deriva; PR y revisión humana | feature/core-g16 |
| G17 · 17.1–17.1 | Q · Mockups académicos | G01 | Web y documentación | Revisión visual de tres actores; PR y revisión humana | feature/core-g17 |
| G18 · 18.1–18.2 | R · Fundamentos Web | G03, G04 | Web | Build, navegación y sesión; PR y revisión humana | feature/core-g18 |
| G19 · 19.1–19.2 | S · Recorrido funcional del Cliente | G09, G10, G11, G12, G18 | Web y Gateway | API real y recuperación tras recarga; PR y revisión humana | feature/core-g19 |
| G20 · 20.1–20.2 | T · Recorrido funcional del Event Owner | G06, G07, G08, G14, G18 | Web, Catalog y Ticketing | API real, operación estable y rechazo ajeno; PR y revisión humana | feature/core-g20 |
| G21 · 21.1–21.1 | U · Recorrido funcional del Administrador | G15, G18 | Web y Gateway | API real y permisos; PR y revisión humana | feature/core-g21 |
| G22 · 22.1–22.2 | V · CI y calidad integral | G13, G14, G16, G17, G19, G20, G21 | GitHub Actions y monorepo | Evidencia CI reproducible; PR y revisión humana | feature/core-g22 |
| G23 · 23.1–23.3 | W · Verificación integral del Core | G13, G14, G16, G17, G19, G20, G21, G22 | Core completo | Acta, recorridos reales y resultados; PR y revisión humana | feature/core-g23 |

## Trazabilidad por requisito y escenario

La fila agrupa escenarios del mismo requisito con sus tareas de implementación y comprobación. Los nombres de escenario identifican los textos aprobados en el delta indicado. Los **61 CA con escenario** aparecen en las filas siguientes. Los **nueve CA restantes** se conservan en su propia tabla. La [matriz maestra](../../../../docs/requirements.md) y el [inventario de I-002](../../../../docs/bitacora/I-002.md#matriz-de-criterios-maestros-aplicables-a-i) mantienen la correspondencia de los 19 RF, 15 RNF, ocho RN, tres RM y seis EA.

| Capacidad y requisito | Escenarios | Tareas y grupos | Componente | CA maestro | DT-I y ADR | Evidencia futura |
| --- | --- | --- | --- | --- | --- | --- |
| [administrative-operations](specs/administrative-operations/spec.md) · Gestión autorizada del Core | Gestión administrativa permitida; Cliente sin facultades administrativas; Event Owner sin facultades administrativas | 15.1, 15.2 · G15 | Identity, Catalog, Ticketing y Gateway | CA-RF-026-01, CA-RF-002-01 | DT-I-007, DT-I-009, DT-I-011 · ADR-003, ADR-005, ADR-006, ADR-010, ADR-013 | Supertest con usuarios, roles y recursos persistidos, con comparación posterior al rechazo |
| [administrative-operations](specs/administrative-operations/spec.md) · Consulta de actividad | Consulta de ventas; Consulta de información operativa | 15.1 · G15 | Identity, Catalog, Ticketing y Gateway | CA-RF-026-01 | DT-I-007, DT-I-009, DT-I-011 · ADR-003, ADR-005, ADR-006, ADR-010, ADR-013 | Supertest y estado protegido |
| [administrative-operations](specs/administrative-operations/spec.md) · Integridad de ventas e historial | Edición que rompe un compromiso; Eliminación indebida del historial | 15.2 · G15 | Identity, Catalog, Ticketing y Gateway | CA-RF-026-02 | DT-I-007, DT-I-009, DT-I-011 · ADR-003, ADR-005, ADR-006, ADR-010, ADR-013 | Supertest y estado protegido |
| [core-web-journeys](specs/core-web-journeys/spec.md) · Mockups académicos por actor | Revisión visual de los tres recorridos | 17.1 · G17 | Web y documentación | CA-EA-003-01 | DT-I-012 · ADR-012, ADR-013 | Revisión visual de tres actores |
| [core-web-journeys](specs/core-web-journeys/spec.md) · Vistas integradas con APIs reales | Integración y autoridad verificables | 18.1, 19.1, 20.1, 21.1 · G18, G19, G20, G21 | Web / Web y Gateway / Web, Catalog y Ticketing | CA-RNF-023-01 | DT-I-005, DT-I-006, DT-I-007, DT-I-008, DT-I-009, DT-I-012 · ADR-003, ADR-005, ADR-006, ADR-007, ADR-008, ADR-012, ADR-013 | Build, navegación y sesión; API real y recuperación tras recarga; API real, operación estable y rechazo ajeno; API real y permisos |
| [core-web-journeys](specs/core-web-journeys/spec.md) · Recorrido funcional del Cliente | Recorrido completo de compra | 19.1, 19.2 · G19 | Web y Gateway | CA-RF-027-01 | DT-I-005, DT-I-006, DT-I-009, DT-I-012 · ADR-003, ADR-005, ADR-007, ADR-008, ADR-012, ADR-013 | API real y recuperación tras recarga |
| [core-web-journeys](specs/core-web-journeys/spec.md) · Recorrido funcional del Event Owner | Gestión y publicación de evento propio | 20.1, 20.2 · G20 | Web, Catalog y Ticketing | CA-RF-027-02 | DT-I-008, DT-I-009, DT-I-012 · ADR-003, ADR-005, ADR-007, ADR-012, ADR-013 | API real, operación estable y rechazo ajeno |
| [core-web-journeys](specs/core-web-journeys/spec.md) · Recorrido funcional del Administrador | Gestiones y consultas administrativas | 21.1 · G21 | Web y Gateway | CA-RF-027-03 | DT-I-007, DT-I-009, DT-I-012 · ADR-003, ADR-005, ADR-006, ADR-012, ADR-013 | API real y permisos |
| [core-web-journeys](specs/core-web-journeys/spec.md) · Estados observables de la interfaz | Indisponibilidad y error de API; Fallo de red durante una operación; Acceso denegado; Reserva vencida o pago rechazado | 18.2, 19.1–19.2, 20.2, 21.1 · G18–G21 | Web / Web y Gateway / Web, Catalog y Ticketing | CA-RF-027-04 | DT-I-005, DT-I-006, DT-I-007, DT-I-008, DT-I-009, DT-I-012 · ADR-003, ADR-005, ADR-006, ADR-007, ADR-008, ADR-012, ADR-013 | API real, asiento ocupado, error de API, fallo de red, permiso denegado, reserva vencida y pago rechazado |
| [event-catalog](specs/event-catalog/spec.md) · Propiedad y gestión comercial del evento | Creación con datos mínimos y consulta posterior; Datos mínimos incompletos; Gestión por el propietario; Intento sobre evento ajeno | 6.1, 6.2 · G06 | Catalog | CA-RF-025-01, CA-RF-005-01, CA-RF-003-02 | DT-I-001, DT-I-002, DT-I-008, DT-I-009, DT-I-010 · ADR-001, ADR-002, ADR-003, ADR-004, ADR-005, ADR-007, ADR-009, ADR-013 | API y transacciones reales |
| [event-catalog](specs/event-catalog/spec.md) · Publicación y oferta efectiva | Publicación y habilitación válidas; Publicación sin inventario válido; Listado y detalle de eventos publicados; Compra en evento no elegible | 8.1, 9.1, 12.2, 14.2 · G08, G09, G12, G14 | Catalog, Gateway y Ticketing | CA-RF-005-01, CA-RF-005-02 | DT-I-001, DT-I-003, DT-I-007, DT-I-008, DT-I-009, DT-I-010 · ADR-001, ADR-002, ADR-003, ADR-005, ADR-006, ADR-007, ADR-009, ADR-013 | Preparación y publicación, visibilidad, rechazo de confirmación en estados no elegibles y compra posterior al cierre sin efectos |
| [event-catalog](specs/event-catalog/spec.md) · Cierre comercial sin pérdida de compromisos | Cancelación con ventas confirmadas; Cierre efectivo y compra posterior | 14.1, 14.2 · G14 | Catalog y Ticketing | CA-RF-005-02 | DT-I-003, DT-I-004, DT-I-005, DT-I-007, DT-I-008 · ADR-005, ADR-006, ADR-007, ADR-008, ADR-013 | Barreras y estado persistente |
| [http-request-logging](specs/http-request-logging/spec.md) · Registro previo al envío | Duración controlada y orden de registro; Fallo de autenticación; Denegación de autorización; Error de validación; Error de servidor | 3.2 · G03 | Gateway y servicios | CA-RNF-009-01 | DT-I-009, DT-I-011 · ADR-003, ADR-005, ADR-010, ADR-013 | Supertest y reloj controlado |
| [http-request-logging](specs/http-request-logging/spec.md) · Correlación de solicitudes | Propagación de identificadores | 3.2, 5.1 · G03, G05 | Gateway y servicios | Escenario derivado de decisión aprobada | DT-I-007, DT-I-009, DT-I-011 · ADR-003, ADR-005, ADR-006, ADR-010, ADR-013 | Supertest y reloj controlado; Supertest e integración HTTP |
| [http-request-logging](specs/http-request-logging/spec.md) · Redacción de información sensible | Credenciales en solicitudes exitosas y rechazadas; Error con datos sensibles | 3.2, 5.1 · G03, G05 | Gateway y servicios | CA-RNF-013-01 | DT-I-007, DT-I-009, DT-I-011 · ADR-003, ADR-005, ADR-006, ADR-010, ADR-013 | Supertest y reloj controlado; Supertest e integración HTTP |
| [identity-access](specs/identity-access/spec.md) · Alta pública y Administrador inicial | Registro de Cliente; Solicitud de alta con privilegios; Inicio de sesión del Administrador inicial | 4.1 · G04 | Identity | CA-RF-024-01, CA-RF-024-02 | DT-I-002, DT-I-007, DT-I-009 · ADR-003, ADR-004, ADR-005, ADR-006, ADR-013 | PostgreSQL y Supertest |
| [identity-access](specs/identity-access/spec.md) · Autenticación de solicitudes protegidas | Autenticación válida; Credenciales de inicio inválidas; Acceso sin autenticación; JWT inválido o manipulado; JWT vencido | 4.2 · G04 | Identity | CA-RF-001-01, CA-RF-023-01, CA-RF-001-02 | DT-I-002, DT-I-007, DT-I-009 · ADR-003, ADR-004, ADR-005, ADR-006, ADR-013 | PostgreSQL y Supertest |
| [identity-access](specs/identity-access/spec.md) · Autorización efectiva por rol y recurso | Operaciones autorizadas por rol; Publicación solicitada por Cliente; Gestión de un evento ajeno; Consulta de ticket ajeno | 4.2–4.3, 5.2, 6.2, 8.1–8.2, 10.2, 12.2/12.4, 15.1–15.2 · G04–G06, G08, G10, G12, G15 | Gateway, Identity, Catalog y Ticketing | CA-RF-002-01, CA-RF-003-01, CA-RF-003-02, CA-RF-003-03 | DT-I-002, DT-I-007, DT-I-009, DT-I-011 · ADR-003, ADR-004, ADR-005, ADR-006, ADR-010, ADR-013 | Supertest del mecanismo, publicación y propiedad del evento, titularidad de Ticketing y permisos administrativos con datos persistidos |
| [identity-access](specs/identity-access/spec.md) · Asignación del rol Event Owner | Promoción administrativa; Autopromoción denegada | 4.3 · G04 | Identity | CA-RF-004-01, CA-RF-004-02 | DT-I-002, DT-I-007, DT-I-009 · ADR-003, ADR-004, ADR-005, ADR-006, ADR-013 | PostgreSQL y Supertest |
| [identity-access](specs/identity-access/spec.md) · Protección de contraseñas | Persistencia de contraseña protegida | 4.1, 3.2 · G04, G03 | Identity / Gateway y servicios | CA-RNF-013-01 | DT-I-002, DT-I-007, DT-I-009, DT-I-011 · ADR-003, ADR-004, ADR-005, ADR-006, ADR-010, ADR-013 | PostgreSQL y Supertest; Supertest y reloj controlado |
| [service-integration](specs/service-integration/spec.md) · APIs funcionales del Core | Recorrido integral por API | 23.1 · G23 | Core completo | CA-RNF-001-01, CA-EA-004-01 | DT-I-001, DT-I-003, DT-I-004, DT-I-005, DT-I-007, DT-I-008, DT-I-010, DT-I-011, DT-I-012, DT-I-013 · ADR-001, ADR-002, ADR-005, ADR-006, ADR-007, ADR-008, ADR-009, ADR-010, ADR-011, ADR-012, ADR-013 | Acta, recorridos reales y resultados |
| [service-integration](specs/service-integration/spec.md) · Validación de entradas en límites del backend | Entrada conforme al contrato; Entrada incompatible; Solicitud directa que elude la interfaz | 3.1, 5.1 · G03, G05 | Gateway y servicios | Escenario derivado de decisión aprobada | DT-I-007, DT-I-009, DT-I-011 · ADR-003, ADR-005, ADR-006, ADR-010, ADR-013 | Supertest y reloj controlado; Supertest e integración HTTP |
| [service-integration](specs/service-integration/spec.md) · Propiedad y aislamiento de datos | Escrituras propietarias e inspección de aislamiento | 2.2, 6.1, 23.1–23.2 · G02, G06, G23 | PostgreSQL / Identity, Catalog y Ticketing | CA-RNF-014-01 | DT-I-001, DT-I-002, DT-I-008, DT-I-009, DT-I-010, DT-I-013 · ADR-001, ADR-002, ADR-003, ADR-004, ADR-005, ADR-007, ADR-009, ADR-011, ADR-013 | Permisos piloto y escrituras propietarias reales, con inspección de relaciones y aislamiento |
| [service-integration](specs/service-integration/spec.md) · Intercambios mediante contratos | Interacción HTTP conforme al contrato; Interacción asíncrona conforme al contrato | 6.1–6.3, 8.1, 12.1–12.2, 13.1–13.2 · G06, G08, G12, G13 | Catalog y Ticketing / Catalog, Ticketing y NATS | CA-RNF-005-01 | DT-I-003, DT-I-007, DT-I-008, DT-I-009, DT-I-010, DT-I-011, DT-I-013 · ADR-003, ADR-005, ADR-006, ADR-007, ADR-009, ADR-010, ADR-011, ADR-013 | Coordinación HTTP, contratos de productores antes de persistir, compatibilidad y recepción en JetStream |
| [service-integration](specs/service-integration/spec.md) · Atomicidad de confirmación y outbox | Fallo previo al commit; Confirmación exitosa con intermediario caído | 12.1, 12.2 · G12 | Ticketing | CA-RNF-022-01, CA-RNF-006-02 | DT-I-002, DT-I-003, DT-I-004, DT-I-005, DT-I-006, DT-I-009, DT-I-010 · ADR-003, ADR-004, ADR-005, ADR-007, ADR-008, ADR-009, ADR-013 | PostgreSQL real, rollback antes del commit y compra, inventario, tickets, resultado y outbox atómicos con NATS caído |
| [service-integration](specs/service-integration/spec.md) · Recuperación sin efectos duplicados | Recuperación de una publicación pendiente; Pérdida de respuesta tras confirmar | 12.3, 13.2 · G12, G13 | Ticketing / Catalog, Ticketing y NATS | CA-RNF-006-03, CA-RNF-006-01 | DT-I-002, DT-I-003, DT-I-004, DT-I-005, DT-I-006, DT-I-009, DT-I-010, DT-I-011, DT-I-013 · ADR-003, ADR-004, ADR-005, ADR-007, ADR-008, ADR-009, ADR-010, ADR-011, ADR-013 | Supertest y PostgreSQL real; JetStream y PostgreSQL reales |
| [service-integration](specs/service-integration/spec.md) · Atomicidad y recuperación de publicaciones de Catalog | Mutación y outbox atómicos; Rollback de Catalog; Mutación con NATS indisponible; Recuperación de una publicación de Catalog | 6.1–6.3, 8.1, 13.1–13.2 · G06, G08, G13 | Catalog / Catalog, Ticketing y NATS | Escenario derivado de decisión aprobada | DT-I-001, DT-I-002, DT-I-008, DT-I-009, DT-I-010, DT-I-011, DT-I-013 · ADR-001, ADR-002, ADR-003, ADR-004, ADR-005, ADR-007, ADR-009, ADR-010, ADR-011, ADR-013 | Contrato de Catalog previo a persistir, commit y rollback con PostgreSQL, pendiente con NATS caído y ACK con el mismo Event ID |
| [service-integration](specs/service-integration/spec.md) · Integridad transaccional concurrente del Core | Operaciones concurrentes en PostgreSQL | 7.3, 10.2, 11.2, 12.2, 14.2–14.3, 23.2 · G07, G10–G12, G14, G23 | Ticketing / Catalog y Ticketing | CA-RNF-002-01 | DT-I-002, DT-I-003, DT-I-004, DT-I-005, DT-I-006, DT-I-007, DT-I-008, DT-I-009, DT-I-011 · ADR-003, ADR-004, ADR-005, ADR-006, ADR-007, ADR-008, ADR-010, ADR-013 | Barreras y estado persistente en PostgreSQL real, abortos, rollback, límites, presupuesto y reconciliación |
| [service-integration](specs/service-integration/spec.md) · Despliegue independiente compatible | Actualización compatible de un servicio | 16.1, 22.2, 23.1 · G16, G22, G23 | Catalog / Identity / Gateway | CA-RNF-008-01 | DT-I-001, DT-I-002, DT-I-003, DT-I-004, DT-I-005, DT-I-007, DT-I-008, DT-I-010, DT-I-011, DT-I-012, DT-I-013 · ADR-001, ADR-002, ADR-004, ADR-005, ADR-006, ADR-007, ADR-008, ADR-009, ADR-010, ADR-011, ADR-012, ADR-013 | Compatibilidad aditiva y actualización de Catalog en Compose con Identity disponible, datos conservados y recuperación de llamadas dependientes |
| [service-integration](specs/service-integration/spec.md) · Entorno local reproducible | Inicio desde entorno limpio | 2.1, 2.3, 23.1 · G02, G23 | Infraestructura / Core completo | CA-RNF-015-01 | DT-I-001, DT-I-002, DT-I-013 · ADR-001, ADR-002, ADR-004, ADR-011 | Compose inicial con datos piloto y arranque posterior del Core completo desde entorno limpio |
| [service-integration](specs/service-integration/spec.md) · Contratos publicados y mantenibilidad | Contratos y controles verificables | 3.3, 16.1 · G03, G16 | Gateway y servicios / Gateway, servicios y contracts | CA-RNF-016-01 | DT-I-009, DT-I-011, DT-I-013 · ADR-003, ADR-005, ADR-010, ADR-011, ADR-013 | Supertest y reloj controlado; Swagger UI, OpenAPI y detección de deriva |
| [service-integration](specs/service-integration/spec.md) · Pruebas repetibles del Core | Repetición de pruebas en entornos equivalentes | 22.2, 23.3 · G22, G23 | GitHub Actions y monorepo / Core completo | CA-RNF-017-01, CA-EA-005-01 | DT-I-001, DT-I-003, DT-I-004, DT-I-005, DT-I-007, DT-I-008, DT-I-009, DT-I-010, DT-I-011, DT-I-012, DT-I-013 · ADR-001, ADR-002, ADR-003, ADR-005, ADR-006, ADR-007, ADR-008, ADR-009, ADR-010, ADR-011, ADR-012, ADR-013 | Evidencia CI reproducible; Acta, recorridos reales y resultados |
| [service-integration](specs/service-integration/spec.md) · Comprobaciones de integración continua | Resultados verificables de CI | 1.3, 22.1 · G01, G22 | Workspaces y contratos / GitHub Actions y monorepo | Escenario derivado de decisión aprobada | DT-I-001, DT-I-009, DT-I-013 · ADR-001, ADR-002, ADR-003, ADR-005, ADR-011, ADR-013 | npm ci y comandos reproducibles; Evidencia CI reproducible |
| [ticket-inventory](specs/ticket-inventory/spec.md) · Configuración autorizada de zonas y precios | Configuración de zona numerada; Identificador repetido; Configuración de zona por cupo; Emisión por modalidad | 7.1, 7.2, 12.2 · G07, G12 | Ticketing | CA-RF-006-01, CA-RF-006-02, CA-RF-007-01 | DT-I-002, DT-I-003, DT-I-004, DT-I-005, DT-I-006, DT-I-009, DT-I-010 · ADR-003, ADR-004, ADR-005, ADR-007, ADR-008, ADR-009, ADR-013 | Migraciones y pruebas de restricciones; Supertest y PostgreSQL real |
| [ticket-inventory](specs/ticket-inventory/spec.md) · Exclusividad y capacidad comprometida | Último asiento bajo demanda concurrente; Demandas simultáneas por cupo; Asiento previamente vendido | 7.1, 10.2, 14.2 · G07, G10, G14 | Ticketing / Catalog y Ticketing | CA-RF-012-01, CA-RF-013-01, CA-RNF-002-01 | DT-I-002, DT-I-003, DT-I-004, DT-I-005, DT-I-006, DT-I-007, DT-I-008, DT-I-009 · ADR-003, ADR-004, ADR-005, ADR-006, ADR-007, ADR-008, ADR-013 | Migraciones y pruebas de restricciones; Concurrencia PostgreSQL y precio exacto; Barreras y estado persistente |
| [ticket-inventory](specs/ticket-inventory/spec.md) · Protección de la configuración comprometida | Reducción de capacidad incompatible; Cambio de asiento incompatible | 7.3, 14.1 · G07, G14 | Ticketing / Catalog y Ticketing | CA-RF-006-03 | DT-I-002, DT-I-003, DT-I-004, DT-I-005, DT-I-006, DT-I-007, DT-I-008, DT-I-009 · ADR-003, ADR-004, ADR-005, ADR-006, ADR-007, ADR-008, ADR-013 | Migraciones y pruebas de restricciones; Barreras y estado persistente |
| [ticket-purchases](specs/ticket-purchases/spec.md) · Confirmación y emisión autorizadas | Compra válida con unidades reservadas; Reserva ajena; Reserva vencida; Evento no habilitado; Precio reservado e historial | 12.2, 14.3 · G12, G14 | Ticketing / Catalog y Ticketing | CA-RF-010-01, CA-RF-009-02, CA-RF-005-02 | DT-I-002, DT-I-003, DT-I-004, DT-I-005, DT-I-006, DT-I-007, DT-I-008, DT-I-009, DT-I-010 · ADR-003, ADR-004, ADR-005, ADR-006, ADR-007, ADR-008, ADR-009, ADR-013 | Supertest y PostgreSQL real; Barreras y estado persistente |
| [ticket-purchases](specs/ticket-purchases/spec.md) · Simulación de rechazo y nuevo intento | Pago rechazado; Nuevo intento dentro de la vigencia | 12.2 · G12 | Ticketing | CA-RF-011-01, CA-RF-011-02 | DT-I-002, DT-I-003, DT-I-004, DT-I-005, DT-I-006, DT-I-009, DT-I-010 · ADR-003, ADR-004, ADR-005, ADR-007, ADR-008, ADR-009, ADR-013 | Supertest y PostgreSQL real |
| [ticket-purchases](specs/ticket-purchases/spec.md) · Alcance y compatibilidad de la clave | Repetición después de perder la respuesta; Repetición después de recibir la respuesta; Solicitudes idénticas concurrentes; Contenido incompatible durante las 24 horas; Claves iguales de usuarios distintos; Separación entre operaciones | 12.3 · G12 | Ticketing | CA-RF-014-01, CA-RNF-006-01, CA-RF-014-03, CA-RF-014-02, CA-RNF-003-01, CA-RF-014-04, CA-RNF-003-02, CA-RF-014-05 | DT-I-002, DT-I-003, DT-I-004, DT-I-005, DT-I-006, DT-I-009, DT-I-010 · ADR-003, ADR-004, ADR-005, ADR-007, ADR-008, ADR-009, ADR-013 | Supertest y PostgreSQL real. Reenvío, conflicto, concurrencia y aislamiento entre usuarios y operaciones de prueba |
| [ticket-purchases](specs/ticket-purchases/spec.md) · Unicidad persistente de compra | Confirmaciones concurrentes con claves distintas; Reintento después de la retención | 12.1, 12.2, 12.3 · G12 | Ticketing | CA-RF-012-02, CA-RF-014-06 | DT-I-002, DT-I-003, DT-I-004, DT-I-005, DT-I-006, DT-I-009, DT-I-010 · ADR-003, ADR-004, ADR-005, ADR-007, ADR-008, ADR-009, ADR-013 | Supertest y PostgreSQL real |
| [ticket-purchases](specs/ticket-purchases/spec.md) · Consulta de tickets propios | Consulta propia; Consulta ajena denegada | 12.4 · G12 | Ticketing | CA-RF-003-03 | DT-I-002, DT-I-003, DT-I-004, DT-I-005, DT-I-006, DT-I-009, DT-I-010 · ADR-003, ADR-004, ADR-005, ADR-007, ADR-008, ADR-009, ADR-013 | Supertest y PostgreSQL real |
| [ticket-reservations](specs/ticket-reservations/spec.md) · Reserva temporal autorizada | Reserva válida de asiento; Reserva válida por cupo; Inventario indisponible; Duración inicial de diez minutos; Duración alternativa; Reservas incompatibles simultáneas; Evento en borrador; Evento publicado sin habilitación; Venta cerrada; Evento cancelado o finalizado | 10.1, 10.2, 10.3 · G10 | Ticketing | CA-RF-008-01, CA-RF-009-03, CA-RF-012-01 | DT-I-002, DT-I-003, DT-I-004, DT-I-006, DT-I-009 · ADR-003, ADR-004, ADR-005, ADR-007, ADR-013 | Concurrencia PostgreSQL y precio exacto |
| [ticket-reservations](specs/ticket-reservations/spec.md) · Expiración con liberación única | Expiración normal; Expiración repetida y concurrente | 11.1, 11.2 · G11 | Ticketing | CA-RF-009-01 | DT-I-003, DT-I-004, DT-I-011 · ADR-007, ADR-010 | PostgreSQL real, barreras y reloj |
| [ticket-reservations](specs/ticket-reservations/spec.md) · Exclusión entre confirmación y vencimiento | Confirmación válida gana la carrera; Vencimiento gana la carrera; Confirmación efectiva tardía | 14.3 · G14 | Catalog y Ticketing | CA-RF-009-04, CA-RF-010-01, CA-RF-009-02 | DT-I-003, DT-I-004, DT-I-005, DT-I-007, DT-I-008 · ADR-005, ADR-006, ADR-007, ADR-008, ADR-013 | Barreras y estado persistente |
### Criterios documentales, de diseño y cierre

| CA | Evidencia y tratamiento | Grupo o tarea de referencia |
| --- | --- | --- |
| CA-RNF-002-02 | Matriz transaccional y evaluación de mecanismos del diseño. Confrontar la ejecución con ella. | G10, G14, 23.2 |
| CA-RNF-004-01 | Límites y dueños definidos. Verificar correspondencia con configuración y contratos. | 2.2, 6.1, 16.1 |
| CA-EA-001-01 | Guía de contribución y constatación en el flujo que se autorice. | 22.2, 23.3 |
| CA-EA-002-01 | Verificación del archivo después de autorización expresa. | 23.3 y seguimiento sin checkbox |
| CA-EA-006-01 | Evidencia en cada grupo y cotejo final. Preservar limitaciones históricas. | Todos, 23.3 |
| CA-RM-001-01 | Evidencia de conformidad specs–diseño–implementación. | 23.1–23.3 |
| CA-RM-002-01 | Revisar secuencia I a III en hitos posteriores. | G23 contextual |
| CA-RM-003-01 | Único change, estado y recorrido de artefactos. | 23.3 y seguimiento |
| CA-RM-003-02 | Verificación del incremento antes del archivado autorizado. | G23 y revisión humana |

## Controles OBS y evidencias previstas

| OBS | Implementación | Verificación futura | Evidencia exigible |
| --- | --- | --- | --- |
| OBS-001 | 7.1, 7.3, 10.2, 11.2, 12.2, 14.1 | 7.1, 7.3, 10.2, 11.2, 12.2, 14.2–14.3, 23.2 | PostgreSQL real, guardas, exclusividad, cupo, rollback, `40P01`, `40001`, presupuesto de reintentos y reconciliación (REV-030). |
| OBS-002 | 10.1, 11.1, 12.2 | 11.2, 14.3 | Reloj efectivo, igualdad, esperas, carreras y reposición única observada. |
| OBS-003 | 12.1–12.4, 19.2 | 12.3–12.4, 19.2, 23.2 | Compra única, digest, 409, recuperación y repetición con historia persistida. |
| OBS-004 | 7.2, 10.1, 12.2 | 7.2, 14.3, 19.1 | ARS exacto, mínimo, máximos, revisión, instantánea e historial. |
| OBS-005 | 4.2–4.3, 5.1–5.3, 6.2, 8.1–8.2, 10.2, 12.2/12.4, 15.1–15.2 | 4.2–4.3, 5.2, 6.2, 8.1–8.2, 10.2, 12.2/12.4, 15.2, 23.2 | Credenciales y privilegios vigentes, fallo seguro, autorización por recurso persistido e intención durable válida (REV-028). |
| OBS-006 | 8.1–8.3, 14.1 | 8.1, 12.2, 14.2–14.3, 20.2 | Cierre y reapertura, comando atrasado, cancelación rechazada sin efecto y continuidad de compromisos. |

OBS-007 y OBS-008 pertenecen a II; OBS-009 a OBS-012 a III. Los publicadores se verifican con JetStream real en G13 y G23, incluida recuperación después de pérdida de ACK. El resultado de un grupo solo acredita la evidencia realmente ejecutada.

## Entregables académicos y finalización

| Entregable | Evidencia prevista |
| --- | --- |
| EA-001 | CONTRIBUTE.md y flujo corroborado en G22/G23. |
| EA-002 | Propuesta, deltas, diseño y tareas preservados; archivado después de revisión y autorización independientes. |
| EA-003 | Mockups académicos Vue por rol en G17, separados de verificación funcional G19–G21. |
| EA-004 | APIs documentadas y ejercidas en grupos propietarios, G16 y G23. |
| EA-005 | Vitest en reglas y transformaciones de cada grupo aplicable; G22 y G23 conservan evidencia ejecutada. |
| EA-006 | Bitácora por interacción con prompts, respuestas, cambios, comandos, resultados, limitaciones, revisiones y commit si existe. Se preserva la acreditación histórica parcial. |

Una tarea futura se marca completada únicamente cuando la implementación dentro del alcance respeta especificaciones y diseño, conserva invariantes, supera las comprobaciones aplicables con resultados reales, mantiene trazabilidad y registra limitaciones y evidencia en bitácora. Implementación parcial, prueba pendiente o fallida, verificación superada, revisión humana e integración Git son estados diferenciados. La mera existencia de un artefacto no acredita prueba ni aprobación. Se planifican Vitest, Supertest y Testcontainers por grupo; los resultados integrales complementan y no sustituyen los de cada grupo. Las interacciones futuras registran aprobación y PR de integración según CONTRIBUTE.md.

## Workflow follow-up

- I-005 queda para auditar la planificación tras indicación expresa; I-006 y siguientes podrán implementar grupos aprobados de forma acotada.
- Integración futura en stage/core-ticketing por PR con revisión humana. Usar feature/*, fix/* o docs/* según alcance, Conventional Commits y prompt, change y requisitos en el cuerpo. Mantener main estable. Ninguna rama o ejecución queda autorizada por el checklist.
- Fuera de I quedan recomendaciones, caché y Redis, proyecciones de producto, Waiting Room, colas masivas, turnos, SSE, devoluciones, reintegros, búsqueda avanzada, estrés de III y pagos reales. Se conserva el stack aprobado, sin nuevas dependencias.
- La verificación previa al cierre es parte de la planificación; archivar o sincronizar especificaciones requiere autorización posterior expresa.
