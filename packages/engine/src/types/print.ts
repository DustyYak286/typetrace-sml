/**
 * Printing engine types in SML/NJ's notation.
 */
import { isTupleRecord, type Scheme, type Type, type TyVarId } from '../contracts/types.js';
import { printTypeTerm, tyvarName, type TypeTerm } from './term.js';

/**
 * Hands out display names for unification variables in order of first
 * request ('a, 'b, ''c, ...), and remembers them so a variable keeps its name
 * across many printed lines (a whole derivation shares one namer).
 */
export class TypeNamer {
  private readonly names = new Map<TyVarId, string>();
  /** Letters fresh names must avoid (the programmer's own 'a, say), without the quotes. */
  private readonly reserved = new Set<string>();
  private counter = 0;

  constructor(initial?: Readonly<Record<TyVarId, string>>) {
    if (initial) {
      for (const [id, name] of Object.entries(initial)) {
        this.names.set(Number(id), name);
        this.counter++;
      }
    }
  }

  /** Never hand out these names (or their equality versions): they are taken. */
  reserve(names: Iterable<string>): void {
    for (const n of names) this.reserved.add(n.replace(/^'+/, ''));
  }

  /** Give a variable a chosen name instead of the next fresh one. */
  assign(id: TyVarId, name: string): void {
    this.names.set(id, name);
  }

  /**
   * How to show a type variable written in the code: by its own name, unless
   * it was given another one (two different 'a in one derivation, the inner
   * one bound by `fun 'a g`, are shown as 'a and 'a2).
   */
  written(id: TyVarId, name: string): string {
    return this.names.get(id) ?? name;
  }

  name(id: TyVarId, eq: boolean): string {
    let n = this.names.get(id);
    if (n === undefined) {
      do n = tyvarName(this.counter++, eq);
      while (this.reserved.has(n.replace(/^'+/, '')));
      this.names.set(id, n);
    }
    return n;
  }

  /** Snapshot for DecTrace.varNames. */
  toRecord(): Record<TyVarId, string> {
    return Object.fromEntries(this.names);
  }
}

export interface PrintOptions {
  /** Names for unification variables. Defaults to a fresh namer per call. */
  readonly namer?: TypeNamer;
  /**
   * How to print unification variables listed here: as SML/NJ's dummy types
   * (?.X1, ?.X2, ...), which is how the REPL shows variables left
   * ungeneralized by the value restriction.
   */
  readonly dummies?: ReadonlySet<TyVarId>;
}

export function typeToTerm(t: Type, opts: PrintOptions = {}): TypeTerm {
  const namer = opts.namer ?? new TypeNamer();
  const dummyNames = new Map<TyVarId, string>();
  const go = (u: Type): TypeTerm => {
    // A type written through an abbreviation is shown by that name (SML/NJ does).
    if (u.tag !== 'var' && u.tag !== 'rigid' && u.alias !== undefined) {
      const a = u.alias;
      return { k: 'con', path: a.path, name: a.name, args: a.args.map(go) };
    }
    switch (u.tag) {
      case 'var':
        if (opts.dummies?.has(u.id)) {
          let d = dummyNames.get(u.id);
          if (d === undefined) {
            d = `X${dummyNames.size + 1}`;
            dummyNames.set(u.id, d);
          }
          return { k: 'con', path: ['?'], name: d, args: [] };
        }
        return { k: 'var', name: namer.name(u.id, u.eq) };
      case 'rigid':
        return { k: 'var', name: namer.written(u.id, u.name) };
      case 'con':
        return { k: 'con', path: u.con.path, name: u.con.name, args: u.args.map(go) };
      case 'arrow':
        return { k: 'arrow', from: go(u.from), to: go(u.to) };
      case 'record':
        if (isTupleRecord(u)) return { k: 'tuple', elems: u.fields.map((f) => go(f.type)) };
        return {
          k: 'record',
          fields: u.fields.map((f) => ({ label: f.label, type: go(f.type) })),
          flexible: u.rest !== null,
        };
    }
  };
  return go(t);
}

/** Print a type, e.g. "('a * 'b -> 'b) -> 'b -> 'a list -> 'b". */
export function printType(t: Type, opts: PrintOptions = {}): string {
  return printTypeTerm(typeToTerm(t, opts));
}

/**
 * Print a scheme as the REPL would: quantified variables named in order of
 * appearance, free variables in `dummies` shown as ?.X1, ?.X2, ...
 */
export function printScheme(s: Scheme, opts: Omit<PrintOptions, 'namer'> = {}): string {
  return printType(s.body, { ...opts, namer: new TypeNamer() });
}
