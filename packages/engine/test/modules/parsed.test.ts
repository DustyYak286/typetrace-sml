/**
 * Signatures from source text (through the real parser), checked against
 * what SML/NJ prints and reports for the same declarations.
 */
import { describe, expect, it } from 'vitest';
import type { Env, StructureEnv } from '../../src/contracts/env.js';
import { Diagnostics } from '../../src/modules/diag.js';
import {
  elabTopModuleDec,
  type ModuleContext,
  type TopModuleDec,
} from '../../src/modules/structure.js';
import { counterSupply } from '../../src/modules/supply.js';
import { parse } from '../../src/parse/index.js';
import { basisEnv } from './build.js';

const collapse = (s: string) => s.replace(/\s+/g, ' ').trim();

const noCore = {
  elabDec: (): StructureEnv => ({ values: new Map(), types: new Map(), structures: new Map() }),
};

/** Elaborate every signature declaration; return what SML/NJ would print, and its error messages. */
function signatures(src: string): { printed: string[]; errors: (string | null)[] } {
  const p = parse(src, 'test.sml');
  expect(p.diagnostics).toEqual([]);
  const supply = counterSupply();
  const diags = new Diagnostics();
  const ctx: ModuleContext = { core: noCore, supply, diags };
  let env: Env = basisEnv(supply);
  const printed: string[] = [];
  for (const td of p.program?.decs ?? []) {
    if (td.dec.kind !== 'SignatureDec') continue;
    const before = diags.list.length;
    const r = elabTopModuleDec(td.dec as TopModuleDec, env, ctx);
    env = r.env;
    if (diags.list.length === before) printed.push(...r.bindings.map((b) => collapse(b.printed)));
  }
  return { printed, errors: diags.list.map((d) => d.smlnjMessage) };
}

describe('signatures as SML/NJ prints them', () => {
  it('every kind of spec', () => {
    const { printed, errors } = signatures(`
signature A = sig val x : int type t exception E of int structure Q : sig val y : int end datatype d = K | L of t val z : t type u = int eqtype e end;
signature A2 = sig type t val x : t end where type t = int;
signature A3 = sig type t type s sharing type t = s end;
signature A4 = sig include A2 val y : t end;
signature A5 = sig type 'a t val f : 'a -> 'a t val g : ''a t -> ''b -> {a:int, b:'c} end;
signature O = sig datatype t = A | B of t list end;
signature P = sig datatype t = A of int -> int end;
signature R = sig datatype t = datatype bool end;
`);
    expect(errors).toEqual([]);
    expect(printed).toEqual([
      'signature A = sig val x : int type t exception E of int structure Q : sig val y : int end datatype d = K | L of t val z : t type u = int eqtype e end',
      'signature A2 = sig type t = int val x : t end',
      'signature A3 = sig type t type s sharing type s = t end',
      'signature A4 = sig type t = int val x : t val y : t end',
      "signature A5 = sig type 'a t val f : 'a -> 'a t val g : ''a t -> ''b -> {a:int, b:'c} end",
      'signature O = sig datatype t = A | B of t list end',
      'signature P = sig datatype t = A of int -> int end',
      'signature R = sig datatype t = datatype bool end',
    ]);
  });

  it('types defined in terms of earlier ones', () => {
    const { printed } = signatures(`
signature LEDGER =
sig
  type code = int
  type 'a line = 'a * code
  type 'a ledger
  val blank: 'a ledger
  val find: 'a ledger -> code -> 'a option
  val add: 'a ledger -> 'a line -> 'a ledger
end
`);
    expect(printed).toEqual([
      "signature LEDGER = sig type code = int type 'a line = 'a * code type 'a ledger val blank : 'a ledger val find : 'a ledger -> code -> 'a option val add : 'a ledger -> 'a line -> 'a ledger end",
    ]);
  });

  it("errors, with SML/NJ's messages", () => {
    const { errors } = signatures(`
signature A = sig val x : foo end;
signature B = sig val x : M.t end;
signature C = sig val x : int list list option int end;
signature D = sig type t = 'a list end;
signature E = sig val x : int val x : bool end;
signature G = sig type t = int type s sharing type t = s end;
signature H = sig type t end where type u = int;
signature I = sig type t = int end where type t = string;
signature J = sig type 'a t end where type t = int;
signature M = NOPE;
signature Q = sig exception E of 'a end;
`);
    expect(errors).toEqual([
      'unbound type constructor: foo',
      'unbound structure: M in path M.t',
      'type constructor int given 1 arguments, wants 0',
      "unbound type variable in type declaration: 'a",
      'duplicate specifications for variable or constructor x in signature',
      'type definition spec inside of sharing at: t',
      'unbound left hand side in where type: u',
      'where type defn applied to definitional spec: t',
      'where type definition has wrong arity: t',
      'unbound signature: NOPE',
      'type variable in exception spec: E',
    ]);
  });
});
