/**
 * The Examples dialog: the two reference programs, short starter programs, and (fetched on demand) every program of the public
 * test corpus.
 */
import * as halved from '@typetrace/engine/fixtures/halved';
import * as shout from '@typetrace/engine/fixtures/shout-error';

export interface Example {
  readonly id: string;
  readonly label: string;
  readonly group: string;
  readonly source: string;
  /** One line on what the program shows. */
  readonly description?: string | undefined;
}

type Starter = Omit<Example, 'group'>;

const STARTERS: readonly Starter[] = [
  {
    id: 'length',
    label: 'Length of a list',
    description: 'Pattern matching on a list, and a recursive call.',
    source: 'fun len [] = 0\n  | len (_ :: xs) = 1 + len xs\n',
  },
  {
    id: 'map',
    label: 'map',
    description: 'A higher-order function whose types stay general.',
    source: 'fun map f [] = []\n  | map f (x :: xs) = f x :: map f xs\n',
  },
  {
    id: 'tree-size',
    label: 'Size of a tree',
    description: 'A polymorphic datatype, and recursion on both subtrees.',
    source:
      "datatype 'a tree = Empty | Node of 'a tree * 'a * 'a tree\n\nfun size Empty = 0\n  | size (Node (l, _, r)) = size l + 1 + size r\n",
  },
  {
    id: 'compose',
    label: 'Function composition',
    description: 'A tupled argument and a curried one; twice reuses compose.',
    source: 'fun compose (f, g) x = f (g x)\nfun twice f = compose (f, f)\n',
  },
  {
    id: 'fold',
    label: 'Sum with foldl',
    description: 'foldl with an anonymous function; the 0 makes everything int.',
    source: 'fun sum xs = foldl (fn (x, acc) => x + acc) 0 xs\n',
  },
];

const STARTER_ERRORS: readonly Starter[] = [
  {
    id: 'err-tupled',
    label: 'Curried vs tupled call',
    description: 'add takes a pair, but is called with two separate arguments.',
    source: 'fun add (x, y) = x + y\nval five = add 2 3\n',
  },
  {
    id: 'err-if',
    label: 'if branches disagree',
    description: 'One branch is a string and the other an int.',
    source: 'fun sign n = if n < 0 then "negative" else n\n',
  },
  {
    id: 'err-real',
    label: 'Mixing int and real',
    description: '/ divides reals, but 2 is an int.',
    source: 'fun average (x, y) = (x + y) / 2\n',
  },
  {
    id: 'err-cons',
    label: ':: where @ was meant',
    description: 'Uses :: to add at the end of a list.',
    source: 'fun snoc (xs, x) = xs :: x\nval ys = snoc ([1, 2], 3)\n',
  },
];

export const EXAMPLES: readonly Example[] = [
  {
    id: 'halved',
    label: 'First steps: halved',
    group: 'Start here',
    source: halved.source,
    description: 'A small function worked out one numbered line at a time.',
  },
  {
    id: 'shout',
    label: 'Type error: shout 5',
    group: 'Start here',
    source: shout.source,
    description: 'shout expects a string, but is applied to an int.',
  },
  ...STARTERS.map((e) => ({ ...e, group: 'Small programs' })),
  ...STARTER_ERRORS.map((e) => ({ ...e, group: 'Common type errors' })),
];

export const DEFAULT_EXAMPLE = EXAMPLES[0] as Example;

let corpus: readonly Example[] = [];
let corpusLoad: Promise<readonly Example[]> | undefined;

/** The public test corpus, fetched (as one chunk) the first time it is asked for. */
export function loadCorpus(): Promise<readonly Example[]> {
  corpusLoad ??= import('./corpus').then(
    (m) => (corpus = m.CORPUS),
    (e: unknown) => {
      corpusLoad = undefined; // try again next time
      throw e;
    },
  );
  return corpusLoad;
}

/** Every example known so far: the built-in ones, then the corpus once fetched. */
export function allExamples(): readonly Example[] {
  return corpus.length > 0 ? [...EXAMPLES, ...corpus] : EXAMPLES;
}

export function exampleById(id: string): Example | undefined {
  return allExamples().find((e) => e.id === id);
}

/** The example whose text is exactly this source, if any. */
export function exampleForSource(source: string): Example | undefined {
  const key = source.trimEnd();
  return allExamples().find((e) => e.source.trimEnd() === key);
}

/**
 * Examples matching a search: every word must appear in the name, the
 * description, the group or the program itself. Names and
 * descriptions count before code, so `map` lists the map example first.
 */
export function searchExamples(list: readonly Example[], query: string): Example[] {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  if (words.length === 0) return [...list];
  const about = (e: Example) => [e.label, e.description ?? '', e.group].join(' ').toLowerCase();
  const scored = list.flatMap((e) => {
    const head = about(e);
    const code = e.source.toLowerCase();
    if (!words.every((w) => head.includes(w) || code.includes(w))) return [];
    return [{ e, inHead: words.filter((w) => head.includes(w)).length }];
  });
  return scored.sort((a, b) => b.inHead - a.inHead).map((s) => s.e);
}

/** Examples grouped, groups in order of first appearance. */
export function groupExamples(
  list: readonly Example[],
): { readonly group: string; readonly items: Example[] }[] {
  const out: { group: string; items: Example[] }[] = [];
  for (const e of list) {
    let g = out.find((x) => x.group === e.group);
    if (!g) out.push((g = { group: e.group, items: [] }));
    g.items.push(e);
  }
  return out;
}
