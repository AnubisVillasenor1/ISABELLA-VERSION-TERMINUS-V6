# Isabella Villaseñor AI — Terminus V6 · TAMV Online Network

Runtime de aplicación en **TypeScript/Node.js 24** con superficie HTTP Express, gobernanza determinista, memoria jerárquica, recuperación durable, integración con proveedores de inferencia/embeddings, evidencias criptográficas y capacidades nativas de análisis. Es una **plataforma de orquestación y evaluación gobernada**, no un modelo fundacional entrenado por TAMV ni un sistema certificado para producción.

> **Estado real (corte 2026-12-23):** repositorio en hardening, con typecheck, lint, formato, build, suite de pruebas y controles de seguridad ejecutados localmente en verde. **No certificado para producción.** La validación local no sustituye CI, despliegue, configuración externa ni observación en producción.
>
> Propiedad: **Edwin Oswaldo Castillo Trejo (Anubis Villaseñor)** / TAMV Online Network. Licencia propietaria; ver [`LICENSE`](LICENSE) y [`NOTICE.md`](NOTICE.md).

## Contrato de evidencia

```text
SPECIFIED ≠ IMPLEMENTED ≠ TESTED ≠ PRODUCTION
CAPABILITY ≠ AUTHORITY ≠ EXECUTION ≠ EVIDENCE ≠ LEARNING ≠ PRODUCTION
```

Ningún documento, prueba o endpoint eleva una categoría a otra. Los módulos declaran `production: false` / `executionPerformed: false` cuando solo calculan, planean, evalúan o simulan. Los archivos generados por máquina se mantienen como `state: draft | auto_generated` hasta revisión humana.

## Avance medido

El instrumento único es `scripts/production-progress.mjs`. Calcula el avance con **cuatro ejes con peso declarado** (superficie 0.20, pruebas 0.20, capacidades 0.15, despliegue 0.45) usando artefactos del árbol y evidencia sellada en `docs/status/production-progress-evidence.json`:

```text
AVANCE_REAL_GLOBAL_PRODUCCION_DESPLIEGUE=20.6%
  superficie   48.6%  (193/397 rutas con contrato verificado)
  pruebas      0.0%  (sin evidencia sellada; evidencia versionada desactualizada)
  capacidades  72.2%  (13/18 en implemented|verified|wired)
  despliegue   0.0%  (0/10 puertas en passed)
```

Es un **avance ponderado, no aptitud**: la evidencia versionada data del 2026-11-04, contiene `health_readiness=failed` y no corresponde al árbol actual. Debe regenerarse y validarse con `node scripts/production-progress.mjs --check` sobre una corrida completa. La cifra no demuestra readiness ni despliegue.

## Gates pendientes para liberar

Según `scripts/production-progress.mjs` y `src/governance/deployment-gates.ts`, las diez puertas canónicas están pendientes o sin evidencia vigente:

| Gate | Estado observado |
| --- | --- |
| `build` | `passed` solo en evidencia histórica desactualizada |
| `tests` | `passed` solo en evidencia histórica desactualizada |
| `secret_scan` | `passed` solo en evidencia histórica desactualizada |
| `dependency_scan` | `not_observed` |
| `security_scan` | `passed` solo en evidencia histórica desactualizada |
| `auth_rls` | `not_observed` |
| `smoke` | `passed` solo en evidencia histórica desactualizada |
| `health_readiness` | `failed` en la evidencia histórica |
| `canary` | `not_observed` |
| `rollback_plan` | `not_observed` |

Además, siguen abiertos bloqueadores externos que no se resuelven con código:

- Vercel: el token disponible fue rechazado por SAML (HTTP 403, scope `tamvonlinenetwork`) y el proyecto `isabella-terminus-v6` está vinculado a `OsoPanda1`, no a `AnubisVillasenor1`. Requiere acción en el dashboard.
- Stripe: `STRIPE_WEBHOOK_SECRET` y clave de producción pendientes (`PF-STRIPE-WEBHOOK-MISSING`, `PF-STRIPE-TEST-KEY`).
- Base de datos: migraciones SQL de Supabase/Neon no aplicadas en el entorno objetivo (incluido el ajuste `grant ... to service_role`).
- Observabilidad: `OTEL_EXPORTER_OTLP_ENDPOINT` ausente; exportación distribuida no verificada.
- Dominio: `isabella-ai.visitarealdelmonte.online` no resuelve.
- BookPI legacy: ledger `VOLATILE_IN_MEMORY`; `GET /api/v1/readyz` responde 503 hasta completar el refactor asíncrono aprobado.
- El ciclo real fallo→recuperación de los almacenes durables no se observó en una instancia de producción.
- Alerta de dependencias en GitHub: `pnpm audit` local reporta 0 vulnerabilidades conocidas tras los overrides, pero el estado de Dependabot en GitHub no se verificó en esta sesión.

No se declara producción, autoridad, certificación de seguridad ni un multiplicador de rendimiento no medido.

## Verificación ejecutada (2026-12-23, estación local)

| Control | Comando | Resultado observado |
| --- | --- | --- |
| Typecheck | `pnpm typecheck` | 0 errores |
| Typecheck capas | `pnpm typecheck:layers` | 0 errores |
| Typecheck skills | `pnpm typecheck:skills` | 0 errores (`src/lib`, excluyendo la copia legacy `src/lib/lib`) |
| Lint | `pnpm lint` | 0 warnings (`--max-warnings=0`) |
| Formato | `pnpm format:check` | limpio |
| Pruebas | `pnpm test` | 441 archivos / 3170 pruebas aprobadas |
| Build distribución | `pnpm build:dist` | `dist/server.js` 2.8 MB y `node --check` OK |
| Seguridad | `node scripts/security-suite.mjs` | 14/14 controles aprobados |
| Repository assurance | `node scripts/repository-assurance.mjs` | 44/44 compuertas PASS |
| Auditoría de dependencias | `pnpm audit` | 0 vulnerabilidades conocidas |
| Instalación congelada | `pnpm install --frozen-lockfile` | OK |

Estos resultados son evidencia local reproducible; no equivalen a CI verde sobre un SHA publicado, ni a despliegue o readiness de producción.

## Capacidades y límites por módulo

| Módulo | Estado | Límite explícito |
| --- | --- | --- |
| Runtime HTTP (`src/server.ts`, `src/routes/`) | Implementado y probado localmente | 397 rutas en el inventario canónico; 193 con contrato verificado y 239 marcadas sensibles. La existencia de la ruta no demuestra operación en producción. |
| TAMV Music Genesis (`src/music/`, `src/routes/music.ts`) | Composición y análisis musical determinista con proveedores externos opcionales | `production: false`; sin claves de proveedor solo produce planes/estructuras locales, no audio comercial ni ejecución de pagos. |
| IDR (`src/domain-runtime/`) | Router semántico con ranking léxico y embeddings opcionales (`none`, `ollama`, `tei`, `huggingface`) | Produce un plan de capacidades; no monta dominios, no ejecuta capacidades, no mueve fondos ni acredita producción. `none` es el modo predeterminado. |
| Agent Mesh CERO (`src/agents/`) | Evaluación `ALLOW/DENY/ESCALATE`, orquestador y sandbox de archivos | `executionPerformed: false`; la aprobación se deriva de credenciales verificadas en servidor, nunca del cuerpo HTTP. |
| Infinity / Master Consolidated (`src/infinity/`) | Gobernanza, skills deterministas, media, build, evolución, i18n, a11y, recuperación durable, EventLog | Planes y evaluaciones en memoria; `externalCalls: 0`; no publica, despliega, cobra ni entrena. |
| TAMV Kaos Audio System (`src/tamv/`) | DSP nativo (FFT, centroide, flatness, bandas, transitorios, M/S, niveles) y presets | Analiza y calcula; no reproduce, no sintetiza voz ni separa fuentes. |
| BookPI e IKES (`src/bookpi/`, `src/ikes/`) | Evidencia criptográfica, cadena de hash y memoria verificada | El ledger legacy es `VOLATILE_IN_MEMORY`; la durabilidad de almacenes requiere Postgres/Supabase configurados y migraciones aplicadas. |
| Atlas y mapa transformativo (`src/atlas/`) | Catálogo tipado y cálculo HCU determinista | El digest estructural no es firma ni prueba científica; no recupera fuentes externas. |
| Conectores Figshare, TAMV MSR y TAMV Evolution (`src/figshare/`, `src/integrations/`) | Clientes con validación de contrato, límites de tamaño, timeout y compuerta admin | No publican artículos ni suben archivos; los endpoints remotos requieren configuración y autorización reales. |
| PQC / EHV-GCD / anclaje blockchain (`src/security/`, `src/infinity/`) | Política declarativa o simulación | `available: false` / `anchored: false`; requieren dependencias o hardware externos. |
| M1–M4 AEGIS-KINETA | Especificado/parcial | Requiere dependencias y hardware externos; no se declara operativo en producción. |

## Superficie HTTP e inventarios canónicos

- Inventario de rutas: [`docs/api/route-inventory.json`](docs/api/route-inventory.json) y [`docs/api/README.md`](docs/api/README.md). Se regenera con `node scripts/route-inventory.mjs`.
- Inventario congelado de regresión: `test/deployment/route-inventory.json` (397 rutas).
- Catálogo de ecosistema: [`src/atlas/ecosystem-registry.ts`](src/atlas/ecosystem-registry.ts) y [`docs/integration/ecosystem-modules.json`](docs/integration/ecosystem-modules.json).
- Esquema de ejemplo de variables: [`.env.example`](.env.example) (269 claves validadas; sin secretos reales). Verificar con `node scripts/check-env-example.mjs`.

## Inicio rápido

Requisitos declarados por el repositorio: Node `24.x` y `pnpm` `10.28.0` (vía `packageManager`). Node 26 puede ejecutar la suite con advertencia de engine, pero no es la versión soportada por CI.

```bash
pnpm install --frozen-lockfile
pnpm typecheck
pnpm lint
pnpm test
pnpm build:dist
```

Desarrollo local:

```bash
pnpm dev
```

El runtime lee configuración desde variables de entorno. Sin `GENESIS_ADMIN_API_TOKEN` las rutas administrativas responden 401/503; sin `BOOKPI_INTEGRITY_SECRET`, `ISABELLA_STORAGE_PROVIDER`, base de datos y proveedor de inferencia configurados, el sistema permanece degradado o fail-closed. Consulta [`docs/ENVIRONMENT.md`](docs/ENVIRONMENT.md), [`docs/runbooks/DEPLOY-TODAY.md`](docs/runbooks/DEPLOY-TODAY.md) y [`docs/ESTADO-REAL-ACTUAL.md`](docs/ESTADO-REAL-ACTUAL.md) para el detalle operativo e histórico.

## Estructura del repositorio

```text
src/
  server.ts          # Composición del runtime Express
  routes/            # Superficies HTTP por dominio
  domain-runtime/    # Router semántico IDR y proveedores de embeddings
  infinity/          # Master Consolidated, gobernanza, skills, media, build, evolución, EventLog
  security/          # Autenticación, rate limit, JWT, JCS, post-cuántica declarativa
  governance/        # CROWN, compuertas de despliegue y revisión humana
  memory/, ikes/     # Memoria jerárquica y memoria verificada
  bookpi/            # Ledger y criptografía de evidencia
  tamv/              # Kaos Audio System y activos territoriales
  atlas/             # Catálogo de ecosistema y mapa transformativo
  figshare/, integrations/
  agents/            # Agent Mesh CERO y sandbox
  commerce/, economy/
  http/              # Utilidades HTTP (rate limit, respuestas acotadas)
scripts/             # Verificación, assurance, inventarios y progreso real
test/                # Suite Vitest (441 archivos)
docs/                # Canon, RFC, auditorías, operación e inventarios
```

## Documentación relacionada

- Estado y limitaciones históricas: [`docs/ESTADO-REAL-ACTUAL.md`](docs/ESTADO-REAL-ACTUAL.md) y [`docs/STATUS.md`](docs/STATUS.md)
- Informe de realidad del proyecto: [`docs/status/PROJECT-REALITY-2026-11-22.md`](docs/status/PROJECT-REALITY-2026-11-22.md)
- Auditoría de readiness: [`docs/audits/PRODUCTION-READINESS-AUDIT-2026-12-10.md`](docs/audits/PRODUCTION-READINESS-AUDIT-2026-12-10.md)
- Runbook operativo: [`docs/runbooks/DEPLOY-TODAY.md`](docs/runbooks/DEPLOY-TODAY.md) y [`docs/runbooks/BETA-LIVE-MODEL-GATE.md`](docs/runbooks/BETA-LIVE-MODEL-GATE.md)
- Entorno: [`docs/ENVIRONMENT.md`](docs/ENVIRONMENT.md)
- Arquitectura y fronteras: [`docs/reference/ARCHITECTURE.md`](docs/reference/ARCHITECTURE.md) y [`docs/spec/GENESIS-V6-ARCHITECTURE.md`](docs/spec/GENESIS-V6-ARCHITECTURE.md)
- Integración Atlas / Hyper Core / LITLE: [`docs/architecture/ATLAS-HYPERCORE-LITLE-INTEGRATION.md`](docs/architecture/ATLAS-HYPERCORE-LITLE-INTEGRATION.md)
- Integración Figshare: [`docs/integrations/figshare-isabella.md`](docs/integrations/figshare-isabella.md)
- Índice documental: [`docs/README.md`](docs/README.md)

## Licencia

Propietaria, todos los derechos reservados. Ver [`LICENSE`](LICENSE) y [`NOTICE.md`](NOTICE.md). Los documentos canónicos importados conservan su procedencia y no relicencian este repositorio.

---

*`engine-generated` / `state: draft | auto_generated` — actualizado el 2026-12-23; revisión humana nominal pendiente.*
