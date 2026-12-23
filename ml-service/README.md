# ml-service — Fase 1 del modelo fundacional propio

Infraestructura mínima y verificable para empezar un modelo propio. **No entrena
un modelo**: construye los contratos y artefactos que cualquier entrenamiento
serio necesita antes de gastar GPU.

## Qué es y qué no es

| Pieza | Estado |
|---|---|
| Contrato de documento (licencia, procedencia, idioma) | Implementado, `isabella_ml/contracts.py` + `corpus/document.schema.json` |
| Gate de PII fail-closed (excluye o redacta con consentimiento) | Implementado, `isabella_ml/pii.py` |
| Deduplicación exacta y casi duplicada | Implementado, `isabella_ml/dedup.py` |
| Construcción de corpus + manifiesto con hash reproducible | Implementado, `isabella_ml/corpus.py` |
| Tokenizer BPE byte-level determinista | Implementado, `isabella_ml/tokenizer.py` |
| Contrato y validador del set de evaluación | Implementado, `isabella_ml/eval_set.py` |
| Modelo entrenado / pesos / loop de entrenamiento | **No existe todavía** (Fase 2) |

Sin dependencias externas: Python 3.12 y biblioteca estándar.

## Comandos

Desde la raíz del repositorio:

```bash
# 1. Construir el corpus (valida, filtra PII, deduplica, divide train/heldout, hashea)
python ml-service/tools/build_corpus.py \
  --input ml-service/corpus/seed/docs.jsonl \
  --out ml-service/build/corpus \
  --eval-set ml-service/eval/seed.jsonl

# 2. Verificar que el digest es reproducible
python ml-service/tools/build_corpus.py \
  --input ml-service/corpus/seed/docs.jsonl \
  --out ml-service/build/corpus \
  --eval-set ml-service/eval/seed.jsonl --check

# 3. Entrenar el tokenizer sobre el split train
python ml-service/tools/train_tokenizer.py \
  --corpus ml-service/build/corpus \
  --out ml-service/build/tokenizer.json \
  --vocab-size 2048 --min-pair-freq 2

# 4. Validar el set de evaluación (falla si <500 o si el contrato se rompe)
python ml-service/tools/validate_eval_set.py --file ml-service/eval/seed.jsonl --allow-incomplete
python ml-service/tools/validate_eval_set.py --file ml-service/eval/seed.jsonl   # exit 1 hasta llegar a 500

# 5. Pruebas
cd ml-service && python -m unittest discover -s tests -v
```

`ml-service/build/` es salida generada; no se versiona.

## Criterios de salida de la Fase 1

| Criterio | Cómo se verifica |
|---|---|
| Todo documento tiene licencia y procedencia | `contracts.py` rechaza sin `source.license.id` permitido y `source.acquiredAt` ISO |
| PII fuera del corpus | `find_pii` + política fail-closed; el reporte solo guarda hash corto, nunca el valor |
| Sin duplicados exactos ni casi duplicados | `deduplicate` (hash normalizado + Jaccard de 3-gramas de palabra) |
| Dataset reproducible | `datasetDigest` en `manifest.json`; `--check` reconstruye y compara |
| Tokenizer versionado | `tokenizer.json` con `digest` sha256 y `trainedOnDatasetDigest` |
| Set de evaluación reservado | `validate_eval_set.py`; **hoy hay 37 ítems semilla, faltan 463 para la meta de 500** |

## Superficie HTTP fail-closed (`app/main.py`)

`ml-service/app/main.py` expone una superficie HTTP mínima con biblioteca estándar
para el día en que exista un modelo entrenado. Mientras `MODEL_LOADED` sea `False`:

- `GET /healthz` responde `200` con `model_loaded: false`.
- `GET /status` declara `state: "awaiting_model"` e `inference: false`.
- `POST /predict` falla cerrado con `503 model_not_loaded`; configurar
  `ISABELLA_ML_MODEL_PATH` no activa inferencia porque no hay loader.

```bash
cd ml-service && python -m app.main   # 127.0.0.1:8765 por defecto
```

No es un modelo ni realiza inferencia: es el contrato HTTP que deberá cumplir la
Fase 2 cuando exista un loader real.

## Próximos pasos reales (fuera de este commit)

1. **Corpus real**: cargar fuentes con licencia verificable (documentación
   pública del proyecto, obras CC-BY/CC0, corpus abiertos en español/LATAM) en
   `ml-service/corpus/sources/<fuente>.jsonl` y construir con
   `build_corpus.py`. La semilla actual (6 documentos sintéticos) solo demuestra
   que el pipeline funciona.
2. **Completar los 500 ítems de evaluación** antes de entrenar nada: el set de
   evaluación se congela primero para que la mejora sea medible.
3. **Fase 2**: entrenamiento de un modelo pequeño (30–120M parámetros) con GPU;
   requiere presupuesto de cómputo y decisión de arquitectura. Sin eso no se
   puede ejecutar aquí.

## Nota sobre el repo

`ml-service/app/__init__.py` ya existía vacío; este paquete no lo reemplaza ni
lo importa. El pipeline es autónomo respecto del runtime TypeScript de Isabella.
