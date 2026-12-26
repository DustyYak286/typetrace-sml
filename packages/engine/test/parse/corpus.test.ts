/**
 * The parser against real programs: the reference fixtures (exact trees and
 * node ids), every public corpus file (no diagnostics), and the private
 * corpus when it is present (tests/corpus/private, gitignored).
 */
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { describe, expect, it } from 'vitest';
import * as halved from '../../fixtures/halved.js';
import * as shout from '../../fixtures/shout-error.js';
import { parse } from '../../src/parse/index.js';
import { invariantViolations } from './helpers.js';

const REPO = join(import.meta.dirname, '../../../..');

function smlFiles(dir: string): string[] {
  if (!existsSync(dir)) return [];
  const out: string[] = [];
  for (const name of readdirSync(dir).sort()) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) out.push(...smlFiles(p));
    else if (name.endsWith('.sml')) out.push(p);
  }
  return out;
}

describe('reference fixtures', () => {
  it.each([
    ['halved', halved],
    ['shout-error', shout],
  ])('%s parses to exactly the fixture tree', (_name, fx) => {
    const r = parse(fx.source);
    expect(r.diagnostics).toEqual([]);
    expect(r.nodeCount).toBe(fx.result.parse.nodeCount);
    expect(r.program).toEqual(fx.result.parse.program);
  });
});

describe('public corpus parses cleanly', () => {
  const files = smlFiles(join(REPO, 'tests/corpus/public'));
  it('has files', () => expect(files.length).toBeGreaterThan(0));
  it.each(files.map((f) => [relative(REPO, f), f]))('%s', (_rel, file) => {
    const src = readFileSync(file, 'utf8');
    const r = parse(src, file);
    expect(r.diagnostics.map((d) => `${d.code} ${d.message}`)).toEqual([]);
    expect(invariantViolations(src, r)).toEqual([]);
  });
});

const privateFiles = smlFiles(join(REPO, 'tests/corpus/private'));

describe.runIf(privateFiles.length > 0)('private corpus parses', () => {
  it.each(privateFiles.map((f) => [relative(REPO, f), f]))('%s', (_rel, file) => {
    const src = readFileSync(file, 'utf8');
    const r = parse(src, file);
    expect(invariantViolations(src, r)).toEqual([]);
  });
});
