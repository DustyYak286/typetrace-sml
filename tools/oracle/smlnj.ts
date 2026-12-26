/**
 * The SML/NJ oracle: runs a program through SML/NJ and records what the REPL
 * says about each top-level declaration. The differential tests compare the
 * engine against these records.
 */
import { spawn, spawnSync } from 'node:child_process';
import { mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { normalizeTypeString } from '../../packages/engine/src/types/term.js';
import { positionedChunk, smlStringLiteral, splitTopLevel } from './chunk.js';

export interface OracleBinding {
  /** Index of the chunk (top-level declaration group) that produced it. */
  readonly chunk: number;
  readonly name: string;
  /** The type exactly as SML/NJ printed it. */
  readonly type: string;
  /** Canonical form (type variables renamed in order of appearance) used for comparison. */
  readonly normalized: string;
}

export interface OracleMessage {
  readonly chunk: number;
  readonly severity: 'error' | 'warning';
  /** 1-based, from SML/NJ's "L.C-L.C" (end may equal start). */
  readonly line: number;
  readonly column: number;
  readonly endLine: number;
  readonly endColumn: number;
  /** First line of the message, e.g. "operator and operand don't agree [overload conflict]". */
  readonly headline: string;
  /** All lines of the message, including the indented details. */
  readonly text: string;
}

export interface OracleChunk {
  /** Offset of the chunk in the source file. */
  readonly offset: number;
  readonly ok: boolean;
  /**
   * When the chunk failed: the exception SML/NJ raised. Compile errors give a
   * normal error name; anything else (e.g. "Match" with no error message) is an
   * SML/NJ internal failure and the harness skips that chunk.
   */
  readonly failure: string | null;
  /** Non-value output lines: datatype/type/exception/structure/signature/functor, verbatim. */
  readonly declarations: readonly string[];
}

export interface OracleResult {
  /** The SML/NJ release that produced the result, e.g. "110.99.3". */
  readonly smlnjVersion: string;
  readonly bindings: readonly OracleBinding[];
  readonly messages: readonly OracleMessage[];
  readonly chunks: readonly OracleChunk[];
}

/**
 * Each chunk is written to its own file and loaded with `use` inside a
 * handler, so a failing chunk cannot stop the rest. (`use` exists in every
 * SML/NJ release; the compiler's `Backend` structure, used before, is not
 * visible in 110.99.3.) Settings that might not exist in some release are
 * loaded the same way, so they cannot break the driver either.
 */
const PRELUDE = [
  'val _ = Control.Print.printDepth := 100;',
  'val _ = Control.Print.printLength := 1000;',
  'val _ = Control.Print.stringDepth := 1000;',
  'fun tt_use f = (use f; print "\\n@@TT-OK@@\\n")',
  '  handle e => print ("\\n@@TT-FAILED " ^ exnName e ^ "@@\\n");',
  // The markers between chunks go through a function defined here, so they
  // still print when the program rebinds print (MLton's benchmarks start
  // with `fun print _ = ()`).
  'fun tt_mark () = print "\\n@@TT-CHUNK@@\\n";',
].join('\n');

/** Optional settings, each loaded with tt_use (see PRELUDE). */
const SETTINGS = ['val _ = Control.Print.linewidth := 100000;'];

const MARK = '@@TT-CHUNK@@';

/**
 * The SML/NJ executable. `SMLNJ_BIN` selects another installation, e.g. the
 * 110.99.3 in CI next to Ubuntu's 110.79 (see docs/ORACLE-QUIRKS.md).
 */
export function smlnjBin(): string {
  return process.env.SMLNJ_BIN || 'sml';
}

export function smlnjAvailable(): boolean {
  const r = spawnSync(smlnjBin(), ['@SMLversion'], { encoding: 'utf8' });
  return r.status === 0;
}

/** The release number, e.g. "110.99.3" (`sml @SMLversion` prints "sml 110.99.3"). */
export function smlnjVersion(): string {
  const r = spawnSync(smlnjBin(), ['@SMLversion'], { encoding: 'utf8' });
  const out = (r.stdout || '').trim();
  return /(\d+(?:\.\d+)+)/.exec(out)?.[1] ?? out;
}

/**
 * What happened to one chunk:
 *  - ok: it compiled and ran;
 *  - error: SML/NJ reported a compile error (syntax, type, unbound name, ...);
 *  - runtime: it compiled, but evaluating it raised an exception, so SML/NJ
 *    printed no bindings for it (e.g. `val x = 3 div 0`);
 *  - crash: the compiler itself failed without an error message (110.79 has
 *    such bugs, and 110.99.3's code generator fails on some functions that
 *    never return); the differential harness skips these chunks.
 */
export type ChunkStatus = 'ok' | 'error' | 'runtime' | 'crash';

export function chunkStatus(r: OracleResult, chunk: number): ChunkStatus {
  // 110.79's `use` raises after a compile error; 110.99.3's returns normally,
  // so errors are recognised by their messages, not by `failure`.
  if (r.messages.some((m) => m.chunk === chunk && m.severity === 'error' && m.line > 0))
    return 'error';
  const failure = r.chunks[chunk]?.failure ?? null;
  if (failure === null) return 'ok';
  // 110.79 wraps whatever the program raised in ExnDuringExecution, so any
  // other exception came from the compiler (e.g. its own Match).
  if (failure === 'ExnDuringExecution') return 'runtime';
  if (r.smlnjVersion.startsWith('110.79')) return 'crash';
  // 110.99.3 lets the program's exception through (Div, Bind, Fail, its own
  // exceptions, ...). The compiler fails with Error (a code generator
  // failure) or Compile (an error it gave no message for).
  return failure === 'Error' || failure === 'Compile' ? 'crash' : 'runtime';
}

/**
 * Write the program's chunks (and the optional settings) as files in `dir`
 * and build the driver fed to SML/NJ on stdin. Each chunk file is padded so
 * SML/NJ reports positions of the original program, plus one leading blank
 * line: SML/NJ reports columns on a file's first line one too high, so no
 * code goes there and runSmlnj subtracts the extra line.
 */
export function buildDriver(src: string, dir: string): { driver: string; offsets: number[] } {
  const chunks = splitTopLevel(src);
  const lines = [PRELUDE];
  SETTINGS.forEach((setting, k) => {
    const file = join(dir, `setting${k}.sml`);
    writeFileSync(file, setting + '\n');
    lines.push(`val _ = tt_use ${smlStringLiteral(file)};`);
  });
  chunks.forEach((ch, k) => {
    const file = join(dir, `chunk${k}.sml`);
    writeFileSync(file, '\n' + positionedChunk(src, ch) + '\n;\n');
    lines.push('val _ = tt_mark ();');
    lines.push(`val _ = tt_use ${smlStringLiteral(file)};`);
  });
  lines.push('val _ = tt_mark ();');
  return { driver: lines.join('\n') + '\n', offsets: chunks.map((c) => c.offset) };
}

/** The `.cm` folders under `dir`, where CM keeps the files it compiles. */
function cmFolders(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true })
    .filter((e) => e.isDirectory())
    .flatMap((e) => (e.name === '.cm' ? [join(dir, e.name)] : cmFolders(join(dir, e.name))));
}

/**
 * Run a program through SML/NJ. `cwd` is where relative paths in the program
 * resolve, e.g. `CM.make "lib/queue.cm"`; the CLI passes the
 * program's own folder. CM.make leaves compiled files in a `.cm` folder next to
 * the library's sources; the ones this run created are removed afterwards, so
 * the corpus holds only programs.
 */
export function runSmlnj(src: string, options: RunOptions = {}): OracleResult {
  const run = startRun(src, options);
  try {
    const r = spawnSync(smlnjBin(), [], {
      cwd: options.cwd,
      input: run.driver,
      encoding: 'utf8',
      timeout: options.timeoutMs ?? 60_000,
      maxBuffer: 64 * 1024 * 1024,
    });
    if (r.error) throw r.error;
    return run.result(r.stdout + (r.stderr ?? ''), smlnjVersion());
  } finally {
    run.cleanup();
  }
}

/**
 * runSmlnj without blocking, so several programs can run at once (the
 * external corpus has hundreds). Rejects when SML/NJ runs past the timeout.
 */
export function runSmlnjAsync(
  src: string,
  options: RunOptions & { readonly version?: string } = {},
): Promise<OracleResult> {
  const run = startRun(src, options);
  const version = options.version ?? smlnjVersion();
  return new Promise<OracleResult>((resolve, reject) => {
    const child = spawn(smlnjBin(), [], { cwd: options.cwd });
    // SIGKILL: SML/NJ handles SIGTERM itself and exits as if the input had ended.
    const ms = options.timeoutMs ?? 60_000;
    let timedOut = false;
    const timer = setTimeout(() => {
      timedOut = true;
      child.kill('SIGKILL');
    }, ms);
    let out = '';
    child.stdout.setEncoding('utf8').on('data', (d: string) => (out += d));
    child.stderr.setEncoding('utf8').on('data', (d: string) => (out += d));
    child.on('error', reject);
    child.on('close', (_code, signal) => {
      clearTimeout(timer);
      if (timedOut) reject(new Error(`SML/NJ did not finish within ${ms / 1000} s`));
      else if (signal !== null) reject(new Error(`SML/NJ was stopped (${signal})`));
      else {
        try {
          resolve(run.result(out, version));
        } catch (e) {
          reject(e instanceof Error ? e : new Error(String(e)));
        }
      }
    });
    child.stdin.end(run.driver);
  }).finally(() => run.cleanup());
}

export interface RunOptions {
  readonly cwd?: string;
  readonly timeoutMs?: number;
}

/** The driver for a run, how to read its output, and how to clean up after it. */
function startRun(src: string, options: RunOptions) {
  const dir = mkdtempSync(join(tmpdir(), 'tt-oracle-'));
  const cm = options.cwd !== undefined && /\bCM\.make\b/.test(src) ? options.cwd : undefined;
  const before = new Set(cm === undefined ? [] : cmFolders(cm));
  const cleanup = () => {
    rmSync(dir, { recursive: true, force: true });
    if (cm !== undefined)
      for (const made of cmFolders(cm))
        if (!before.has(made)) rmSync(made, { recursive: true, force: true });
  };
  let built: { driver: string; offsets: number[] };
  try {
    built = buildDriver(src, dir);
  } catch (e) {
    cleanup();
    throw e;
  }
  const { driver, offsets } = built;
  const result = (out: string, version: string): OracleResult => {
    const parsed = parseOutput(out, offsets, version);
    // Undo the blank first line of every chunk file (see buildDriver).
    const up = (line: number) => (line > 0 ? line - 1 : line);
    return {
      ...parsed,
      messages: parsed.messages.map((m) => ({ ...m, line: up(m.line), endLine: up(m.endLine) })),
    };
  };
  return { driver, result, cleanup };
}

/** Parse the REPL output of a driver run. Exported for tests. */
export function parseOutput(
  out: string,
  offsets: readonly number[],
  version: string,
): OracleResult {
  const sections = out.split(`\n${MARK}\n`);
  // sections[0] is the banner and prelude; sections[1..n] are chunks; the last is trailing junk.
  // Every chunk ends with an OK or FAILED marker; if one is missing, the driver
  // itself broke (e.g. an SML/NJ release without something the prelude uses),
  // and recording empty results would hide that.
  const broken = offsets.findIndex(
    (_o, k) => !/@@TT-(OK|FAILED \S*)@@/.test(sections[k + 1] ?? ''),
  );
  if (broken >= 0)
    throw new Error(
      `SML/NJ ${version}: the oracle driver failed at chunk ${broken}. Output:\n` +
        out.slice(0, 4000),
    );
  const bindings: OracleBinding[] = [];
  const messages: OracleMessage[] = [];
  const chunks: OracleChunk[] = [];

  for (let k = 0; k < offsets.length; k++) {
    const body = sections[k + 1] ?? '';
    const ok = body.includes('@@TT-OK@@');
    const failure = /@@TT-FAILED (\S*)@@/.exec(body)?.[1] ?? null;
    const lines = body
      .split('\n')
      .map((l) => l.replace(/^(?:[-=] )+/, ''))
      .filter((l) => l !== '' && !l.startsWith('@@TT-') && !/^\[.*\]$/.test(l));
    const declarations: string[] = [];

    for (let i = 0; i < lines.length; i++) {
      const line = lines[i] as string;
      const msg =
        /^(?:<instream>|stdIn|\/\S*?\.sml):(\d+)\.(\d+)(?:-(\d+)\.(\d+))? (Error|Warning): ?(.*)$/.exec(
          line,
        );
      if (msg) {
        const detail = [msg[6] ?? ''];
        while (i + 1 < lines.length && /^\s/.test(lines[i + 1] as string))
          detail.push(lines[++i] as string);
        messages.push({
          chunk: k,
          severity: msg[5] === 'Error' ? 'error' : 'warning',
          line: Number(msg[1]),
          column: Number(msg[2]),
          endLine: Number(msg[3] ?? msg[1]),
          endColumn: Number(msg[4] ?? msg[2]),
          headline: (msg[6] ?? '').trim() || (detail[1] ?? '').trim(),
          text: detail.join('\n'),
        });
        continue;
      }
      if (line.startsWith('unexpected exception')) {
        // An internal SML/NJ failure (110.79 has a few). Recorded so the harness can skip the chunk.
        let text = line;
        while (i + 1 < lines.length && /^\s/.test(lines[i + 1] as string))
          text += '\n' + lines[++i];
        messages.push({
          chunk: k,
          severity: 'error',
          line: 0,
          column: 0,
          endLine: 0,
          endColumn: 0,
          headline: 'SML/NJ internal error: ' + line,
          text,
        });
        continue;
      }
      const val = /^val (\S+) = (.*)$/.exec(line) ?? /^val (\S+) : (.*)$/.exec(line);
      if (val) {
        const name = val[1] as string;
        const rest = val[2] as string;
        const type = line.startsWith(`val ${name} : `)
          ? rest
          : rest.slice(rest.lastIndexOf(' : ') + 3);
        let normalized: string;
        try {
          normalized = normalizeTypeString(type);
        } catch {
          normalized = type;
        }
        bindings.push({ chunk: k, name, type, normalized });
        continue;
      }
      // Multi-line declarations (structure/signature bodies) are kept verbatim with their indented
      // lines and the `end` lines at the margin that close them (`end`, `end) : sig`).
      let block = line;
      while (i + 1 < lines.length && /^(\s|end\b)/.test(lines[i + 1] as string))
        block += '\n' + lines[++i];
      declarations.push(block);
    }
    chunks.push({ offset: offsets[k] as number, ok, failure, declarations });
  }
  return { smlnjVersion: version, bindings, messages, chunks };
}
