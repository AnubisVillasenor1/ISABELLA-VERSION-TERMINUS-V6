# Auditoría de producción y despliegue — Isabella Terminus V6

**Fecha de corte:** 2026-12-10  
**Rama de auditoría:** `audit/production-readiness-2026-12-10`  
**Base revisada:** `b2111ab4254db26d65bce10f2473b23e90c6c9fa`  
**Estado:** revisión documental basada en repositorio y evidencias de CI; no equivale a una prueba local o de producción.

## Dictamen ejecutivo

**NO-GO para liberación a producción en el estado observado.** No se debe promover un despliegue productivo mientras la CI del SHA actual siga fallando y no exista evidencia reciente de readiness, persistencia durable, smoke test real, rollback y canary.

La estimación de avance hacia producción es **38 % (rango razonable 35–40 %)**. Es una estimación de auditoría ponderada, no una métrica generada automáticamente por el repositorio ni una certificación. La amplitud del rango refleja que el conector permite leer código y metadatos de CI, pero no permitió ejecutar el proyecto localmente ni validar los servicios externos.

## Evidencia observada

### Repositorio OsoPanda1

- HEAD consultado: `b2111ab4254db26d65bce10f2473b23e90c6c9fa` (merge de actualización `ws` a `8.23.0`).
- GitHub Actions run `48608899044`: fallaron `Test Suite`, `IGE-Ω Rust Workspace CI`, `SBOM SPDX 2.3`, `Security Scan` y `Lint & TypeCheck`.
- `Repository Assurance`, run `48608899529`, falló.
- `Security Release`, `Production Evidence and SBOM`, `Build Docker Image`, `Manual Production Deploy`, `Create Release` y `Deploy to Staging` quedaron omitidos al fallar controles previos.
- Los checks de commit muestran un estado de despliegues de Vercel exitoso y otro check Vercel fallido. No se interpreta el estado parcial como despliegue sano.
- La evidencia versionada `docs/status/production-progress-evidence.json` tiene fecha `2026-11-04`; no es evidencia fresca para el árbol de diciembre. Registra `health_readiness=failed` y gates de seguridad de despliegue como `not_observed`.
- `src/governance/deployment-gates.ts` aplica fail-closed: todo gate ausente, fallido o omitido bloquea el despliegue. Esa política es adecuada; falta demostrar todos los gates en el SHA actual.

### Repositorio AnubisVillasenor1

- HEAD consultado: `96ce0f0df45b59032526277731178af54a086757`.
- GitHub Actions run `45657454294`: `Test Suite` y `Lint & TypeCheck` fallaron. El `Security Scan` terminó correctamente.
- La suite reportó 3 fallos y 2.931 pruebas exitosas, en 409 archivos de prueba.
- En `test/routes/infinity.test.ts`: `listLatamvPacks is not a function` y dos fallos `Right-hand side of 'instanceof' is not an object` relacionados con `LatamvInputError`.
- Prettier falló al detectar 12 archivos fuera de formato. El typecheck y las siguientes validaciones del job quedaron omitidos por la interrupción temprana.
- Repository Assurance terminó correctamente, pero eso no anula los fallos de tests y formato ni prueba la disponibilidad de servicios externos.

## Hallazgos prioritarios

### P0 — Bloqueadores de liberación

1. **CI no verde en los SHA revisados.** No publicar hasta que pruebas, typecheck, lint, assurance, escaneo de dependencias y build pasen en el mismo SHA que se pretende liberar.
2. **Readiness de producción no demostrada.** La evidencia versionada más reciente recuperada para el repositorio Oso es antigua y marca `health_readiness=failed`; regenerar la evidencia tras ejecutar los controles actuales.
3. **Despliegue Vercel inconsistente.** Resolver el check fallido y verificar URL, build, runtime, logs, variables, salud y rutas críticas del deployment concreto; un estado de deployment no sustituye una prueba HTTP.
4. **Persistencia y recuperación no certificadas.** Probar PostgreSQL/Supabase con credenciales reales del entorno, migraciones aplicadas, RLS/permisos, concurrencia, reinicio de proceso, reconexión y recuperación de datos.
5. **Ruta LATAMV inconsistente en Anubis.** Alinear exports/imports y el contrato de errores; conservar los tests y corregir el código de producción, no silenciar las aserciones.
6. **Build, artefactos y SBOM bloqueados en Oso.** Los jobs posteriores fueron omitidos por fallos previos. Repetir y archivar evidencia vinculada al SHA.

### P1 — Riesgo alto antes de abrir tráfico

- Corregir el formato de los 12 archivos señalados por Prettier en Anubis, después revisar el diff y ejecutar nuevamente lint/typecheck/tests completos.
- Revisar coherencia entre `package.json`, `pnpm-lock.yaml`, Node 24 y pnpm 10.28; no actualizar dependencias de forma masiva sin CI.
- Validar que las variables de entorno de producción no sean plantillas y que todos los secretos sean únicos, fuertes y exclusivos del servidor.
- Verificar Stripe y webhooks en modo de prueba, idempotencia, firmas y manejo de reintentos antes de activar pagos reales.
- Probar observabilidad, alertas, límites de tasa, CORS, autorización de rutas internas, restauración de backups y rollback.
- Evitar que indicadores de estado, recuentos de rutas o conteos de pruebas del README se interpreten como evidencia de runtime si no corresponden al SHA evaluado.

### P2 — Deuda técnica y mantenibilidad

- Mantener un repositorio canónico y tratar el otro como rama de evolución/fork hasta realizar una comparación de árbol y contratos. No fusionar ambos árboles indiscriminadamente.
- Generar un único informe de readiness que una estado de CI, pruebas, seguridad, build, migraciones, smoke y deployment por SHA.
- Separar en documentación capacidades `implemented`, `tested`, `wired` y `production-verified`.
- Actualizar el estado documental solo después de observar una ejecución real; los conteos históricos no deben reutilizarse como resultados actuales.
- Asegurar que cada integración externa tenga timeout, manejo de fallos, retry acotado, idempotencia, telemetría y un modo degradado seguro.

## Correcciones realizadas en esta rama

- Se creó esta auditoría versionada para registrar evidencia, bloqueadores, orden de remediación y el criterio de avance sin modificar la rama principal.
- **No se modificó código de runtime ni se declararon pruebas como corregidas.** Los logs de Oso para los jobs fallidos no estaban disponibles a través del conector; modificar módulos a ciegas o relajar las compuertas sería inseguro. Los tres fallos concretos de Anubis están registrados para corregirlos con el código fuente y pruebas del mismo SHA.

## Estimación de avance hacia producción

Estimación orientativa ponderada, explícitamente separada de la aptitud para liberar:

| Eje | Peso | Evaluación | Contribución |
|---|---:|---:|---:|
| Código y arquitectura del producto | 25 % | 65/100 | 16,25 |
| Validación automatizada del SHA actual | 25 % | 20/100 | 5,00 |
| Integraciones y persistencia operativas | 20 % | 35/100 | 7,00 |
| Seguridad y controles de liberación | 15 % | 55/100 | 8,25 |
| Operación productiva (readiness, canary, rollback) | 15 % | 10/100 | 1,50 |
| **Total estimado** | **100 %** |  | **38,00 %** |

El puntaje de seguridad reconoce que existen controles y que el Security Scan de Anubis pasó; no significa que la seguridad global esté certificada. Los pesos y calificaciones son juicio técnico de auditoría, no salidas de CI.

## Criterios objetivos para elevar la calificación

1. CI completa verde en un único SHA.
2. Tests LATAMV corregidos y regresiones cubiertas.
3. Prettier, lint, typecheck, build, SBOM y análisis de dependencias exitosos.
4. Migraciones verificadas y tests de integración contra base de datos real de staging.
5. Smoke HTTP de endpoints críticos y health/readiness sin degradaciones.
6. Prueba de persistencia tras reinicio y recuperación tras fallo.
7. Stripe/webhooks en modo de prueba y evidencia de idempotencia.
8. Canary, monitoreo y rollback probados y documentados.
9. Deployment Vercel identificado por SHA y validado con peticiones reales.
10. Evidencia actualizada, reproducible y ligada al mismo SHA; revisión humana antes de promover.

**Conclusión:** el repositorio contiene una base de ingeniería significativa, pero la evidencia actual no respalda un lanzamiento productivo. El próximo paso correcto es corregir los fallos de CI, ejecutar las pruebas de extremo a extremo y promover únicamente el SHA que haya superado todas las compuertas.
