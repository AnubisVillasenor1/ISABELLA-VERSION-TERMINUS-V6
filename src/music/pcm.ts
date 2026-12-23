// state: draft | engine-generated — adaptador WAV → PcmBuffer para el DSP musical.
// Copyright (c) 2026 TAMV ONLINE ENTERPRISE — Edwin Oswaldo Castillo Trejo (Anubis Villaseñor).
//
// Reutiliza el decodificador WAV del runtime (src/ivcc/audio) y el extractor de canales
// del Kaos Audio System (src/tamv/dsp) para no duplicar lógica de contenedor. El DSP
// musical (src/music/dsp) opera sobre PcmBuffer (Float32Array por canal).
import { decodeWav } from '../ivcc/audio';
import { channelAt } from '../tamv/dsp';
import { MUSIC_PCM_LIMITS } from './contract';
import type { PcmBuffer } from './dsp';

export interface MusicPcmFailure {
  readonly code: string;
  readonly message: string;
}

export function isMusicPcmFailure(value: unknown): value is MusicPcmFailure {
  return (
    typeof value === 'object' &&
    value !== null &&
    typeof (value as MusicPcmFailure).code === 'string' &&
    typeof (value as MusicPcmFailure).message === 'string'
  );
}

/** Decodifica WAV PCM/float a un PcmBuffer. Rechaza con motivo exacto, sin excepción. */
export function pcmFromWavBytes(bytes: Uint8Array): PcmBuffer | MusicPcmFailure {
  if (bytes.length === 0) {
    return {
      code: 'MUSIC_PAYLOAD_EMPTY',
      message: 'Sin payload de audio: envía base64 o dataUrl WAV.',
    };
  }
  if (bytes.length > MUSIC_PCM_LIMITS.maxBytes) {
    return {
      code: 'MUSIC_PAYLOAD_TOO_LARGE',
      message: `Payload de ${bytes.length} bytes excede el límite de ${MUSIC_PCM_LIMITS.maxBytes} bytes.`,
    };
  }
  const decoded = decodeWav(bytes);
  if (decoded === null) {
    return {
      code: 'MUSIC_WAV_UNDECODEABLE',
      message: 'No es un WAV RIFF decodificable (PCM 8/16/24/32 o float 32).',
    };
  }
  if (decoded.frames < MUSIC_PCM_LIMITS.minFrames) {
    return {
      code: 'MUSIC_SIGNAL_TOO_SHORT',
      message: `Se requieren al menos ${MUSIC_PCM_LIMITS.minFrames} muestras por canal.`,
    };
  }
  const durationMs = (decoded.frames / decoded.sampleRate) * 1000;
  if (durationMs > MUSIC_PCM_LIMITS.maxDurationMs) {
    return {
      code: 'MUSIC_DURATION_TOO_LONG',
      message: `Duración de ${(durationMs / 1000).toFixed(1)} s supera la cota por request.`,
    };
  }
  return {
    numberOfChannels: decoded.channels,
    length: decoded.frames,
    sampleRate: decoded.sampleRate,
    getChannelData: (channel: number) => channelAt(decoded.samples, decoded.channels, channel),
  };
}
