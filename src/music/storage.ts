// state: draft | engine-generated — almacenamiento de audio de proveedores externos.
// Copyright (c) 2026 TAMV ONLINE ENTERPRISE — Edwin Oswaldo Castillo Trejo (Anubis Villaseñor).
//
// El proveedor síncrono (Hugging Face) devuelve bytes WAV que hay que persistir para
// entregar una URL firmada. Se usa el mismo patrón que src/atlas/hcu-store.ts: cliente
// de servicio con SUPABASE_URL + SUPABASE_SERVICE_ROLE_KEY. Sin credenciales no se
// inventa una URL: se lanza y la ruta responde 503 (fail-closed).
import { createClient } from '@supabase/supabase-js';

export const MUSIC_AUDIO_BUCKET = 'song-audio';

export function musicStorageConfigured(): boolean {
  return Boolean(process.env.SUPABASE_URL?.trim() && process.env.SUPABASE_SERVICE_ROLE_KEY?.trim());
}

/** Sube el WAV del proveedor y devuelve una URL firmada (1 h). Lanza si no hay storage. */
export async function uploadProviderAudio(taskId: string, bytes: Uint8Array): Promise<string> {
  const url = process.env.SUPABASE_URL?.trim();
  const serviceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY?.trim();
  if (!url || !serviceRoleKey) {
    throw new Error('Supabase no está configurado para guardar el audio del proveedor.');
  }
  const client = createClient(url, serviceRoleKey, { auth: { persistSession: false } });
  const path = `provider/${taskId}.wav`;
  const { error: uploadError } = await client.storage.from(MUSIC_AUDIO_BUCKET).upload(path, bytes, {
    contentType: 'audio/wav',
    upsert: true,
  });
  if (uploadError)
    throw new Error(`No se pudo guardar el audio del proveedor: ${uploadError.message}`);
  const { data: signed } = await client.storage
    .from(MUSIC_AUDIO_BUCKET)
    .createSignedUrl(path, 3600);
  if (!signed?.signedUrl) throw new Error('No se pudo firmar el audio del proveedor.');
  return signed.signedUrl;
}
