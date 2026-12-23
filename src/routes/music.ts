/**
 * state: draft | engine-generated — TAMV Music Genesis: superficie HTTP gobernada.
 *
 * Copyright (c) 2026 TAMV ONLINE ENTERPRISE — Edwin Oswaldo Castillo Trejo (Anubis Villaseñor).
 *
 * Compone arreglos deterministas (MIDI formato 1 real), mide loudness LUFS BS.1770-4 y
 * true-peak, y masteriza WAV real. La generación con proveedores externos es opcional y
 * fail-closed sin credenciales. Cada POST deja evidencia en BookPI con su identidad de
 * método de 7 segmentos. La respuesta repite el invariante: `authorizationPerformed: false`
 * y `executionPerformed: false`. `midiRendered`/`audioRendered` sí son `true` cuando se
 * emiten bytes reales (a diferencia del Kaos Audio System, que solo declara).
 *
 * Los POST piden `GENESIS_ADMIN_API_TOKEN`: reciben bytes/prompts del cliente y consumen
 * CPU o créditos externos. Sin token configurado el servidor responde 503 (fail-closed).
 */
import type { Application, Request, Response } from 'express';
import type { FixedWindowRateLimiter } from '../security/rate-limit';
import { compose, type Arrangement } from '../music/arrangement';
import { arrangementToMidi } from '../music/midi';
import {
  analyzeBuffer,
  masterBuffer,
  encodeWav,
  fadeEdges,
  type MasterTarget,
  type WavBitDepth,
} from '../music/dsp';
import { createLocalPlan, planMusic } from '../music/agent';
import { GENRES } from '../music/genres';
import { pcmFromWavBytes, isMusicPcmFailure } from '../music/pcm';
import { decodeAudioPayload, isTamvFailure } from '../tamv/engine';
import { getMusicProvider, getMusicProviderId } from '../music/providers';
import { isNotConfigured } from '../music/providers/errors';
import { createTask, getTask, setTaskStatus } from '../music/task-store';
import { musicStorageConfigured } from '../music/storage';
import {
  MUSIC_ENGINE_VERSION,
  MUSIC_ROUTES_VERSION,
  MUSIC_METHOD_IDS,
  MUSIC_PROMPT_MAX_LENGTH,
} from '../music/contract';
import type { GenerateMusicRequest, MusicProviderId } from '../music/types';

export interface MusicEvidenceEvent {
  readonly type: string;
  readonly methodId: string;
  readonly principal: string;
  readonly riskTier: 'LOW' | 'MEDIUM' | 'HIGH' | 'CRITICAL';
  readonly status: string;
  readonly detailId: string;
}

export interface MusicRouteDeps {
  readonly app: Application;
  readonly enforceRateLimit: (
    req: Request,
    res: Response,
    limiter: FixedWindowRateLimiter,
    bucket: string
  ) => boolean;
  readonly rateLimiter: FixedWindowRateLimiter;
  readonly authorizeAdmin: (req: Request, res: Response) => boolean;
  readonly recordEvidence: (event: MusicEvidenceEvent) => void;
}

function fail(res: Response, status: number, error: string, detail?: unknown): void {
  if (detail === undefined) {
    res.status(status).json({ success: false, error });
    return;
  }
  res.status(status).json({ success: false, error, detail });
}

function bodyOf(req: Request): Record<string, unknown> {
  return (req.body ?? {}) as Record<string, unknown>;
}

function promptFrom(body: Record<string, unknown>): string | null {
  const prompt = typeof body.prompt === 'string' ? body.prompt.trim() : '';
  return prompt.length > 0 ? prompt : null;
}

/** Decodifica base64/dataUrl WAV reutilizando el validador del runtime; mapea el motivo a MUSIC_. */
function audioBytesFrom(req: Request): { bytes: Uint8Array } | { code: string; message: string } {
  const body = bodyOf(req);
  const audio = (
    typeof body.audio === 'object' && body.audio !== null ? body.audio : body
  ) as Record<string, unknown>;
  const decoded = decodeAudioPayload({
    dataUrl: audio.dataUrl,
    base64: audio.base64 ?? audio.wavBase64,
    mimeType: audio.mimeType ?? audio.mime,
  });
  if (isTamvFailure(decoded)) {
    return { code: decoded.code.replace(/^TAMV_/, 'MUSIC_'), message: decoded.message };
  }
  return { bytes: decoded.bytes };
}

function arrangementSummary(arr: Arrangement) {
  return {
    title: arr.title,
    bpm: arr.bpm,
    key: arr.key,
    beatsPerBar: arr.beatsPerBar,
    totalBars: arr.totalBars,
    sections: arr.sections.map((s) => ({
      kind: s.kind,
      label: s.label,
      startBar: s.startBar,
      bars: s.bars,
    })),
    chords: arr.chords.map((c) => c.label),
    tracks: arr.tracks.map((t) => ({ name: t.name, voice: t.voice, noteCount: t.notes.length })),
    drumHits: arr.drums.length,
  };
}

const COMPRESSIONS = ['none', 'light', 'glue', 'aggressive'] as const;

function masterTargetFrom(
  body: Record<string, unknown>
): MasterTarget | { code: string; message: string } {
  const loudness = body.loudness === undefined ? -14 : Number(body.loudness);
  if (!Number.isFinite(loudness) || loudness < -40 || loudness > 0) {
    return { code: 'MUSIC_TARGET_INVALID', message: 'loudness debe estar entre -40 y 0 LUFS.' };
  }
  const width = body.width === undefined ? 1 : Number(body.width);
  if (!Number.isFinite(width) || width < 0 || width > 1.6) {
    return { code: 'MUSIC_TARGET_INVALID', message: 'width debe estar entre 0 y 1.6.' };
  }
  const saturation = body.saturation === undefined ? 0 : Number(body.saturation);
  if (!Number.isFinite(saturation) || saturation < 0 || saturation > 1) {
    return { code: 'MUSIC_TARGET_INVALID', message: 'saturation debe estar entre 0 y 1.' };
  }
  const compression = body.compression === undefined ? 'light' : body.compression;
  if (
    typeof compression !== 'string' ||
    !(COMPRESSIONS as readonly string[]).includes(compression)
  ) {
    return {
      code: 'MUSIC_TARGET_INVALID',
      message: `compression debe ser uno de ${COMPRESSIONS.join(', ')}.`,
    };
  }
  const eq = (value: unknown): number => (Number.isFinite(Number(value)) ? Number(value) : 0);
  return {
    loudness,
    width,
    saturation,
    compression: compression as MasterTarget['compression'],
    eqLow: eq(body.eqLow),
    eqMid: eq(body.eqMid),
    eqHigh: eq(body.eqHigh),
  };
}

export function registerMusicRoutes(deps: MusicRouteDeps): void {
  const { app } = deps;

  app.get('/api/v1/music/status', (_req, res) => {
    res.json({
      success: true,
      engineVersion: MUSIC_ENGINE_VERSION,
      routesVersion: MUSIC_ROUTES_VERSION,
      capabilities: {
        deterministicComposition: true,
        midiExport: true,
        lufsBs1770: true,
        truePeak: true,
        offlineMastering: true,
        externalGeneration: musicStorageConfigured(),
      },
      midiRendered: false,
      audioRendered: false,
      executionPerformed: false,
    });
  });

  app.get('/api/v1/music/genres', (_req, res) => {
    const genres = GENRES.map((g) => ({
      id: g.id,
      name: g.name,
      family: g.family,
      bpm: g.bpm,
      defaultBpm: g.defaultBpm,
      beatsPerBar: g.beatsPerBar,
      modes: g.modes,
      layers: g.layers.map((l) => l.role),
    }));
    res.json({
      success: true,
      count: genres.length,
      genres,
      authorizationPerformed: false,
      executionPerformed: false,
    });
  });

  app.post('/api/v1/music/plan', async (req, res) => {
    if (!deps.authorizeAdmin(req, res)) return;
    if (!deps.enforceRateLimit(req, res, deps.rateLimiter, 'music-plan')) return;
    const body = bodyOf(req);
    const prompt = promptFrom(body);
    if (prompt === null) return fail(res, 400, 'MUSIC_PROMPT_EMPTY');
    if (prompt.length > MUSIC_PROMPT_MAX_LENGTH) return fail(res, 413, 'MUSIC_PROMPT_TOO_LONG');
    const plan = await planMusic(prompt);
    deps.recordEvidence({
      type: 'MUSIC_PLAN',
      methodId: MUSIC_METHOD_IDS.plan,
      principal: 'music',
      riskTier: 'LOW',
      status: 'ADMITTED',
      detailId: plan.title,
    });
    res.json({
      success: true,
      plan,
      engine: plan.engine,
      authorizationPerformed: false,
      executionPerformed: false,
    });
  });

  app.post('/api/v1/music/compose', (req, res) => {
    if (!deps.authorizeAdmin(req, res)) return;
    if (!deps.enforceRateLimit(req, res, deps.rateLimiter, 'music-compose')) return;
    const body = bodyOf(req);
    const prompt = promptFrom(body);
    if (prompt === null) return fail(res, 400, 'MUSIC_PROMPT_EMPTY');
    if (prompt.length > MUSIC_PROMPT_MAX_LENGTH) return fail(res, 413, 'MUSIC_PROMPT_TOO_LONG');
    const defaults = createLocalPlan(prompt);
    const tempo = Number(body.tempo);
    const bpm = Number.isInteger(tempo) && tempo >= 50 && tempo <= 180 ? tempo : defaults.tempo;
    const key =
      typeof body.key === 'string' && /^[A-G](?:#|b)?\s*(?:major|minor)$/i.test(body.key)
        ? body.key
        : defaults.key;
    const arr = compose({ prompt, bpm, key, seed: prompt });
    const midi = arrangementToMidi(arr);
    deps.recordEvidence({
      type: 'MUSIC_COMPOSE',
      methodId: MUSIC_METHOD_IDS.compose,
      principal: 'music',
      riskTier: 'LOW',
      status: 'ADMITTED',
      detailId: arr.title,
    });
    res.json({
      success: true,
      arrangement: arrangementSummary(arr),
      midiBase64: Buffer.from(midi).toString('base64'),
      midiBytes: midi.length,
      midiRendered: true,
      authorizationPerformed: false,
      executionPerformed: false,
    });
  });

  app.post('/api/v1/music/analyze', (req, res) => {
    if (!deps.authorizeAdmin(req, res)) return;
    if (!deps.enforceRateLimit(req, res, deps.rateLimiter, 'music-analyze')) return;
    const payload = audioBytesFrom(req);
    if ('code' in payload) return fail(res, 400, payload.code, payload.message);
    const pcm = pcmFromWavBytes(payload.bytes);
    if (isMusicPcmFailure(pcm)) return fail(res, 400, pcm.code, pcm.message);
    const analysis = analyzeBuffer(pcm);
    deps.recordEvidence({
      type: 'MUSIC_ANALYSIS',
      methodId: MUSIC_METHOD_IDS.analyze,
      principal: 'music',
      riskTier: 'LOW',
      status: 'ADMITTED',
      detailId: `lufs_${analysis.lufsIntegrated}`,
    });
    res.json({
      success: true,
      analysis,
      authorizationPerformed: false,
      executionPerformed: false,
    });
  });

  app.post('/api/v1/music/master', (req, res) => {
    if (!deps.authorizeAdmin(req, res)) return;
    if (!deps.enforceRateLimit(req, res, deps.rateLimiter, 'music-master')) return;
    const body = bodyOf(req);
    const payload = audioBytesFrom(req);
    if ('code' in payload) return fail(res, 400, payload.code, payload.message);
    const pcm = pcmFromWavBytes(payload.bytes);
    if (isMusicPcmFailure(pcm)) return fail(res, 400, pcm.code, pcm.message);
    const target = masterTargetFrom(body);
    if ('code' in target) return fail(res, 400, target.code, target.message);
    const bitDepthRaw = body.bitDepth === undefined ? 16 : Number(body.bitDepth);
    if (bitDepthRaw !== 16 && bitDepthRaw !== 24 && bitDepthRaw !== 32) {
      return fail(res, 400, 'MUSIC_BITDEPTH_INVALID', 'bitDepth debe ser 16, 24 o 32.');
    }
    const bitDepth = bitDepthRaw as WavBitDepth;
    const result = masterBuffer(pcm, target);
    fadeEdges(result.buffer.data, result.buffer.sampleRate);
    const wav = encodeWav(result.buffer.data, result.buffer.sampleRate, bitDepth);
    deps.recordEvidence({
      type: 'MUSIC_MASTER',
      methodId: MUSIC_METHOD_IDS.master,
      principal: 'music',
      riskTier: 'MEDIUM',
      status: 'RENDERED_NOT_EXECUTED',
      detailId: `master_${result.after.lufsIntegrated}`,
    });
    res.json({
      success: true,
      appliedGainDb: result.appliedGainDb,
      before: result.before,
      after: result.after,
      wavBase64: Buffer.from(wav).toString('base64'),
      wavBytes: wav.byteLength,
      bitDepth,
      audioRendered: true,
      authorizationPerformed: false,
      executionPerformed: false,
    });
  });

  app.post('/api/v1/music/generate', async (req, res) => {
    if (!deps.authorizeAdmin(req, res)) return;
    if (!deps.enforceRateLimit(req, res, deps.rateLimiter, 'music-generate')) return;
    const body = bodyOf(req);
    const prompt = promptFrom(body);
    if (prompt === null) return fail(res, 400, 'MUSIC_PROMPT_EMPTY');
    if (prompt.length > MUSIC_PROMPT_MAX_LENGTH) return fail(res, 413, 'MUSIC_PROMPT_TOO_LONG');
    const request: GenerateMusicRequest = {
      prompt,
      lyrics: typeof body.lyrics === 'string' ? body.lyrics : undefined,
      instrumental: body.instrumental === true,
      duration: Number.isFinite(Number(body.duration)) ? Number(body.duration) : undefined,
      title: typeof body.title === 'string' ? body.title : undefined,
      genre: typeof body.genre === 'string' ? body.genre : undefined,
      callbackUrl: typeof body.callbackUrl === 'string' ? body.callbackUrl : undefined,
    };
    let providerId: MusicProviderId;
    try {
      providerId = getMusicProviderId();
    } catch (error) {
      return fail(
        res,
        503,
        'MUSIC_PROVIDER_NOT_CONFIGURED',
        error instanceof Error ? error.message : String(error)
      );
    }
    try {
      const provider = getMusicProvider();
      const result = await provider.generate(request);
      createTask({
        taskId: result.taskId,
        provider: result.provider,
        model: result.model,
        request,
      });
      const updated = setTaskStatus(result.taskId, result.status ?? 'queued', {
        model: result.model,
        audioUrl: result.audioUrl,
      });
      deps.recordEvidence({
        type: 'MUSIC_GENERATE',
        methodId: MUSIC_METHOD_IDS.generate,
        principal: 'music',
        riskTier: 'MEDIUM',
        status: 'DISPATCHED_TO_PROVIDER',
        detailId: result.taskId,
      });
      res.json({
        success: true,
        taskId: result.taskId,
        provider: result.provider,
        model: result.model,
        status: updated?.status ?? result.status ?? 'queued',
        audioUrl: result.audioUrl,
        authorizationPerformed: false,
        executionPerformed: false,
      });
    } catch (error) {
      if (isNotConfigured(error)) {
        return fail(
          res,
          503,
          'MUSIC_PROVIDER_NOT_CONFIGURED',
          error instanceof Error ? error.message : String(error)
        );
      }
      return fail(
        res,
        502,
        'MUSIC_PROVIDER_FAILED',
        error instanceof Error ? error.message : String(error)
      );
    }
  });

  app.get('/api/v1/music/tasks/:taskId', (req, res) => {
    const task = getTask(req.params.taskId ?? '');
    if (task === undefined) return fail(res, 404, 'MUSIC_TASK_NOT_FOUND');
    res.json({ success: true, task, executionPerformed: false });
  });
}
