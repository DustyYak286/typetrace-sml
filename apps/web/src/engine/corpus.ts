/**
 * The public test corpus as examples. Imported on demand, as one chunk, the
 * first time the Examples dialog opens.
 */
import type { Example } from './examples';

const FILES = import.meta.glob(
  ['../../../../tests/corpus/public/**/*.sml', '../../../../tests/corpus/syntax/*.sml'],
  { query: '?raw', import: 'default', eager: true },
) as Record<string, string>;

/** Corpus folder names, in the order the dialog lists them. */
const GROUPS: Record<string, string> = {
  core: 'More programs',
  errors: 'More type errors',
  syntax: 'Syntax errors',
  modules: 'Modules',
};
const ORDER = Object.keys(GROUPS);

const WORDS: Record<string, string> = { cps: 'CPS', sml: 'SML' };

/** "type-annotations" becomes "Type annotations". */
export function corpusLabel(name: string): { label: string } {
  const text = name
    .replace(/^(misc|syntax)-/, '')
    .split(/[-_]+/)
    .filter(Boolean)
    .map((w) => WORDS[w] ?? w)
    .join(' ');
  return { label: text.charAt(0).toUpperCase() + text.slice(1) };
}

/** The comment a program starts with, on one line ("Mistake: " dropped). */
export function corpusDescription(source: string): string | undefined {
  const m = /^\s*\(\*([\s\S]*?)\*\)/.exec(source);
  const text = (m?.[1] ?? '')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/^Mistake:\s*/i, '');
  // A bare marker such as (* error *) is not a description.
  if (!text.includes(' ')) return undefined;
  return text.charAt(0).toUpperCase() + text.slice(1);
}

export const CORPUS: readonly Example[] = Object.entries(FILES)
  .map(([path, source]) => {
    const parts = path.split('/');
    const file = (parts[parts.length - 1] ?? path).replace(/\.sml$/, '');
    const dir = parts[parts.length - 2] ?? 'other';
    return {
      id: `corpus:${dir}/${file}`,
      group: GROUPS[dir] ?? `More programs (${dir})`,
      source,
      description: corpusDescription(source),
      ...corpusLabel(file),
      rank: ORDER.includes(dir) ? ORDER.indexOf(dir) : ORDER.length,
    };
  })
  .sort((a, b) => a.rank - b.rank || a.id.localeCompare(b.id))
  .map(({ rank: _rank, ...e }) => e);
