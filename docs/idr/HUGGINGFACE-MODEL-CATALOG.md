# Isabella / TAMV — Biblioteca de modelos Hugging Face

**Estado:** catálogo de integración; no equivale a que todos los modelos estén conectados, descargados, desplegados o probados.  
**Fecha de registro:** 2026-12-01  
**Propósito:** priorizar conexiones por capacidad y mantener separadas la inferencia, la política TAMV y la evidencia de pruebas.

## Estados de integración

- **Conector existente, activación opt-in:** `sentence-transformers/all-MiniLM-L6-v2` para embeddings del Isabella Domain Runtime (IDR). El código ya tiene adaptador Hugging Face, validación de vectores, timeout, caché acotada y fallback léxico. Requiere `IDR_EMBEDDINGS_PROVIDER=huggingface` y un secreto de servidor `HF_TOKEN`. No se verificó una inferencia externa en vivo en esta modificación.
- **Catalogado, requiere adaptador y pruebas:** los demás modelos de esta lista.
- La etiqueta de tarea describe el uso previsto del checkpoint en su ficha; no garantiza que el endpoint alojado, cuota, licencia o disponibilidad sean adecuados para producción.

## Biblioteca de modelos

| Modelo | Tarea indicada | Función potencial en TAMV / Isabella | Estado en este cambio |
|---|---|---|---|
| `sentence-transformers/all-MiniLM-L6-v2` | Sentence Similarity | Embeddings y ranking semántico de intenciones/capacidades | Conector IDR existente; opt-in, falta smoke externo |
| `openai-community/gpt2` | Text Generation | Experimentos de generación base; no usar como chat de producción sin evaluar | Catalogado |
| `distilbert/distilbert-base-uncased-finetuned-sst-2-english` | Text Classification | Sentimiento en inglés; señal auxiliar, no decisión de gobernanza | Catalogado |
| `google/vit-base-patch16-224` | Image Classification | Clasificación de imágenes | Catalogado |
| `google-bert/bert-base-uncased` | Fill-Mask | Completar tokens en inglés / experimentos NLP | Catalogado |
| `ProsusAI/finbert` | Text Classification | Clasificación de sentimiento financiero | Catalogado |
| `openai/whisper-small` | Automatic Speech Recognition | Transcripción de audio multilingüe; validar idioma/calidad y privacidad | Catalogado |
| `google-bert/bert-base-cased` | Fill-Mask | NLP en inglés sensible a mayúsculas | Catalogado |
| `openai-community/openai-gpt` | Text Generation | Experimentos de generación histórica; no asumir capacidad conversacional moderna | Catalogado |
| `FacebookAI/xlm-roberta-base` | Fill-Mask | NLP multilingüe / extracción de representaciones | Catalogado |
| `facebook/bart-large-cnn` | Summarization | Resumen de textos en inglés; evaluar fidelidad y sesgo | Catalogado |
| `openai/clip-vit-base-patch32` | Zero-Shot Image Classification | Alineación texto-imagen y clasificación de imágenes | Catalogado |
| `uer/gpt2-chinese-cluecorpussmall` | Text Generation | Experimentos de generación en chino | Catalogado |
| `distilbert/distilbert-base-cased-distilled-squad` | Question Answering | QA extractivo sobre contexto suministrado | Catalogado |
| `distilbert/distilgpt2` | Text Generation | Generación ligera para pruebas, no fuente de hechos | Catalogado |
| `google-t5/t5-small` | Translation | Tareas text-to-text; la traducción requiere evaluar el par de idiomas | Catalogado |
| `Helsinki-NLP/opus-mt-es-bg` | Translation | Traducción español → búlgaro | Catalogado |
| `cambridgeltl/SapBERT-from-PubMedBERT-fulltext` | Feature Extraction | Normalización semántica biomédica; requiere controles de dominio | Catalogado |
| `dbmdz/bert-base-italian-xxl-cased` | Fill-Mask | NLP en italiano | Catalogado |
| `dbmdz/bert-base-turkish-cased` | Fill-Mask | NLP en turco | Catalogado |
| `gerulata/slovakbert` | Fill-Mask | NLP en eslovaco | Catalogado |
| `facebook/convnext-small-224` | Image Classification | Clasificación visual | Catalogado |
| `facebook/hubert-large-ls960-ft` | Automatic Speech Recognition | Evaluación de reconocimiento de voz; revisar la tarea concreta del checkpoint antes de conectarlo | Catalogado |
| `facebook/wav2vec2-base-960h` | Automatic Speech Recognition | Reconocimiento de voz en inglés | Catalogado |
| `google/pegasus-xsum` | Summarization | Resumen breve tipo XSum; validar pérdida de matices | Catalogado |
| `huggingface-course/bert-finetuned-ner` | Token Classification | Reconocimiento de entidades nombradas | Catalogado |
| `m3hrdadfi/wav2vec2-large-xlsr-persian-v3` | Automatic Speech Recognition | Reconocimiento de voz en persa | Catalogado |
| `microsoft/DialoGPT-large` | Text Generation | Experimentos de diálogo; no asumir alineación, seguridad o soporte vigente | Catalogado |
| `nvidia/mit-b5` | Image Classification | Clasificación visual | Catalogado |
| `openai/clip-vit-large-patch14` | Zero-Shot Image Classification | Alineación texto-imagen de mayor tamaño; comparar coste/latencia con CLIP base | Catalogado |

## Orden de integración recomendado

1. **Embeddings de IDR:** completar la conexión de MiniLM con prueba contractual, configuración de secreto y smoke de inferencia no sensible.
2. **Generación conversacional:** seleccionar un modelo instruct/chat separado y conectarlo al gateway conversacional ya existente; GPT-2 y checkpoints de fill-mask no deben tratarse como sustitutos automáticos de un asistente instruct.
3. **Clasificación de texto:** integrar SST-2 y FinBERT como clasificadores especializados, con etiquetas y umbrales explícitos.
4. **Visión:** definir adaptadores separados para ViT/ConvNeXt y CLIP; estos checkpoints no comparten necesariamente el mismo contrato de entrada/salida.
5. **Audio:** separar ASR de análisis de audio y validar idiomas, formatos, duración máxima y tratamiento de archivos.
6. **Resumen, QA, NER y traducción:** crear contratos por tarea; no forzar modelos distintos a una única API genérica.

## Controles obligatorios antes de producción

- Verificar licencia y tarjeta de cada modelo, proveedor de inferencia, cuota, límites, región y posible coste.
- No incluir `HF_TOKEN` en frontend, variables `NEXT_PUBLIC_*`, logs, fixtures reales ni commits.
- No enviar datos personales, sanitarios, financieros ni secretos a inferencia alojada sin base legal, consentimiento y política de retención verificables.
- Validar límites de tamaño, timeout, concurrencia, formato de salida, dimensiones y errores del proveedor.
- Registrar en BookPI solo metadatos mínimos/redactados y hashes cuando corresponda; no guardar prompts sensibles por defecto.
- Un modelo solo se considera **conectado y verificado** cuando un test automatizado y un smoke contra el entorno real aporten evidencia del SHA, modelo, fecha y resultado. El catálogo no eleva ningún modelo a ese estado.
