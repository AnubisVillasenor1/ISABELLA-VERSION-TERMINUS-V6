import { describe, expect, it } from 'vitest';
import {
  BoundedBodyError,
  readBoundedBytes,
  readBoundedText,
} from '../../src/http/bounded-response';

function streamOf(chunks: Uint8Array[]): ReadableStream<Uint8Array> {
  return new ReadableStream<Uint8Array>({
    start(controller) {
      for (const chunk of chunks) controller.enqueue(chunk);
      controller.close();
    },
  });
}

describe('bounded HTTP response reads', () => {
  it('reads bodies under the limit and decodes UTF-8', async () => {
    const encoder = new TextEncoder();
    const response = new Response(
      streamOf([encoder.encode('{"hola":"'), encoder.encode('mundo"}')]),
      { headers: { 'content-type': 'application/json' } }
    );
    expect(await readBoundedText(response, 64)).toBe('{"hola":"mundo"}');
  });

  it('rejects declared oversized bodies before reading', async () => {
    const response = new Response('x', { headers: { 'content-length': '999999' } });
    await expect(readBoundedBytes(response, 10)).rejects.toMatchObject({
      code: 'BODY_TOO_LARGE',
    });
  });

  it('stops reading an undeclared oversized stream at the limit', async () => {
    const encoder = new TextEncoder();
    let pulled = 0;
    const stream = new ReadableStream<Uint8Array>({
      pull(controller) {
        pulled += 1;
        controller.enqueue(encoder.encode('x'.repeat(8)));
      },
    });
    const response = new Response(stream);
    await expect(readBoundedText(response, 10)).rejects.toBeInstanceOf(BoundedBodyError);
    expect(pulled).toBeLessThan(10);
  });

  it('maps stream read failures to BODY_READ_FAILED', async () => {
    const stream = new ReadableStream<Uint8Array>({
      pull(controller) {
        controller.error(new Error('socket reset'));
      },
    });
    await expect(readBoundedText(new Response(stream), 10)).rejects.toMatchObject({
      code: 'BODY_READ_FAILED',
    });
  });
});
