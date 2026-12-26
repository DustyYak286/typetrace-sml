/** Render trace lines as text (for readable test expectations). */
import type { TraceLine } from '../../src/contracts/trace.js';
import { printType, TypeNamer } from '../../src/types/print.js';

export function render(lines: readonly TraceLine[]): string[] {
  const namer = new TypeNamer();
  return lines.map((l) => {
    const f = l.fact;
    const text =
      f.kind === 'name-error'
        ? `${f.subject.text}: not defined`
        : f.kind === 'has-type'
          ? `${f.subject.text} : ${printType(f.type, { namer })}`
          : f.kind === 'has-scheme'
            ? `${f.subject.text} : ${printType(f.scheme.body, { namer })}`
            : f.kind === 'equal'
              ? `${printType(f.left, { namer })} = ${printType(f.right, { namer })}`
              : `${printType(f.left, { namer })} <> ${printType(f.right, { namer })}`;
    const from = l.from.length > 0 ? `from ${l.from.map((n) => `(${n})`).join(', ')}: ` : '';
    return `(${l.index}) ${text}  [${l.rule}] ${from}${l.note}`;
  });
}
