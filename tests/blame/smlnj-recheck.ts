/**
 * A Recheck backed by SML/NJ, for tests and for measuring blame before (and
 * independently of) the engine's own checker. Many programs are checked in
 * one SML/NJ process: each is written to a file as the body of
 * `functor TTV () = struct ... end` (type checked but never run, so loops
 * cannot hang it, and the programs cannot see each other's names) and loaded
 * with `use`, which every SML/NJ release has.
 */
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { SourceFile, type Span } from '../../packages/engine/src/contracts/span.js';
import type { Recheck, RecheckResult } from '../../packages/engine/src/explain/recheck.js';
import { smlStringLiteral } from '../../tools/oracle/chunk.js';
import { smlnjBin } from '../../tools/oracle/smlnj.js';

const PRELUDE = [
  'val _ = Control.Print.printDepth := 100;',
  'fun tt_use f = (use f; print "\\n@@TT-OK@@\\n")',
  '  handle e => print ("\\n@@TT-FAILED " ^ exnName e ^ "@@\\n");',
].join('\n');

const MARK = '@@TT-VARIANT@@';

export interface SmlnjMessage {
  readonly severity: 'error' | 'warning';
  readonly span: Span;
  readonly text: string;
}

/** Run each program through SML/NJ; returns the messages per program (positions in that program). */
export function smlnjMessages(sources: readonly string[], batch = 150): SmlnjMessage[][] {
  const out: SmlnjMessage[][] = [];
  for (let i = 0; i < sources.length; i += batch)
    out.push(...runBatch(sources.slice(i, i + batch)));
  return out;
}

function runBatch(sources: readonly string[]): SmlnjMessage[][] {
  const dir = mkdtempSync(join(tmpdir(), 'tt-recheck-'));
  try {
    const lines = [PRELUDE];
    sources.forEach((src, k) => {
      const file = join(dir, `v${k}.sml`);
      writeFileSync(file, `functor TTV () = struct\n${src}\nend\n;\n`);
      lines.push(`val _ = print "\\n${MARK}\\n";`);
      lines.push(`val _ = tt_use ${smlStringLiteral(file)};`);
    });
    lines.push(`val _ = print "\\n${MARK}\\n";`);
    const r = spawnSync(smlnjBin(), [], {
      input: lines.join('\n') + '\n',
      encoding: 'utf8',
      maxBuffer: 256 * 1024 * 1024,
      timeout: 300_000,
    });
    if (r.error) throw r.error;
    const out = r.stdout + (r.stderr ?? '');
    const sections = out.split(`\n${MARK}\n`);
    // Every program ends with an OK or FAILED marker; without one the driver itself broke,
    // and treating that as "no errors" would make every edit look like a fix.
    sources.forEach((_s, k) => {
      if (!/@@TT-(OK|FAILED \S*)@@/.test(sections[k + 1] ?? ''))
        throw new Error(`SML/NJ recheck driver failed at program ${k}:\n${out.slice(0, 3000)}`);
    });
    return sources.map((src, k) => parseSection(sections[k + 1] ?? '', src));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

function parseSection(body: string, src: string): SmlnjMessage[] {
  const file = new SourceFile(src);
  const out: SmlnjMessage[] = [];
  const lines = body.split('\n');
  for (let i = 0; i < lines.length; i++) {
    const line = (lines[i] ?? '').replace(/^(?:[-=] )+/, '');
    const m =
      /^(?:<instream>|stdIn|\/\S*?\.sml):(\d+)\.(\d+)(?:-(\d+)\.(\d+))? (Error|Warning): ?(.*)$/.exec(
        line,
      );
    if (m) {
      const text = [m[6] ?? ''];
      while (i + 1 < lines.length && /^\s/.test(lines[i + 1] ?? '')) text.push(lines[++i] ?? '');
      // Line 1 of the file is the functor header.
      const l1 = Math.max(1, Number(m[1]) - 1);
      const l2 = Math.max(1, Number(m[3] ?? m[1]) - 1);
      const start = file.offsetOf({ line: l1, column: Number(m[2]) });
      const end = Math.max(start, file.offsetOf({ line: l2, column: Number(m[4] ?? m[2]) }));
      out.push({
        severity: m[5] === 'Error' ? 'error' : 'warning',
        span: { start, end },
        text: text.join('\n'),
      });
    } else if (/@@TT-FAILED (\S*)@@/.test(line) && !out.some((x) => x.severity === 'error')) {
      // Failed without a positioned message (an internal compiler error): count it as an error.
      const exn = /@@TT-FAILED (\S*)@@/.exec(line)?.[1];
      if (exn !== 'Error' && exn !== 'ExnDuringExecution')
        out.push({ severity: 'error', span: { start: 0, end: 0 }, text: line });
    }
  }
  return out;
}

export function smlnjRecheck(): Recheck {
  return {
    checkAll(sources: readonly string[]): RecheckResult[] {
      return smlnjMessages(sources).map((ms) => ({
        errors: ms.filter((m) => m.severity === 'error').map((m) => m.span),
      }));
    },
  };
}
