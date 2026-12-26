import { source as halvedSource } from '@typetrace/engine/fixtures/halved';
import { describe, expect, it } from 'vitest';
import { corpusDescription, corpusLabel } from '../src/engine/corpus';
import {
  EXAMPLES,
  allExamples,
  exampleForSource,
  groupExamples,
  loadCorpus,
  searchExamples,
} from '../src/engine/examples';
import { run } from '../src/engine/run';

describe('engine bridge', () => {
  it('answers the worked example exactly as the reference fixture does', () => {
    const out = run(halvedSource);
    expect(out.kind).toBe('result');
    if (out.kind === 'result') {
      expect(out.result.bindings.map((b) => b.printed)).toEqual(['int -> int']);
      expect(out.result.traces[0]?.lines).toHaveLength(10);
    }
  });

  it('checks programs that are not examples', () => {
    const out = run('fun twice f x = f (f x)\n');
    expect(out.kind).toBe('result');
    if (out.kind === 'result') {
      expect(out.result.bindings.map((b) => b.printed)).toEqual(["('a -> 'a) -> 'a -> 'a"]);
    }
  });

  it('never throws, whatever the input', () => {
    for (const src of ['', 'fun', '(* unterminated', 'val x = ', '))))', 'val x = 1']) {
      expect(() => run(src)).not.toThrow();
    }
  });
});

describe('examples', () => {
  it('have unique ids', () => {
    const ids = EXAMPLES.map((e) => e.id);
    expect(new Set(ids).size).toBe(ids.length);
  });

  it('start with the two reference programs', () => {
    expect(EXAMPLES.slice(0, 2).map((e) => e.id)).toEqual(['halved', 'shout']);
  });

  it('are found by their text', () => {
    expect(exampleForSource(`${halvedSource}\n`)?.id).toBe('halved');
    expect(exampleForSource('val nothing = 0')).toBeUndefined();
  });

  it('group in menu order', () => {
    const groups = groupExamples(EXAMPLES).map((g) => g.group);
    expect(groups[0]).toBe('Start here');
    expect(new Set(groups).size).toBe(groups.length);
  });

  it('all say what they show', () => {
    for (const e of EXAMPLES) expect(e.description, e.id).toBeTruthy();
  });

  it('are found by search: every word, names before code', () => {
    const ids = (q: string) => searchExamples(EXAMPLES, q).map((e) => e.id);
    expect(ids('')).toHaveLength(EXAMPLES.length);
    expect(ids('map')[0]).toBe('map');
    expect(ids('MIXING real')).toEqual(['err-real']);
    // In the code only: `foldl` is the program's text, not its name.
    expect(ids('foldl')).toContain('fold');
    expect(ids('foldl tree')).toEqual([]);
  });

  it('load the public test corpus on demand, then recognise its programs', async () => {
    const corpus = await loadCorpus();
    expect(corpus.some((e) => e.id.startsWith('corpus:core/'))).toBe(true);
    expect(corpus.some((e) => e.id.startsWith('corpus:errors/'))).toBe(true);
    expect(corpus.some((e) => e.id.startsWith('corpus:syntax/'))).toBe(true);
    expect(new Set(allExamples().map((e) => e.id)).size).toBe(allExamples().length);
    const first = corpus[0]!;
    expect(first.group).toBe('More programs');
    expect(first.description).toBeTruthy();
    expect(exampleForSource(first.source)?.id).toBe(first.id);
  });
});

describe('corpus names', () => {
  it('come from the file name', () => {
    expect(corpusLabel('type-annotations')).toEqual({ label: 'Type annotations' });
    expect(corpusLabel('cps')).toEqual({ label: 'CPS' });
    expect(corpusLabel('misc-records')).toEqual({ label: 'Records' });
    expect(corpusLabel('if-branches')).toEqual({ label: 'If branches' });
    expect(corpusLabel('syntax-leading-bar')).toEqual({ label: 'Leading bar' });
  });

  it('are described by the opening comment', () => {
    expect(corpusDescription('(* Mistake: the if\n   branches differ. *)\nval x = 1;')).toBe(
      'The if branches differ.',
    );
    expect(corpusDescription('(* error *)\nval x = 1 + "a";')).toBeUndefined();
    expect(corpusDescription('val x = 1;')).toBeUndefined();
  });
});
