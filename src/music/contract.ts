// state: draft | engine-generated — TAMV Music Genesis: contrato de dominio nativo.
// Copyright (c) 2026 TAMV ONLINE ENTERPRISE — Edwin Oswaldo Castillo Trejo (Anubis Villaseñor).
//
// Invariante (AGENTS.md §1): CAPABILITY ≠ AUTHORITY ≠ EXECUTION ≠ EVIDENCE.
// Este módulo compone arreglos deterministas (MIDI real) y mide/masteriza audio real
// (LUFS BS.1770-4, true-peak). La composición y el mastering sí producen bytes; la
// generación con proveedores externos es opcional y fail-closed sin credenciales.
// Nada de esto concede autoridad ni ejecuta acciones fuera del runtime.

export const MUSIC_ENGINE_VERSION = '1.0.0';
export const MUSIC_ROUTES_VERSION = '1.0.0';

/** Identidades de método (§5 AGENTS.md): [TINA].[YUN].[MODULO].[FUNCION].[VERSION].[RISK].[GOVERNANCE]. */
export const MUSIC_METHOD_IDS = Object.freeze({
  status: 'A.TWINS.E21_MUSIC.runtime_status.v1.0.0.NEGLIGIBLE.AUTONOMOUS',
  genres: 'A.TWINS.E21_MUSIC.list_genres.v1.0.0.NEGLIGIBLE.AUTONOMOUS',
  plan: 'A.TWINS.E21_MUSIC.plan_arrangement.v1.0.0.LOW.AUTONOMOUS',
  compose: 'A.TWINS.E21_MUSIC.compose_midi.v1.0.0.LOW.AUTONOMOUS',
  analyze: 'A.TWINS.E21_MUSIC.analyze_loudness.v1.0.0.LOW.AUTONOMOUS',
  master: 'A.TWINS.E21_MUSIC.master_audio.v1.0.0.MEDIUM.OPERATIONAL',
  generate: 'A.TWINS.E21_MUSIC.generate_external.v1.0.0.MEDIUM.OPERATIONAL',
  task: 'A.TWINS.E21_MUSIC.get_task.v1.0.0.NEGLIGIBLE.AUTONOMOUS',
} as const);

export type MusicMethodId = (typeof MUSIC_METHOD_IDS)[keyof typeof MUSIC_METHOD_IDS];

/** Límites de entrada de audio, alineados con el Kaos Audio System. */
export const MUSIC_PCM_LIMITS = Object.freeze({
  maxBytes: 180_000,
  minFrames: 2048,
  maxDurationMs: 180_000,
} as const);

export const MUSIC_PROMPT_MAX_LENGTH = 1200;
