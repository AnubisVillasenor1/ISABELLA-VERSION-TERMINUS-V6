// state: draft | engine-generated — port nativo a ISABELLA desde play-and-go (TAMV ONLINE ENTERPRISE).
/**
 * Exportador MIDI formato 1 desde el arreglo real: una pista por capa, batería
 * en canal 9 con mapa GM, tempo/compás/tonalidad y marcadores de sección.
 * Lo que se oye en el motor es lo que abre el DAW.
 */

import { compose, type Arrangement } from './arrangement';
import type { DrumVoice } from './theory';

type Event = { tick: number; priority: number; bytes: number[] };

const TICKS_PER_BEAT = 480;

/** Programa GM (0-based) por timbre del motor. */
const GM_PROGRAM: Record<string, number> = {
  'felt-piano': 0,
  epiano: 4,
  organ: 16,
  pad: 89,
  pluck: 45,
  'bass-sub': 38,
  'bass-mid': 33,
  'lead-sync': 81,
  'lead-soft': 80,
  strings: 48,
  brass: 61,
  choir: 52,
  'pluck-world': 104,
  'guitar-clean': 27,
  noise: 122,
  bell: 9,
  wind: 73,
};

/** Mapa GM de percusión (canal 9). */
const GM_DRUM: Record<DrumVoice, number> = {
  kick: 36,
  snare: 38,
  clap: 39,
  hat: 42,
  openhat: 46,
  ride: 51,
  tom: 45,
  rim: 37,
  perc: 64,
};

/** Sostenidos/bemoles de la armadura para cada tónica mayor (por pitch class). */
const MAJOR_SF: Record<number, number> = {
  0: 0,
  7: 1,
  2: 2,
  9: 3,
  4: 4,
  11: 5,
  6: 6,
  1: 7,
  8: -4,
  3: -3,
  10: -2,
  5: -1,
};
/** Semitonos hacia la relativa mayor de cada modo. */
const RELATIVE_MAJOR: Record<string, number> = {
  ionian: 0,
  dorian: 10,
  phrygian: 8,
  lydian: 5,
  mixolydian: 7,
  aeolian: 3,
  locrian: 1,
  'harmonic-minor': 3,
  'melodic-minor': 3,
  'phrygian-dominant': 8,
  'mixolydian-bebop': 7,
  blues: 3,
  'minor-pentatonic': 3,
  'major-pentatonic': 0,
  hijaz: 8,
};

function variableLength(value: number): number[] {
  let buffer = value & 0x7f;
  const bytes: number[] = [];
  while ((value >>= 7) > 0) {
    buffer <<= 8;
    buffer |= (value & 0x7f) | 0x80;
  }
  while (true) {
    bytes.push(buffer & 0xff);
    if (buffer & 0x80) buffer >>= 8;
    else break;
  }
  return bytes;
}

function chunk(name: string, data: number[]) {
  const length = data.length;
  return [
    ...name.split('').map((char) => char.charCodeAt(0)),
    (length >>> 24) & 255,
    (length >>> 16) & 255,
    (length >>> 8) & 255,
    length & 255,
    ...data,
  ];
}

function renderTrack(events: Event[]) {
  const sorted = events.sort((a, b) => a.tick - b.tick || a.priority - b.priority);
  const output: number[] = [];
  let previous = 0;
  for (const event of sorted) {
    output.push(...variableLength(event.tick - previous), ...event.bytes);
    previous = event.tick;
  }
  output.push(0, 0xff, 0x2f, 0);
  return chunk('MTrk', output);
}

function metaText(type: number, text: string): number[] {
  const bytes = [...text].map((c) => c.charCodeAt(0) & 0x7f);
  return [0xff, type, ...variableLength(bytes.length), ...bytes];
}

function addNote(
  events: Event[],
  channel: number,
  note: number,
  start: number,
  duration: number,
  velocity: number
) {
  const midi = Math.max(0, Math.min(127, Math.round(note)));
  const vel = Math.max(1, Math.min(127, Math.round(velocity * 127)));
  const tick = Math.max(0, Math.round(start));
  const length = Math.max(1, Math.round(duration));
  events.push({ tick, priority: 1, bytes: [0x90 | channel, midi, vel] });
  events.push({ tick: tick + length, priority: 0, bytes: [0x80 | channel, midi, 0] });
}

function keySignatureBytes(arr: Arrangement): number[] {
  const shift = RELATIVE_MAJOR[arr.key.mode] ?? (arr.key.scale[2] === 3 ? 3 : 0);
  const majorPc = (arr.key.tonicPc + shift) % 12;
  let sf = MAJOR_SF[majorPc] ?? 0;
  if (majorPc === 6 && !arr.key.preferSharp) sf = -6;
  if (majorPc === 1 && !arr.key.preferSharp) sf = -5;
  const mi = arr.key.scale[2] === 3 ? 1 : 0;
  return [0xff, 0x59, 0x02, sf & 0xff, mi];
}

/** Convierte un arreglo completo en un archivo MIDI formato 1 multitrack. */
export function arrangementToMidi(arr: Arrangement): Uint8Array {
  const microsPerBeat = Math.round(60_000_000 / arr.bpm);
  const conductor: Event[] = [
    { tick: 0, priority: 0, bytes: metaText(0x03, arr.title) },
    {
      tick: 0,
      priority: 0,
      bytes: [
        0xff,
        0x51,
        0x03,
        (microsPerBeat >>> 16) & 255,
        (microsPerBeat >>> 8) & 255,
        microsPerBeat & 255,
      ],
    },
    { tick: 0, priority: 0, bytes: [0xff, 0x58, 0x04, arr.beatsPerBar, 2, 24, 8] },
    { tick: 0, priority: 0, bytes: keySignatureBytes(arr) },
  ];
  for (const section of arr.sections) {
    conductor.push({
      tick: Math.round(section.startBar * arr.beatsPerBar * TICKS_PER_BEAT),
      priority: 0,
      bytes: metaText(0x06, section.label),
    });
  }
  // Etiquetas de acorde por compás: el DAW muestra la armonía mientras editas.
  for (let bar = 0; bar < arr.totalBars; bar += 1) {
    conductor.push({
      tick: bar * arr.beatsPerBar * TICKS_PER_BEAT,
      priority: 0,
      bytes: metaText(0x01, arr.chords[bar]?.label ?? ''),
    });
  }

  const rendered: number[][] = [renderTrack(conductor)];
  const channels = [0, 1, 2, 3, 4, 5, 6, 7, 8, 10, 11, 12, 13, 14, 15];
  arr.tracks.forEach((track, index) => {
    const channel = channels[index % channels.length];
    const events: Event[] = [
      { tick: 0, priority: 0, bytes: metaText(0x03, track.name) },
      { tick: 0, priority: 0, bytes: [0xc0 | channel, GM_PROGRAM[track.voice] ?? 0] },
      {
        tick: 0,
        priority: 0,
        bytes: [0xb0 | channel, 10, Math.max(0, Math.min(127, Math.round(64 + track.pan * 63)))],
      },
      {
        tick: 0,
        priority: 0,
        bytes: [0xb0 | channel, 7, Math.max(1, Math.min(127, Math.round(track.level * 127)))],
      },
    ];
    for (const note of track.notes) {
      addNote(
        events,
        channel,
        note.midi,
        note.beat * TICKS_PER_BEAT,
        note.duration * TICKS_PER_BEAT,
        note.velocity
      );
    }
    rendered.push(renderTrack(events));
  });

  if (arr.drums.length) {
    const events: Event[] = [
      { tick: 0, priority: 0, bytes: metaText(0x03, 'Batería') },
      { tick: 0, priority: 0, bytes: [0xb9, 7, 110] },
    ];
    for (const hit of arr.drums) {
      addNote(
        events,
        9,
        GM_DRUM[hit.voice] ?? 38,
        hit.beat * TICKS_PER_BEAT,
        TICKS_PER_BEAT / 8,
        hit.velocity
      );
    }
    rendered.push(renderTrack(events));
  }

  const trackCount = rendered.length;
  const header = [
    0x4d,
    0x54,
    0x68,
    0x64,
    0,
    0,
    0,
    6,
    0,
    1,
    (trackCount >>> 8) & 255,
    trackCount & 255,
    (TICKS_PER_BEAT >>> 8) & 255,
    TICKS_PER_BEAT & 255,
  ];
  return new Uint8Array([...header, ...rendered.flat()]);
}

/** Compatibilidad con /api/music/compose: ahora compone el arreglo real. */
export function createMidi(prompt: string, tempo: number, key: string) {
  const arr = compose({ prompt, bpm: tempo, key, seed: prompt });
  return arrangementToMidi(arr);
}
