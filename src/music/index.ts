// state: draft | engine-generated — TAMV Music Genesis: superficie nativa.
export {
  MUSIC_ENGINE_VERSION,
  MUSIC_ROUTES_VERSION,
  MUSIC_METHOD_IDS,
  MUSIC_PCM_LIMITS,
  MUSIC_PROMPT_MAX_LENGTH,
} from './contract';
export {
  compose,
  titleFrom,
  promptForAudio,
  type Arrangement,
  type ComposeOptions,
} from './arrangement';
export { arrangementToMidi, createMidi } from './midi';
export {
  analyzeBuffer,
  masterBuffer,
  measureLufs,
  measureTruePeak,
  encodeWav,
  fadeEdges,
  type AudioAnalysis,
  type MasterTarget,
  type MasterResult,
  type PcmBuffer,
  type WavBitDepth,
} from './dsp';
export { createLocalPlan, planMusic, type MusicPlan } from './agent';
export { GENRES, findGenre, type GenreProfile } from './genres';
export { parseKey, keyFromSeed, MODES, type ModeName, type KeySpec } from './theory';
export { pcmFromWavBytes, isMusicPcmFailure, type MusicPcmFailure } from './pcm';
export { getMusicProvider, getMusicProviderId } from './providers';
export { isNotConfigured, ProviderNotConfiguredError } from './providers/errors';
export { createTask, getTask, setTaskStatus, createTaskId, type TaskRecord } from './task-store';
export { musicStorageConfigured, uploadProviderAudio } from './storage';
export type { GenerateMusicRequest, MusicTask, MusicProviderId } from './types';
