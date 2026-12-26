/**
 * Semantic differences between two oracle results for the same program, e.g.
 * a committed snapshot (SML/NJ 110.99.3) and a fresh run of another release
 * (Ubuntu's 110.79). Used by `pnpm oracle diff` to keep docs/ORACLE-QUIRKS.md
 * honest and to tell local 110.79 runs apart from real changes.
 *
 * Only what the differential tests rely on is compared: which chunks fail and
 * how, the bindings with their types (up to renaming of type variables), and
 * the position and headline of each error and warning. Message details and
 * the exact wording of declarations are reported separately as "cosmetic".
 */
import { chunkStatus, type OracleMessage, type OracleResult } from './smlnj.js';

export interface OracleDifference {
  readonly chunk: number;
  /** "semantic" differences can change a differential test result; "cosmetic" ones cannot. */
  readonly level: 'semantic' | 'cosmetic';
  readonly what: string;
}

const msgKey = (m: OracleMessage) =>
  `${m.severity} ${m.line}.${m.column}-${m.endLine}.${m.endColumn}`;
const showMsg = (m: OracleMessage) => `${msgKey(m)} ${m.headline}`;

export function diffOracleResults(
  expected: OracleResult,
  actual: OracleResult,
  labels: readonly [string, string] = ['snapshot', 'fresh'],
): OracleDifference[] {
  const [l1, l2] = labels;
  const out: OracleDifference[] = [];
  if (expected.chunks.length !== actual.chunks.length) {
    out.push({
      chunk: -1,
      level: 'semantic',
      what: `chunk count: ${l1} ${expected.chunks.length}, ${l2} ${actual.chunks.length}`,
    });
    return out;
  }
  for (let k = 0; k < expected.chunks.length; k++) {
    const s1 = chunkStatus(expected, k);
    const s2 = chunkStatus(actual, k);
    if (s1 !== s2)
      out.push({ chunk: k, level: 'semantic', what: `status: ${l1} ${s1}, ${l2} ${s2}` });

    const b1 = expected.bindings.filter((b) => b.chunk === k);
    const b2 = actual.bindings.filter((b) => b.chunk === k);
    const show = (bs: typeof b1) => bs.map((b) => `${b.name} : ${b.type}`).join('; ') || '(none)';
    if (
      b1.length !== b2.length ||
      b1.some((b, i) => b.name !== b2[i]?.name || b.normalized !== b2[i]?.normalized)
    ) {
      out.push({
        chunk: k,
        level: 'semantic',
        what: `bindings: ${l1} ${show(b1)}; ${l2} ${show(b2)}`,
      });
    } else if (b1.some((b, i) => b.type !== b2[i]?.type)) {
      out.push({
        chunk: k,
        level: 'cosmetic',
        what: `printed types: ${l1} ${show(b1)}; ${l2} ${show(b2)}`,
      });
    }

    const m1 = expected.messages.filter((m) => m.chunk === k);
    const m2 = actual.messages.filter((m) => m.chunk === k);
    // A message at the same place with other wording ("don't agree" in 110.79,
    // "do not agree" in 110.99.3) is cosmetic; a moved, added or lost one is not.
    const k1 = m1.map(msgKey);
    const k2 = m2.map(msgKey);
    for (const m of m1.filter((x) => !k2.includes(msgKey(x))))
      out.push({ chunk: k, level: 'semantic', what: `only in ${l1}: ${showMsg(m)}` });
    for (const m of m2.filter((x) => !k1.includes(msgKey(x))))
      out.push({ chunk: k, level: 'semantic', what: `only in ${l2}: ${showMsg(m)}` });
    for (const m of m1) {
      const other = m2.find((x) => msgKey(x) === msgKey(m));
      if (other && other.headline !== m.headline)
        out.push({
          chunk: k,
          level: 'cosmetic',
          what: `wording at ${msgKey(m)}: ${l1} "${m.headline}"; ${l2} "${other.headline}"`,
        });
      else if (other && other.text !== m.text)
        out.push({ chunk: k, level: 'cosmetic', what: `details at ${msgKey(m)} differ` });
    }

    const d1 = expected.chunks[k]?.declarations.join('\n') ?? '';
    const d2 = actual.chunks[k]?.declarations.join('\n') ?? '';
    if (d1 !== d2)
      out.push({
        chunk: k,
        level: 'cosmetic',
        what: `declarations: ${l1} ${JSON.stringify(d1)}; ${l2} ${JSON.stringify(d2)}`,
      });
  }
  return out;
}
