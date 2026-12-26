import { describe, expect, it } from 'vitest';
import type { SigExp } from '../../src/contracts/ast.js';
import type { Env, StructureEnv } from '../../src/contracts/env.js';
import { con, type TyCon } from '../../src/contracts/types.js';
import { displayPath, printTypeIn } from '../../src/modules/display.js';
import { EnvBuilder } from '../../src/modules/env.js';
import { matchSignature } from '../../src/modules/match.js';
import { printSignatureDec, printStructureDec } from '../../src/modules/printer.js';
import { elabSigExp } from '../../src/modules/signature.js';
import {
  datatypeSpec,
  eqtypeSpec,
  exceptionSpec,
  sharingType,
  sig,
  structure,
  structureSpec,
  typeSpec,
  valSpec,
  world,
  type World,
} from './build.js';

const collapse = (s: string) => s.replace(/\s+/g, ' ').trim();

function withStructure(env: Env, name: string, s: StructureEnv): Env {
  return { ...env, structures: new Map([...env.structures, [name, s]]) };
}

describe('displayType: the names SML/NJ prints', () => {
  function setup(): { w: World; t: StructureEnv; d: TyCon } {
    const w = world();
    const t = structure(w, ['T'], {
      datatypes: [
        [
          'd',
          [],
          [
            ['A', null],
            ['B', 'int'],
          ],
        ],
      ],
    });
    const d = t.types.get('d')?.tycon as TyCon;
    return { w, t, d };
  }

  it('qualifies by the structure while only T.d names it', () => {
    const { w, t, d } = setup();
    const env = withStructure(w.env, 'T', t);
    expect(displayPath(env, d)).toEqual(['T']);
    expect(printTypeIn(env, con(d))).toBe('T.d');
  });

  it('drops the qualifier once d itself names it (after open T)', () => {
    const { w, t, d } = setup();
    const env = withStructure(w.env, 'T', t);
    const opened = { ...env, types: new Map([...env.types, ['d', t.types.get('d')!]]) };
    expect(printTypeIn(opened, con(d))).toBe('d');
  });

  it('keeps the qualifier when a different d is in scope', () => {
    const { w, t, d } = setup();
    const other: TyCon = { ...d, stamp: w.supply.freshStamp(), path: [] };
    const env = withStructure(w.env, 'T', t);
    const shadowed: Env = {
      ...env,
      types: new Map([
        ...env.types,
        ['d', { params: [], body: con(other), tycon: other, constructors: ['Q'], origin: null }],
      ]),
    };
    expect(printTypeIn(shadowed, con(d))).toBe('T.d');
  });

  it('prints ?. for a constructor nothing names any more', () => {
    const { w, d } = setup();
    expect(printTypeIn(w.env, con(d))).toBe('?.T.d');
  });

  it('prints an unreachable abbreviation as ?.t, or expanded when it only renames a type', () => {
    const { w } = setup();
    const int = con(w.env.types.get('int')!.tycon!);
    const viaT = { ...int, alias: { name: 't', path: [], args: [] } };
    expect(printTypeIn(w.env, viaT)).toBe('int');
    const list = con(w.env.types.get('list')!.tycon!, [int]);
    expect(printTypeIn(w.env, { ...list, alias: { name: 't', path: [], args: [] } })).toBe('?.t');
    expect(printTypeIn(w.env, { ...list, alias: { name: 'p', path: ['K'], args: [] } })).toBe(
      '?.K.p',
    );
  });
});

describe('printing module declarations', () => {
  const elab = (w: World, s: SigExp) => elabSigExp(s, w.scope(), w);

  it('signatures, as SML/NJ prints them', () => {
    const w = world();
    const STACK = elab(
      w,
      sig(
        typeSpec('t', ["'a"]),
        valSpec('empty', "'a t"),
        valSpec('push', "'a * 'a t -> 'a t"),
        valSpec('pop', "'a t -> ('a * 'a t) option"),
      ),
    );
    expect(printSignatureDec('STACK', STACK, w.env)).toBe(
      [
        'signature STACK =',
        '  sig',
        "    type 'a t",
        "    val empty : 'a t",
        "    val push : 'a * 'a t -> 'a t",
        "    val pop : 'a t -> ('a * 'a t) option",
        '  end',
      ].join('\n'),
    );
  });

  it('every kind of spec (compared with SML/NJ output, whitespace collapsed)', () => {
    const w = world();
    const A = elab(
      w,
      sig(
        valSpec('x', 'int'),
        typeSpec('t'),
        exceptionSpec('E', 'int'),
        structureSpec('Q', sig(valSpec('y', 'int'))),
        datatypeSpec(
          'd',
          [],
          [
            ['K', null],
            ['L', 't'],
          ],
        ),
        valSpec('z', 't'),
        typeSpec('u', [], 'int'),
        eqtypeSpec('e'),
      ),
    );
    expect(collapse(printSignatureDec('A', A, w.env))).toBe(
      'signature A = sig val x : int type t exception E of int structure Q : sig val y : int end datatype d = K | L of t val z : t type u = int eqtype e end',
    );
    const A3 = elab(w, sig(typeSpec('t'), typeSpec('s'), sharingType('t', 's')));
    expect(collapse(printSignatureDec('A3', A3, w.env))).toBe(
      'signature A3 = sig type t type s sharing type s = t end',
    );
    const A5 = elab(
      w,
      sig(
        typeSpec('t', ["'a"]),
        valSpec('f', "'a -> 'a t"),
        valSpec('g', "''a t -> ''b -> {a:int, b:'c}"),
      ),
    );
    expect(collapse(printSignatureDec('A5', A5, w.env))).toBe(
      "signature A5 = sig type 'a t val f : 'a -> 'a t val g : ''a t -> ''b -> {a:int, b:'c} end",
    );
  });

  it('structures: by signature name, or in full', () => {
    const w = world();
    expect(
      printStructureDec('ListStack', new EnvBuilder().build(), w.env, { sigName: 'STACK' }),
    ).toBe('structure ListStack : STACK');
    const u = structure(w, ['U'], { types: [['t', [], 'int']], values: [['x', 'int']] });
    const r = matchSignature({
      str: u,
      sig: elab(w, sig(typeSpec('t'), valSpec('x', 't'))),
      mode: 'transparent',
      path: ['U'],
      strName: 'U',
      sigName: 'the signature',
      span: { start: 0, end: 0 },
      supply: w.supply,
      diags: w.diags,
    });
    expect(collapse(printStructureDec('U', r.view, w.env))).toBe(
      'structure U : sig type t = int val x : t end',
    );
    const v = matchSignature({
      str: u,
      sig: elab(w, sig(typeSpec('t'), valSpec('x', 't'))),
      mode: 'opaque',
      path: ['V'],
      strName: 'V',
      sigName: 'the signature',
      span: { start: 0, end: 0 },
      supply: w.supply,
      diags: w.diags,
    });
    expect(collapse(printStructureDec('V', v.view, w.env))).toBe(
      'structure V : sig type t val x : t end',
    );
    expect(printStructureDec('E', new EnvBuilder().build(), w.env)).toBe('structure E : sig end');
  });
});
