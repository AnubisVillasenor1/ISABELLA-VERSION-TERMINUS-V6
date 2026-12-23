import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

/**
 * state: draft | engine-generated.
 * Los grupos de rutas aceptan `authorizeAdmin` como OPCIONAL (abierto en desarrollo). Para que una
 * futura omisión no deje una superficie abierta en producción, TODO registro en server.ts debe
 * cablear explícitamente una compuerta de autorización o declararse como superficie pública.
 */
const server = readFileSync(new URL('../../src/server.ts', import.meta.url), 'utf8');

function registerBlocks(source: string): { name: string; body: string }[] {
  const out: { name: string; body: string }[] = [];
  const re = /\b(register[A-Za-z]+Routes)\(\{/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(source)) !== null) {
    let depth = 1;
    let i = re.lastIndex;
    while (i < source.length && depth > 0) {
      const c = source[i];
      if (c === '{') depth += 1;
      else if (c === '}') depth -= 1;
      i += 1;
    }
    out.push({ name: m[1] ?? '', body: source.slice(re.lastIndex, i) });
  }
  return out;
}

describe('route group gate wiring', () => {
  const blocks = registerBlocks(server);
  it('finds the registered route groups', () => {
    expect(blocks.length).toBeGreaterThanOrEqual(15);
  });
  it('every route group wires an explicit authorization gate or declares a public surface', () => {
    const AUTH_GATE = /\bauthorizeAdmin\b|\bauthorizeApiToken\b|\bisAdminAuthorized\b/;
    const EXPLICIT_PUBLIC =
      /\bpublicSurface:\s*(?:"read-only-html-and-chat"|"deterministic-nonexecuting-planner"|\bPLATFORM_PUBLIC_SURFACE\b|\bSKILL_CATALOG_PUBLIC_SURFACE\b|\bGIFT_CATALOG_PUBLIC_SURFACE\b|\bSOCIAL_WALL_PUBLIC_SURFACE\b)/;
    const ungated = blocks
      .filter((b) => !AUTH_GATE.test(b.body) && !EXPLICIT_PUBLIC.test(b.body))
      .map((b) => b.name);
    expect(ungated).toEqual([]);
  });

  it('every route module that registers HTTP routes is imported and called from src/server.ts', () => {
    const routesDir = fileURLToPath(new URL('../../src/routes/', import.meta.url));
    const modules = readdirSync(routesDir).filter((entry) => entry.endsWith('.ts'));
    const unwired: string[] = [];
    for (const file of modules) {
      const source = readFileSync(path.join(routesDir, file), 'utf8');
      if (!/\b(app|router)\.(get|post|put|patch|delete)\(/.test(source)) continue;
      const moduleName = file.slice(0, -3);
      const imported = new RegExp(`from ['"][^'"]*/routes/${moduleName}['"]`).test(server);
      const registrations = [
        ...source.matchAll(/export function (register[A-Za-z0-9_]+Routes)\s*\(/g),
      ];
      if (!imported || registrations.length === 0) {
        unwired.push(`${file}: missing import or register export`);
        continue;
      }
      for (const match of registrations) {
        const fn = match[1] ?? '';
        if (!new RegExp(`\\b${fn}\\s*\\(`).test(server)) {
          unwired.push(`${file}: ${fn} is never called by src/server.ts`);
        }
      }
    }
    expect(unwired).toEqual([]);
  });
});
