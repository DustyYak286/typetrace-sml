/**
 * What each value name in one top-level declaration refers to, following
 * scope as SML does: a datatype or exception declared in a `let`, `local` or
 * `abstype` is gone after it, `open` brings a structure's names in, `S.x`
 * looks in structure S, and a functor's parameter has the names of its
 * signature. The per-declaration checks (warnings.ts) need this to tell
 * constructors from variables and one exception from another.
 *
 * Exceptions are told apart the way SML/NJ's match compiler does: by the path
 * that reaches them. Every `exception` declaration (an alias `exception E2 =
 * E` too) is a new one, and so is each top-level path, so `A.E` and `B.E`, or
 * `T.V` and the `V` a top-level `open T` made, are different exceptions, while
 * `E` and `A.E` after a local `open A` are the same one (checked on 110.99.3).
 * Datatype constructors are the same constructor whatever the path.
 */
import type {
  AnyNode,
  DatBind,
  Dec,
  FunctorDec,
  LongId,
  NodeId,
  Pat,
  SigExp,
  SignatureDec,
  Spec,
  StrDec,
  StrExp,
  TopDec,
} from '../contracts/ast.js';
import type { Env, StructureEnv, ValueBinding } from '../contracts/env.js';

/** What a value name refers to. */
export type Binding =
  /** A variable bound in this declaration (by val, fun or a pattern, or a signature's val). */
  | { readonly kind: 'var' }
  /** A constructor of a datatype declared (or specified) in this declaration. */
  | { readonly kind: 'con'; readonly datatype: DatBind }
  /** An exception declared (or specified) in this declaration; `key` says which one. */
  | { readonly kind: 'exn'; readonly key: string }
  /** A name from the environment, found in `scope` (the top level or a structure) at `path`. */
  | {
      readonly kind: 'env';
      readonly name: string;
      readonly value: ValueBinding;
      readonly scope: StructureEnv;
      /** The structure path that reaches it, '' at top level. */
      readonly path: string;
    }
  /** Reached through a structure we cannot see into. */
  | { readonly kind: 'unknown' };

const UNKNOWN: Binding = { kind: 'unknown' };
const VAR: Binding = { kind: 'var' };

/** A structure as far as names go. */
type Str =
  | {
      readonly kind: 'local';
      readonly layers: Scope | null;
      /** Set for a structure reached by another name (structure U = S): its exceptions are other ones. */
      readonly alias: string | null;
    }
  | { readonly kind: 'env'; readonly env: StructureEnv; readonly path: string }
  | { readonly kind: 'unknown' };

const UNKNOWN_STR: Str = { kind: 'unknown' };

type Layer =
  | {
      readonly kind: 'names';
      readonly values: ReadonlyMap<string, Binding>;
      readonly structures: ReadonlyMap<string, Str>;
      /** Datatype names with their constructors (for `datatype t = datatype S.t`). */
      readonly types: ReadonlyMap<string, readonly string[]>;
    }
  | { readonly kind: 'open'; readonly str: Str };

/** Layers of names, the most recent first. */
interface Scope {
  readonly layer: Layer;
  readonly parent: Scope | null;
}

const push = (parent: Scope | null, layer: Layer): Scope => ({ layer, parent });

function names(
  values: ReadonlyMap<string, Binding> = new Map(),
  structures: ReadonlyMap<string, Str> = new Map(),
  types: ReadonlyMap<string, readonly string[]> = new Map(),
): Layer {
  return { kind: 'names', values, structures, types };
}

/** Push layers (given oldest first) on a scope. */
const pushAll = (scope: Scope | null, layers: readonly Layer[]): Scope | null =>
  layers.reduce<Scope | null>(push, scope);

export class Names {
  private readonly env: Env;
  /** The scope at each identifier (a LongId) of a pattern or expression. */
  private readonly at = new Map<NodeId, Scope | null>();

  constructor(dec: TopDec, env: Env) {
    this.env = env;
    this.topDec(dec.dec);
  }

  /**
   * What `id` refers to where it is written, or what the name `as` would refer
   * to there. Undefined when nothing in scope (or in the environment) has that
   * name.
   */
  lookup(id: LongId, as?: string): Binding | undefined {
    const scope = this.at.get(id.id) ?? null;
    const name = as ?? id.name;
    const qualifiers = as === undefined ? id.qualifiers : [];
    if (qualifiers.length === 0) return this.value(scope, name);
    const str = this.path(scope, qualifiers);
    return this.valueIn(str, name);
  }

  // -------------------------------------------------------------------------
  // Lookup
  // -------------------------------------------------------------------------

  private value(scope: Scope | null, name: string): Binding | undefined {
    for (let s = scope; s; s = s.parent) {
      const l = s.layer;
      const b = l.kind === 'names' ? l.values.get(name) : this.valueIn(l.str, name);
      if (b) return b;
    }
    const v = this.env.values.get(name);
    return v ? { kind: 'env', name, value: v, scope: this.env, path: '' } : undefined;
  }

  private valueIn(str: Str, name: string): Binding | undefined {
    switch (str.kind) {
      case 'unknown':
        return UNKNOWN;
      case 'env': {
        const v = str.env.values.get(name);
        return v ? { kind: 'env', name, value: v, scope: str.env, path: str.path } : undefined;
      }
      case 'local': {
        const b = this.value0(str.layers, name);
        return b?.kind === 'exn' && str.alias ? { kind: 'exn', key: `${str.alias}${b.key}` } : b;
      }
    }
  }

  /** A value among a structure's own layers only. */
  private value0(scope: Scope | null, name: string): Binding | undefined {
    for (let s = scope; s; s = s.parent) {
      const l = s.layer;
      const b = l.kind === 'names' ? l.values.get(name) : this.valueIn(l.str, name);
      if (b) return b;
    }
    return undefined;
  }

  private structure(scope: Scope | null, name: string): Str | undefined {
    for (let s = scope; s; s = s.parent) {
      const l = s.layer;
      const b = l.kind === 'names' ? l.structures.get(name) : this.subStructure(l.str, name);
      if (b) return b;
    }
    const e = this.env.structures.get(name);
    return e ? { kind: 'env', env: e, path: name } : undefined;
  }

  private subStructure(str: Str, name: string): Str | undefined {
    switch (str.kind) {
      case 'unknown':
        return UNKNOWN_STR;
      case 'env': {
        const e = str.env.structures.get(name);
        return e ? { kind: 'env', env: e, path: `${str.path}.${name}` } : undefined;
      }
      case 'local':
        for (let s = str.layers; s; s = s.parent) {
          const l = s.layer;
          const b = l.kind === 'names' ? l.structures.get(name) : this.subStructure(l.str, name);
          if (b) return b;
        }
        return undefined;
    }
  }

  /** The structure at a path (`A.B`). */
  private path(scope: Scope | null, path: readonly string[]): Str {
    let str = this.structure(scope, path[0]!);
    for (const q of path.slice(1)) str = str && this.subStructure(str, q);
    return str ?? UNKNOWN_STR;
  }

  /** The constructors of datatype `id` (`S.t`), with what each refers to, or null if unknown. */
  private datatypeCons(scope: Scope | null, id: LongId): [string, Binding][] | null {
    if (id.qualifiers.length > 0) {
      const str = this.path(scope, id.qualifiers);
      const cons = this.typesIn(str, id.name);
      return cons ? cons.map((c) => [c, this.valueIn(str, c) ?? UNKNOWN]) : null;
    }
    for (let s = scope; s; s = s.parent) {
      const l = s.layer;
      if (l.kind === 'names') {
        const cons = l.types.get(id.name);
        if (cons) return cons.map((c) => [c, this.value(scope, c) ?? UNKNOWN]);
      } else {
        const str = l.str;
        const cons = this.typesIn(str, id.name);
        if (cons) return cons.map((c) => [c, this.valueIn(str, c) ?? UNKNOWN]);
      }
    }
    const cons = this.env.types.get(id.name)?.constructors;
    return cons ? cons.map((c) => [c, this.value(scope, c) ?? UNKNOWN]) : null;
  }

  private typesIn(str: Str, name: string): readonly string[] | undefined {
    switch (str.kind) {
      case 'unknown':
        return undefined;
      case 'env':
        return str.env.types.get(name)?.constructors;
      case 'local':
        for (let s = str.layers; s; s = s.parent) {
          const l = s.layer;
          const t = l.kind === 'names' ? l.types.get(name) : this.typesIn(l.str, name);
          if (t) return t;
        }
        return undefined;
    }
  }

  // -------------------------------------------------------------------------
  // Walking the declaration
  // -------------------------------------------------------------------------

  private record(id: LongId, scope: Scope | null): void {
    this.at.set(id.id, scope);
  }

  private topDec(d: StrDec | SignatureDec | FunctorDec): void {
    if (d.kind === 'SignatureDec') return;
    if (d.kind === 'FunctorDec') {
      for (const b of d.bindings) {
        const param =
          b.param.kind === 'Named'
            ? names(new Map(), new Map([[b.param.name.name, this.sigStr(b.param.sig, null)]]))
            : this.specs(b.param.specs, null);
        this.strExp(b.body, push(null, param));
      }
      return;
    }
    this.decs([d], null);
  }

  /** Declarations in sequence: the layers each one adds, oldest first. */
  private decs(ds: readonly (Dec | StrDec)[], scope: Scope | null): Layer[] {
    const out: Layer[] = [];
    let s = scope;
    for (const d of ds) {
      const added = this.dec(d, s);
      out.push(...added);
      s = pushAll(s, added);
    }
    return out;
  }

  private dec(d: Dec | StrDec, scope: Scope | null): Layer[] {
    switch (d.kind) {
      case 'ValDec': {
        const vars = new Map<string, Binding>();
        for (const b of d.bindings) {
          this.pat(b.pat, scope);
          for (const v of this.patVars(b.pat, scope)) vars.set(v, VAR);
        }
        const inner = d.bindings.some((b) => b.rec) ? push(scope, names(vars)) : scope;
        for (const b of d.bindings) this.exp(b.exp, inner);
        return [names(vars)];
      }
      case 'FunDec': {
        const fns = new Map<string, Binding>(d.bindings.map((b) => [b.name.name, VAR]));
        const inner = push(scope, names(fns));
        for (const b of d.bindings)
          for (const cl of b.clauses) {
            const vars = new Map<string, Binding>();
            for (const p of cl.params) {
              this.pat(p, inner);
              for (const v of this.patVars(p, inner)) vars.set(v, VAR);
            }
            this.exp(cl.body, push(inner, names(vars)));
          }
        return [names(fns)];
      }
      case 'TypeDec':
        return [names(new Map(), new Map(), new Map(d.bindings.map((b) => [b.name.name, []])))];
      case 'DatatypeDec':
        return [this.datatypes(d.bindings)];
      case 'DatatypeReplDec': {
        const cons = this.datatypeCons(scope, d.from);
        // Constructors we cannot see: no name after this can be trusted.
        if (!cons) return [{ kind: 'open', str: UNKNOWN_STR }];
        return [names(new Map(cons), new Map(), new Map([[d.name.name, cons.map(([c]) => c)]]))];
      }
      case 'AbstypeDec': {
        const inner = push(scope, this.datatypes(d.bindings));
        const body = this.decs(d.body, inner);
        // Outside the abstype its constructors are hidden.
        const hidden = new Map(d.bindings.map((b) => [b.name.name, [] as string[]]));
        return [names(new Map(), new Map(), hidden), ...body];
      }
      case 'ExceptionDec': {
        const vals = new Map<string, Binding>();
        for (const b of d.bindings) vals.set(b.name.name, { kind: 'exn', key: `#${b.id}` });
        return [names(vals)];
      }
      case 'LocalDec':
      case 'LocalStrDec': {
        const locals = this.decs(d.locals, scope);
        return this.decs(d.body, pushAll(scope, locals));
      }
      case 'OpenDec':
        return d.structures.map((id) => ({
          kind: 'open',
          str: this.path(scope, [...id.qualifiers, id.name]),
        }));
      case 'FixityDec':
        return [];
      case 'StructureDec': {
        const strs = new Map<string, Str>();
        for (const b of d.bindings) strs.set(b.name.name, this.strExp(b.str, scope));
        return [names(new Map(), strs)];
      }
      case 'FunctorDec':
        // Inside a structure (SML/NJ): binds a functor, no value or type.
        return [];
    }
  }

  private datatypes(bindings: readonly DatBind[]): Layer {
    const vals = new Map<string, Binding>();
    const types = new Map<string, string[]>();
    for (const db of bindings) {
      for (const c of db.constructors) vals.set(c.name.name, { kind: 'con', datatype: db });
      types.set(
        db.name.name,
        db.constructors.map((c) => c.name.name),
      );
    }
    return names(vals, new Map(), types);
  }

  private strExp(e: StrExp, scope: Scope | null): Str {
    switch (e.kind) {
      case 'StructStrExp':
        return { kind: 'local', layers: pushAll(null, this.decs(e.decs, scope)), alias: null };
      case 'VarStrExp': {
        const s = this.path(scope, [...e.name.qualifiers, e.name.name]);
        // Another name for a structure: SML/NJ reaches its exceptions by another path.
        if (s.kind === 'env') return { ...s, path: `${s.path}@${e.id}` };
        if (s.kind === 'local') return { ...s, alias: `@${e.id}` };
        return s;
      }
      case 'AscribedStrExp':
        // A signature cannot change a datatype's constructors; hidden names are never used.
        return this.strExp(e.str, scope);
      case 'FunctorAppStrExp': {
        this.strExp(e.arg, scope);
        const f = this.env.functors.get(e.functor.name);
        return f
          ? { kind: 'env', env: f.result.body, path: `${e.functor.name}@${e.id}` }
          : UNKNOWN_STR;
      }
      case 'LetStrExp':
        return this.strExp(e.body, pushAll(scope, this.decs(e.decs, scope)));
    }
  }

  /** The names a signature gives a structure (a functor's parameter). */
  private sigStr(e: SigExp, scope: Scope | null): Str {
    switch (e.kind) {
      case 'VarSigExp': {
        const s = this.env.signatures.get(e.name.name);
        return s ? { kind: 'env', env: s.body, path: `${e.name.name}@${e.id}` } : UNKNOWN_STR;
      }
      case 'SigSigExp':
        return { kind: 'local', layers: push(null, this.specs(e.specs, scope)), alias: null };
      case 'WhereSigExp':
        return this.sigStr(e.sig, scope);
    }
  }

  private specs(specs: readonly Spec[], scope: Scope | null): Layer {
    const vals = new Map<string, Binding>();
    const strs = new Map<string, Str>();
    const types = new Map<string, readonly string[]>();
    const add = (l: Layer) => {
      if (l.kind !== 'names') return;
      for (const [k, v] of l.values) vals.set(k, v);
      for (const [k, v] of l.structures) strs.set(k, v);
      for (const [k, v] of l.types) types.set(k, v);
    };
    for (const s of specs) {
      switch (s.kind) {
        case 'ValSpec':
          for (const it of s.items) vals.set(it.name.name, VAR);
          break;
        case 'TypeSpec':
        case 'EqTypeSpec':
          for (const it of s.items) types.set(it.name.name, []);
          break;
        case 'DatatypeSpec':
          add(this.datatypes(s.bindings));
          break;
        case 'DatatypeReplSpec': {
          const cons = this.datatypeCons(scope, s.from);
          if (cons) {
            for (const [c, b] of cons) vals.set(c, b);
            types.set(
              s.name.name,
              cons.map(([c]) => c),
            );
          }
          break;
        }
        case 'ExceptionSpec':
          for (const it of s.items)
            vals.set(it.name.name, { kind: 'exn', key: `#${s.id}.${it.name.name}` });
          break;
        case 'StructureSpec':
          for (const it of s.items) strs.set(it.name.name, this.sigStr(it.sig, scope));
          break;
        case 'IncludeSpec':
          for (const sig of s.sigs) {
            const inc = this.sigStr(sig, scope);
            if (inc.kind === 'local' && inc.layers) add(inc.layers.layer);
          }
          break;
        case 'SharingSpec':
          break;
      }
    }
    return names(vals, strs, types);
  }

  private exp(e: AnyNode, scope: Scope | null): void {
    switch (e.kind) {
      case 'VarExp':
        this.record(e.name, scope);
        return;
      case 'InfixAppExp':
        this.record(e.op, scope);
        this.exp(e.left, scope);
        this.exp(e.right, scope);
        return;
      case 'LetExp': {
        const inner = pushAll(scope, this.decs(e.decs, scope));
        for (const x of e.body) this.exp(x, inner);
        return;
      }
      case 'MatchRule': {
        this.pat(e.pat, scope);
        this.exp(
          e.exp,
          push(scope, names(new Map(this.patVars(e.pat, scope).map((v) => [v, VAR])))),
        );
        return;
      }
      default:
        for (const c of children(e)) this.exp(c, scope);
    }
  }

  private pat(p: AnyNode, scope: Scope | null): void {
    switch (p.kind) {
      case 'VarPat':
        this.record(p.name, scope);
        return;
      case 'ConAppPat':
        this.record(p.con, scope);
        this.pat(p.arg, scope);
        return;
      case 'InfixConPat':
        this.record(p.op, scope);
        this.pat(p.left, scope);
        this.pat(p.right, scope);
        return;
      default:
        for (const c of children(p)) this.pat(c, scope);
    }
  }

  /** The variables a pattern binds: its names that are not constructors where it is. */
  private patVars(p: Pat, scope: Scope | null): string[] {
    const out: string[] = [];
    const go = (q: AnyNode) => {
      if (q.kind === 'AsPat') out.push(q.name.name);
      if (q.kind === 'VarPat' && q.name.qualifiers.length === 0) {
        const b = this.value(scope, q.name.name);
        const con =
          b?.kind === 'con' || b?.kind === 'exn' || (b?.kind === 'env' && b.value.status !== 'var');
        if (!con) out.push(q.name.name);
      }
      for (const c of children(q)) go(c);
    };
    go(p);
    return out;
  }
}

/** The nodes directly below a node, in source order. */
function children(n: AnyNode): AnyNode[] {
  const out: AnyNode[] = [];
  const go = (x: unknown): void => {
    if (Array.isArray(x)) {
      for (const y of x) go(y);
      return;
    }
    if (typeof x !== 'object' || x === null) return;
    const o = x as { id?: unknown; kind?: unknown; span?: unknown };
    if (typeof o.id === 'number' && typeof o.kind === 'string' && typeof o.span === 'object') {
      out.push(x as AnyNode);
      return;
    }
    for (const [k, v] of Object.entries(x)) if (k !== 'span') go(v);
  };
  for (const [k, v] of Object.entries(n)) if (k !== 'span') go(v);
  return out;
}
