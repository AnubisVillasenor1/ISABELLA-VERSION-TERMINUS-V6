// state: draft | engine-generated — port nativo a ISABELLA desde play-and-go (TAMV ONLINE ENTERPRISE).
/**
 * DSP de mastering y medición — puro, isomórfico, sin dependencias.
 * Corre en el navegador sobre el búfer renderizado y en Node dentro de tests.
 *
 * LUFS siguiendo ITU-R BS.1770-4: filtro K (shelf +4 dB @ 1.68 kHz + pasa-altos
 * RLB @ 38 Hz), bloques de 400 ms solapados 75%, compuerta absoluta -70 LUFS y
 * compuerta relativa -10 LU. True-peak estimado con sobremuestreo 4×.
 */

export interface PcmBuffer {
  readonly numberOfChannels: number;
  readonly length: number;
  readonly sampleRate: number;
  getChannelData(channel: number): Float32Array;
}

export interface AudioAnalysis {
  durationSeconds: number;
  sampleRate: number;
  channels: number;
  peakDbfs: number;
  truePeakDbtp: number;
  rmsDbfs: number;
  lufsIntegrated: number;
  crestFactorDb: number;
  clippedSamples: number;
  dcOffset: number;
}

export interface MasterTarget {
  /** LUFS integrados objetivo, p. ej. -14 streaming, -9 CD competitivo */
  loudness: number;
  /** dB de graves / medios / agudos (informativo en el reporte) */
  eqLow: number;
  eqMid: number;
  eqHigh: number;
  compression: 'light' | 'glue' | 'aggressive' | 'none';
  /** 0 = mono … 1 = estéreo original … 1.5 = ensanchado */
  width: number;
  /** 0-1 saturación armónica suave */
  saturation: number;
}

const ABS_GATE = -70;
const REL_GATE = -10;
const BLOCK_SECONDS = 0.4;
const MAX_GAIN_DB = 18;

interface Biquad {
  b0: number;
  b1: number;
  b2: number;
  a1: number;
  a2: number;
}

/** Shelf de cabeza del filtro K (coeficientes del diseño de pyloudnorm/ITU). */
function kShelf(sampleRate: number): Biquad {
  const f0 = 1681.974450955533;
  const gainDb = 3.999843853973347;
  const q = 0.7071752369554196;
  const k = Math.tan((Math.PI * f0) / sampleRate);
  const vh = Math.pow(10, gainDb / 20);
  const vb = Math.pow(vh, 0.4996667741545416);
  const a0 = 1 + k / q + k * k;
  return {
    b0: (vh + (vb * k) / q + k * k) / a0,
    b1: (2 * (k * k - vh)) / a0,
    b2: (vh - (vb * k) / q + k * k) / a0,
    a1: (2 * (k * k - 1)) / a0,
    a2: (1 - k / q + k * k) / a0,
  };
}

/** Pasa-altos RLB del filtro K. */
function kHighPass(sampleRate: number): Biquad {
  const f0 = 38.13547087602444;
  const q = 0.5003270373238773;
  const k = Math.tan((Math.PI * f0) / sampleRate);
  const a0 = 1 + k / q + k * k;
  return {
    b0: 1 / a0,
    b1: -2 / a0,
    b2: 1 / a0,
    a1: (2 * (k * k - 1)) / a0,
    a2: (1 - k / q + k * k) / a0,
  };
}

function applyBiquad(data: Float32Array, c: Biquad): Float32Array {
  const out = new Float32Array(data.length);
  let x1 = 0,
    x2 = 0,
    y1 = 0,
    y2 = 0;
  for (let i = 0; i < data.length; i += 1) {
    const x0 = data[i];
    const y0 = c.b0 * x0 + c.b1 * x1 + c.b2 * x2 - c.a1 * y1 - c.a2 * y2;
    out[i] = y0;
    x2 = x1;
    x1 = x0;
    y2 = y1;
    y1 = y0;
  }
  return out;
}

function dbfs(power: number): number {
  return 10 * Math.log10(Math.max(power, 1e-12));
}

/** LUFS integrados con compuertas BS.1770. Canales más allá de L/R se ignoran (peso 1 solo en L/R). */
export function measureLufs(buffer: PcmBuffer): number {
  const channels = Math.min(2, buffer.numberOfChannels);
  if (!channels || buffer.length < Math.floor(buffer.sampleRate * BLOCK_SECONDS)) return -Infinity;
  const shelf = kShelf(buffer.sampleRate);
  const hp = kHighPass(buffer.sampleRate);
  const weighted: Float32Array[] = [];
  for (let c = 0; c < channels; c += 1) {
    weighted.push(applyBiquad(applyBiquad(buffer.getChannelData(c), shelf), hp));
  }
  const blockLen = Math.floor(buffer.sampleRate * BLOCK_SECONDS);
  const step = Math.floor(blockLen / 4);
  const blocks: number[] = [];
  for (let start = 0; start + blockLen <= buffer.length; start += step) {
    let power = 0;
    for (let c = 0; c < channels; c += 1) {
      const data = weighted[c];
      let sum = 0;
      for (let i = start; i < start + blockLen; i += 1) sum += data[i] * data[i];
      power += sum / blockLen;
    }
    const loudness = -0.691 + dbfs(power);
    if (loudness > ABS_GATE) blocks.push(loudness);
  }
  if (!blocks.length) return -Infinity;
  const meanPower =
    blocks.reduce((acc, l) => acc + Math.pow(10, (l + 0.691) / 10), 0) / blocks.length;
  const relGate = -0.691 + dbfs(meanPower) + REL_GATE;
  const gated = blocks.filter((l) => l > relGate);
  if (!gated.length) return -Infinity;
  const gatedPower =
    gated.reduce((acc, l) => acc + Math.pow(10, (l + 0.691) / 10), 0) / gated.length;
  return -0.691 + dbfs(gatedPower);
}

/** Pico real estimado sobremuestreando 4× con interpolación lineal. */
export function measureTruePeak(buffer: PcmBuffer): number {
  let peak = 0;
  for (let c = 0; c < buffer.numberOfChannels; c += 1) {
    const data = buffer.getChannelData(c);
    for (let i = 0; i < data.length; i += 1) {
      const a = Math.abs(data[i]);
      if (a > peak) peak = a;
      if (i + 1 < data.length) {
        const b = data[i + 1];
        for (let s = 1; s < 4; s += 1) {
          const v = Math.abs(data[i] + ((b - data[i]) * s) / 4);
          if (v > peak) peak = v;
        }
      }
    }
  }
  return 20 * Math.log10(Math.max(peak, 1e-9));
}

export function analyzeBuffer(buffer: PcmBuffer): AudioAnalysis {
  let peak = 0;
  let power = 0;
  let clipped = 0;
  let dc = 0;
  let count = 0;
  for (let c = 0; c < buffer.numberOfChannels; c += 1) {
    const data = buffer.getChannelData(c);
    for (let i = 0; i < data.length; i += 1) {
      const v = data[i];
      const a = Math.abs(v);
      if (a > peak) peak = a;
      if (a >= 0.999) clipped += 1;
      power += v * v;
      dc += v;
      count += 1;
    }
  }
  const rms = count ? Math.sqrt(power / count) : 0;
  const peakDbfs = 20 * Math.log10(Math.max(peak, 1e-9));
  const rmsDbfs = 20 * Math.log10(Math.max(rms, 1e-9));
  return {
    durationSeconds: buffer.length / buffer.sampleRate,
    sampleRate: buffer.sampleRate,
    channels: buffer.numberOfChannels,
    peakDbfs: round1(peakDbfs),
    truePeakDbtp: round1(measureTruePeak(buffer)),
    rmsDbfs: round1(rmsDbfs),
    lufsIntegrated: round1(measureLufs(buffer)),
    crestFactorDb: round1(peakDbfs - rmsDbfs),
    clippedSamples: clipped,
    dcOffset: round4(count ? dc / count : 0),
  };
}

export interface MasterResult {
  buffer: { numberOfChannels: number; length: number; sampleRate: number; data: Float32Array[] };
  appliedGainDb: number;
  before: AudioAnalysis;
  after: AudioAnalysis;
}

function asPcm(data: Float32Array[], sampleRate: number): PcmBuffer {
  return {
    numberOfChannels: data.length,
    length: data[0]?.length ?? 0,
    sampleRate,
    getChannelData: (c) => data[c],
  };
}

/**
 * Mastering offline: ganancia al objetivo LUFS (máx ±18 dB), saturación suave,
 * ancho estéreo mid/side y limitador soft-knee que mantiene el true-peak ≤ -1 dBTP.
 * No cambia la duración ni el sample rate.
 */
export function masterBuffer(buffer: PcmBuffer, target: MasterTarget): MasterResult {
  const before = analyzeBuffer(buffer);
  const channels = Math.min(2, buffer.numberOfChannels);
  const data: Float32Array[] = [];
  for (let c = 0; c < channels; c += 1) data.push(Float32Array.from(buffer.getChannelData(c)));

  let gainDb = 0;
  if (Number.isFinite(before.lufsIntegrated)) {
    gainDb = Math.max(-MAX_GAIN_DB, Math.min(MAX_GAIN_DB, target.loudness - before.lufsIntegrated));
  }
  const gain = Math.pow(10, gainDb / 20);
  const drive = 1 + Math.max(0, Math.min(1, target.saturation)) * 2.2;
  const satMix = Math.max(0, Math.min(1, target.saturation)) * 0.5;

  for (let c = 0; c < channels; c += 1) {
    const ch = data[c];
    for (let i = 0; i < ch.length; i += 1) {
      const x = ch[i] * gain;
      const saturated = Math.tanh(x * drive) / Math.tanh(drive);
      ch[i] = x * (1 - satMix) + saturated * satMix;
    }
  }

  if (channels === 2 && target.width !== 1) {
    const width = Math.max(0, Math.min(1.6, target.width));
    const left = data[0];
    const right = data[1];
    for (let i = 0; i < left.length; i += 1) {
      const mid = (left[i] + right[i]) / 2;
      const side = (left[i] - right[i]) / 2;
      left[i] = mid + side * width;
      right[i] = mid - side * width;
    }
  }

  // Limitador soft-knee: techo -1 dBTP con margen para el pico interpolado.
  const ceiling = Math.pow(10, -1.2 / 20);
  const currentPeak = Math.pow(10, measureTruePeak(asPcm(data, buffer.sampleRate)) / 20);
  if (currentPeak > ceiling) {
    const trim = ceiling / currentPeak;
    for (let c = 0; c < channels; c += 1) {
      const ch = data[c];
      for (let i = 0; i < ch.length; i += 1) {
        const x = ch[i] * trim;
        ch[i] =
          Math.abs(x) > ceiling
            ? Math.sign(x) *
              (ceiling + (Math.abs(x) - ceiling) / (1 + Math.pow((Math.abs(x) - ceiling) / 0.3, 2)))
            : x;
      }
    }
  }

  const after = analyzeBuffer(asPcm(data, buffer.sampleRate));
  return {
    buffer: {
      numberOfChannels: channels,
      length: buffer.length,
      sampleRate: buffer.sampleRate,
      data,
    },
    appliedGainDb: round1(gainDb),
    before,
    after,
  };
}

/** Fade anti-clic en los extremos del render (cos², 30 ms entrada / 400 ms salida). */
export function fadeEdges(
  data: Float32Array[],
  sampleRate: number,
  fadeInSeconds = 0.03,
  fadeOutSeconds = 0.4
): void {
  const fadeIn = Math.min(Math.floor(fadeInSeconds * sampleRate), data[0]?.length ?? 0);
  const fadeOut = Math.min(Math.floor(fadeOutSeconds * sampleRate), data[0]?.length ?? 0);
  for (const ch of data) {
    for (let i = 0; i < fadeIn; i += 1) {
      const t = i / fadeIn;
      ch[i] *= t * t * (3 - 2 * t);
    }
    for (let i = 0; i < fadeOut; i += 1) {
      const t = i / fadeOut;
      ch[ch.length - 1 - i] *= t * t * (3 - 2 * t);
    }
  }
}

export type WavBitDepth = 16 | 24 | 32;

/** WAV PCM 16/24 bit o float 32 bit. `data` ya debe venir masterizado/fadeado. */
export function encodeWav(
  data: Float32Array[],
  sampleRate: number,
  bitDepth: WavBitDepth = 16
): ArrayBuffer {
  const channels = Math.min(2, data.length);
  const length = data[0]?.length ?? 0;
  const isFloat = bitDepth === 32;
  const bytesPerSample = bitDepth / 8;
  const blockAlign = channels * bytesPerSample;
  const dataSize = length * blockAlign;
  const view = new DataView(new ArrayBuffer(44 + dataSize));
  const writeString = (offset: number, text: string): void => {
    for (let i = 0; i < text.length; i += 1) view.setUint8(offset + i, text.charCodeAt(i));
  };
  writeString(0, 'RIFF');
  view.setUint32(4, 36 + dataSize, true);
  writeString(8, 'WAVE');
  writeString(12, 'fmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, isFloat ? 3 : 1, true);
  view.setUint16(22, channels, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * blockAlign, true);
  view.setUint16(32, blockAlign, true);
  view.setUint16(34, bitDepth, true);
  writeString(36, 'data');
  view.setUint32(40, dataSize, true);

  let offset = 44;
  for (let i = 0; i < length; i += 1) {
    for (let c = 0; c < channels; c += 1) {
      const sample = Math.max(-1, Math.min(1, data[c][i]));
      if (isFloat) {
        view.setFloat32(offset, sample, true);
      } else if (bitDepth === 24) {
        const v = Math.round(sample < 0 ? sample * 0x800000 : sample * 0x7fffff);
        view.setUint8(offset, v & 255);
        view.setUint8(offset + 1, (v >> 8) & 255);
        view.setUint8(offset + 2, (v >> 16) & 255);
      } else {
        view.setInt16(offset, sample < 0 ? sample * 0x8000 : sample * 0x7fff, true);
      }
      offset += bytesPerSample;
    }
  }
  return view.buffer;
}

function round1(v: number): number {
  return Number.isFinite(v) ? Math.round(v * 10) / 10 : v;
}

function round4(v: number): number {
  return Math.round(v * 10000) / 10000;
}
