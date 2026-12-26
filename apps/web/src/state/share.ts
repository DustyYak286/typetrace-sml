/**
 * Share links: the code, the declaration and the step live in the URL hash,
 * compressed, e.g. `#code=<lz-string>&dec=2&step=5`. Nothing is sent to a
 * server; the link itself carries the program.
 */
// Default import: lz-string is CommonJS, and Node (the e2e tests) only sees its default export.
import LZString from 'lz-string';

export interface ShareState {
  readonly source: string;
  /** Index of the declaration in the navigator (0-based). */
  readonly dec: number;
  /** Trace line (1-based). */
  readonly step: number;
}

export function encodeShare(state: ShareState): string {
  const params = new URLSearchParams();
  params.set('code', LZString.compressToEncodedURIComponent(state.source));
  if (state.dec > 0) params.set('dec', String(state.dec));
  if (state.step > 1) params.set('step', String(state.step));
  // URLSearchParams would escape the already URI-safe alphabet; keep it readable.
  return `#${[...params].map(([k, v]) => `${k}=${v}`).join('&')}`;
}

function nat(text: string | null, fallback: number, min: number): number {
  if (text === null || !/^\d{1,6}$/.test(text)) return fallback;
  return Math.max(min, Number(text));
}

/** Reads a hash written by `encodeShare`; null if it carries no (valid) code. */
export function decodeShare(hash: string): ShareState | null {
  const raw = hash.startsWith('#') ? hash.slice(1) : hash;
  if (!raw) return null;
  const params = new Map<string, string>();
  for (const part of raw.split('&')) {
    const eq = part.indexOf('=');
    if (eq > 0) params.set(part.slice(0, eq), part.slice(eq + 1));
  }
  const code = params.get('code');
  if (!code) return null;
  let source: string | null = null;
  try {
    source = LZString.decompressFromEncodedURIComponent(code);
  } catch {
    source = null;
  }
  if (source === null || source === undefined) return null;
  return {
    source,
    dec: nat(params.get('dec') ?? null, 0, 0),
    step: nat(params.get('step') ?? null, 1, 1),
  };
}

/**
 * What following a link (a `hashchange`) should do: load its code when the
 * editor holds something else (`source` is null when it already holds that
 * code), and go to its declaration and step either way. Null if the hash is
 * not a valid link.
 */
export function followShare(
  hash: string,
  current: string,
): { source: string | null; dec: number; step: number } | null {
  const s = decodeShare(hash);
  if (!s) return null;
  return { source: s.source === current ? null : s.source, dec: s.dec, step: s.step };
}
