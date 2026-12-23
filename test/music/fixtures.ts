// state: draft | engine-generated — fixtures del banco de pruebas TAMV Music Genesis.
// Reutiliza los constructores WAV del banco Kaos (test/tamv/fixtures): bytes reales que
// pasan por decodeWav, no un PCM inventado que esquivaría el contenedor.
import { encodeWavPcm16 } from '../../src/ivcc/audio';
import { FIX_RATE, interleave, noise, tone } from '../tamv/fixtures';

export { FIX_RATE, interleave, noise, tone };

export function monoWav(samples: Float32Array): Uint8Array {
  return encodeWavPcm16(samples, FIX_RATE, 1);
}

export function stereoWav(left: Float32Array, right: Float32Array): Uint8Array {
  return encodeWavPcm16(interleave(left, right), FIX_RATE, 2);
}

export function wavDataUrl(hz = 220, amplitude = 0.3): string {
  const bytes = monoWav(tone(hz, amplitude));
  return `data:audio/wav;base64,${Buffer.from(bytes).toString('base64')}`;
}

/** PcmBuffer sintético para probar el DSP sin depender de un WAV concreto. */
export function pcmOf(data: Float32Array[], sampleRate = FIX_RATE) {
  return {
    numberOfChannels: data.length,
    length: data[0]?.length ?? 0,
    sampleRate,
    getChannelData: (channel: number) => data[channel],
  };
}