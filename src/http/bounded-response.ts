/**
 * Lectura acotada de cuerpos HTTP.
 *
 * state: engine-generated | draft.
 *
 * `Response.text()` y `Response.json()` bufferizan el cuerpo completo antes de
 * que el llamador pueda verificar su tamaño. Un upstream comprometido o
 * defectuoso podría agotar memoria con una respuesta arbitrariamente grande.
 * Este helper lee por streaming y corta en cuanto se supera el límite, usando
 * `Content-Length` como rechazo temprano cuando está presente.
 */

export type BoundedBodyErrorCode = 'BODY_TOO_LARGE' | 'BODY_READ_FAILED';

export class BoundedBodyError extends Error {
  constructor(readonly code: BoundedBodyErrorCode) {
    super(code);
    this.name = 'BoundedBodyError';
  }
}

function cancelQuietly(response: Response): void {
  try {
    void response.body?.cancel().catch(() => undefined);
  } catch {
    // El cuerpo ya estaba bloqueado o consumido; no hay nada que cancelar.
  }
}

export async function readBoundedBytes(response: Response, maxBytes: number): Promise<Uint8Array> {
  if (!Number.isFinite(maxBytes) || maxBytes < 1) {
    throw new RangeError('maxBytes must be a positive finite number');
  }
  const declaredLength = Number(response.headers.get('content-length'));
  if (Number.isFinite(declaredLength) && declaredLength > maxBytes) {
    cancelQuietly(response);
    throw new BoundedBodyError('BODY_TOO_LARGE');
  }
  const reader = response.body?.getReader();
  if (!reader) {
    let text: string;
    try {
      text = await response.text();
    } catch {
      throw new BoundedBodyError('BODY_READ_FAILED');
    }
    const bytes = new TextEncoder().encode(text);
    if (bytes.byteLength > maxBytes) throw new BoundedBodyError('BODY_TOO_LARGE');
    return bytes;
  }
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      if (!value) continue;
      total += value.byteLength;
      if (total > maxBytes) {
        try {
          await reader.cancel();
        } catch {
          // Ignorar errores de cancelación: la respuesta ya se rechazó por tamaño.
        }
        throw new BoundedBodyError('BODY_TOO_LARGE');
      }
      chunks.push(value);
    }
  } catch (error) {
    if (error instanceof BoundedBodyError) throw error;
    throw new BoundedBodyError('BODY_READ_FAILED');
  }
  const body = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    body.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return body;
}

export async function readBoundedText(response: Response, maxBytes: number): Promise<string> {
  const bytes = await readBoundedBytes(response, maxBytes);
  return new TextDecoder().decode(bytes);
}
