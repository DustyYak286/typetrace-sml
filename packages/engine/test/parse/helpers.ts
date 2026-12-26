/**
 * Test helpers for the parser: a compact S-expression view of the AST (so
 * tests can state the expected tree in one line) and the structural
 * invariants every parse must satisfy.
 */
import { forEachNode } from '../../src/ast/nodes.js';
import type {
  AnyNode,
  ConBind,
  DatBind,
  Dec,
  ExBind,
  Exp,
  FunctorBind,
  Ident,
  LongId,
  MatchRule,
  Pat,
  SigExp,
  Spec,
  StrDec,
  StrExp,
  TopDec,
  TyExp,
  TypBind,
  TyVarExp,
} from '../../src/contracts/ast.js';
import type { ParseResult } from '../../src/contracts/result.js';
import { lex, parse } from '../../src/parse/index.js';
import { Parser } from '../../src/parse/parser.js';

const list = (xs: readonly string[]) => xs.join(' ');
const longId = (l: LongId) => [...l.qualifiers, l.name].join('.');
const tyvars = (tvs: readonly TyVarExp[]) =>
  tvs.length ? `[${tvs.map((t) => t.name).join(' ')}] ` : '';
const opt = (s: string | null, prefix = ' ') => (s === null ? '' : prefix + s);

export function ty(t: TyExp): string {
  switch (t.kind) {
    case 'TyVarExp':
      return t.name;
    case 'TyConExp':
      return t.args.length === 0 ? longId(t.con) : `(${longId(t.con)} ${list(t.args.map(ty))})`;
    case 'TupleTyExp':
      return `(* ${list(t.elems.map(ty))})`;
    case 'RecordTyExp':
      return `{${list(t.fields.map((f) => `${f.label.name}:${ty(f.ty)}`))}}`;
    case 'ArrowTyExp':
      return `(-> ${ty(t.from)} ${ty(t.to)})`;
  }
}

export function pat(p: Pat): string {
  switch (p.kind) {
    case 'WildPat':
      return '_';
    case 'ConstPat':
      return p.value.text;
    case 'VarPat':
      return (p.opPrefixed ? 'op ' : '') + longId(p.name);
    case 'RecordPat':
      return `{${list(p.fields.map((f) => `${f.label.name}=${pat(f.pat)}`))}${p.flexible ? (p.fields.length ? ' ...' : '...') : ''}}`;
    case 'TuplePat':
      return p.elems.length === 0 ? '()' : `(, ${list(p.elems.map(pat))})`;
    case 'ListPat':
      return `[${list(p.elems.map(pat))}]`;
    case 'ConAppPat':
      return `(${p.opPrefixed ? 'op ' : ''}${longId(p.con)} ${pat(p.arg)})`;
    case 'InfixConPat':
      return `(${longId(p.op)} ${pat(p.left)} ${pat(p.right)})`;
    case 'AnnotPat':
      return `(: ${pat(p.pat)} ${ty(p.ty)})`;
    case 'AsPat':
      return `(as ${p.name.name}${p.ty ? ':' + ty(p.ty) : ''} ${pat(p.pat)})`;
  }
}

const rule = (r: MatchRule) => `(=> ${pat(r.pat)} ${exp(r.exp)})`;

export function exp(e: Exp): string {
  switch (e.kind) {
    case 'ConstExp':
      return e.value.text;
    case 'VarExp':
      return (e.opPrefixed ? 'op ' : '') + longId(e.name);
    case 'RecordExp':
      return `{${list(e.fields.map((f) => `${f.label.name}=${exp(f.exp)}`))}}`;
    case 'TupleExp':
      return e.elems.length === 0 ? '()' : `(, ${list(e.elems.map(exp))})`;
    case 'ListExp':
      return `[${list(e.elems.map(exp))}]`;
    case 'SelectorExp':
      return `#${e.label.name}`;
    case 'SeqExp':
      return `(seq ${list(e.exps.map(exp))})`;
    case 'LetExp':
      return `(let (${list(e.decs.map(dec))}) ${list(e.body.map(exp))})`;
    case 'AppExp':
      return `(${exp(e.fn)} ${exp(e.arg)})`;
    case 'InfixAppExp':
      return `(${longId(e.op)} ${exp(e.left)} ${exp(e.right)})`;
    case 'AnnotExp':
      return `(: ${exp(e.exp)} ${ty(e.ty)})`;
    case 'AndalsoExp':
      return `(andalso ${exp(e.left)} ${exp(e.right)})`;
    case 'OrelseExp':
      return `(orelse ${exp(e.left)} ${exp(e.right)})`;
    case 'HandleExp':
      return `(handle ${exp(e.exp)} ${list(e.rules.map(rule))})`;
    case 'RaiseExp':
      return `(raise ${exp(e.exp)})`;
    case 'IfExp':
      return `(if ${exp(e.cond)} ${exp(e.then)} ${exp(e.else)})`;
    case 'WhileExp':
      return `(while ${exp(e.cond)} ${exp(e.body)})`;
    case 'CaseExp':
      return `(case ${exp(e.scrutinee)} ${list(e.rules.map(rule))})`;
    case 'FnExp':
      return `(fn ${list(e.rules.map(rule))})`;
  }
}

const typBind = (b: TypBind) => `(${tyvars(b.tyvars)}${b.name.name} ${ty(b.ty)})`;
const conBind = (c: ConBind) =>
  (c.opPrefixed ? 'op ' : '') + c.name.name + opt(c.arg && ty(c.arg), ' of ');
const datBind = (b: DatBind) =>
  `(${tyvars(b.tyvars)}${b.name.name} ${list(b.constructors.map(conBind))})`;
const exBind = (b: ExBind) =>
  b.kind === 'ExNew'
    ? b.name.name + opt(b.arg && ty(b.arg), ' of ')
    : `${b.name.name}=${longId(b.target)}`;
const withtype = (w: readonly TypBind[]) => (w.length ? ` (withtype ${list(w.map(typBind))})` : '');

export function dec(d: Dec): string {
  switch (d.kind) {
    case 'ValDec':
      return `(val ${tyvars(d.tyvars)}${list(d.bindings.map((b) => `(${b.rec ? 'rec ' : ''}${pat(b.pat)} ${exp(b.exp)})`))})`;
    case 'FunDec':
      return `(fun ${tyvars(d.tyvars)}${list(
        d.bindings.map(
          (b) =>
            `(${b.name.name} ${list(
              b.clauses.map(
                (c) =>
                  `(${c.infix ? 'infix ' : ''}${c.name.name} [${list(c.params.map(pat))}]${opt(c.resultTy && ty(c.resultTy), ' : ')} ${exp(c.body)})`,
              ),
            )})`,
        ),
      )})`;
    case 'TypeDec':
      return `(type ${list(d.bindings.map(typBind))})`;
    case 'DatatypeDec':
      return `(datatype ${list(d.bindings.map(datBind))}${withtype(d.withtype)})`;
    case 'DatatypeReplDec':
      return `(datatype ${d.name.name} = datatype ${longId(d.from)})`;
    case 'AbstypeDec':
      return `(abstype ${list(d.bindings.map(datBind))}${withtype(d.withtype)} with ${list(d.body.map(dec))})`;
    case 'ExceptionDec':
      return `(exception ${list(d.bindings.map(exBind))})`;
    case 'LocalDec':
      return `(local (${list(d.locals.map(dec))}) ${list(d.body.map(dec))})`;
    case 'OpenDec':
      return `(open ${list(d.structures.map(longId))})`;
    case 'FixityDec':
      return `(${d.fixity}${d.fixity === 'nonfix' ? '' : ' ' + d.precedence} ${list(d.names.map((n) => n.name))})`;
  }
}

const ident = (i: Ident) => i.name;
const asc = (a: { opaque: boolean; sig: SigExp } | null) =>
  a ? ` ${a.opaque ? ':>' : ':'} ${sig(a.sig)}` : '';

export function spec(s: Spec): string {
  switch (s.kind) {
    case 'ValSpec':
      return `(val ${list(s.items.map((i) => `${i.name.name}:${ty(i.ty)}`))})`;
    case 'TypeSpec':
      return `(type ${list(s.items.map((i) => `${tyvars(i.tyvars)}${i.name.name}${opt(i.def && ty(i.def), '=')}`))})`;
    case 'EqTypeSpec':
      return `(eqtype ${list(s.items.map((i) => `${tyvars(i.tyvars)}${i.name.name}`))})`;
    case 'DatatypeSpec':
      return `(datatype ${list(s.bindings.map(datBind))}${withtype(s.withtype ?? [])})`;
    case 'DatatypeReplSpec':
      return `(datatype ${s.name.name} = datatype ${longId(s.from)})`;
    case 'ExceptionSpec':
      return `(exception ${list(s.items.map((i) => i.name.name + opt(i.arg && ty(i.arg), ' of ')))})`;
    case 'StructureSpec':
      return `(structure ${list(s.items.map((i) => `${i.name.name}:${sig(i.sig)}`))})`;
    case 'IncludeSpec':
      return `(include ${list(s.sigs.map(sig))})`;
    case 'SharingSpec':
      return `(sharing${s.typeSharing ? ' type' : ''} ${s.names.map(longId).join(' = ')})`;
  }
}

export function sig(s: SigExp): string {
  switch (s.kind) {
    case 'SigSigExp':
      return `(sig ${list(s.specs.map(spec))})`;
    case 'VarSigExp':
      return s.name.name;
    case 'WhereSigExp':
      return `(where ${sig(s.sig)} ${list(s.constraints.map((c) => `(${tyvars(c.tyvars)}${longId(c.name)} ${ty(c.ty)})`))})`;
  }
}

export function str(s: StrExp): string {
  switch (s.kind) {
    case 'StructStrExp':
      return `(struct ${list(s.decs.map(strDec))})`;
    case 'VarStrExp':
      return longId(s.name);
    case 'AscribedStrExp':
      return `(${s.opaque ? ':>' : ':'} ${str(s.str)} ${sig(s.sig)})`;
    case 'FunctorAppStrExp':
      return `(${[...(s.qualifiers ?? []), s.functor.name].join('.')} ${str(s.arg)})`;
    case 'LetStrExp':
      return `(let (${list(s.decs.map(strDec))}) ${str(s.body)})`;
  }
}

export function strDec(d: StrDec): string {
  switch (d.kind) {
    case 'StructureDec':
      return `(structure ${list(d.bindings.map((b) => `(${b.name.name}${asc(b.ascription)} ${str(b.str)})`))})`;
    case 'LocalStrDec':
      return `(local* (${list(d.locals.map(strDec))}) ${list(d.body.map(strDec))})`;
    case 'FunctorDec':
      return `(functor ${list(d.bindings.map(functorBind))})`;
    default:
      return dec(d);
  }
}

const functorBind = (b: FunctorBind) =>
  `(${b.name.name} ${
    b.param.kind === 'Named'
      ? `(${b.param.name.name} : ${sig(b.param.sig)})`
      : `(${list(b.param.specs.map(spec))})`
  }${asc(b.ascription)} ${str(b.body)})`;

export function topDec(t: TopDec): string {
  const d = t.dec;
  if (t.topExp && d.kind === 'ValDec') return `(it ${exp((d.bindings[0] as { exp: Exp }).exp)})`;
  switch (d.kind) {
    case 'SignatureDec':
      return `(signature ${list(d.bindings.map((b) => `(${ident(b.name)} ${sig(b.sig)})`))})`;
    case 'FunctorDec':
      return `(functor ${list(d.bindings.map(functorBind))})`;
    default:
      return strDec(d);
  }
}

/**
 * Every top-level declaration the parser read, including those that parse
 * then drops because SML/NJ fails them with a broken chunk: what error
 * recovery salvaged.
 */
export function recovered(src: string): readonly TopDec[] {
  const { tokens, diagnostics } = lex(src);
  const lexErrorAt = diagnostics.map((d) => d.span.start);
  return new Parser(src, tokens, 'input.sml', lexErrorAt).parseProgram().program.decs;
}

/** Parse and print every top-level declaration; fails the test on any diagnostic. */
export function sexp(src: string): string {
  const r = parse(src);
  const errors = r.diagnostics.map((d) => `${d.code}: ${d.message}`);
  if (errors.length > 0) throw new Error(`unexpected diagnostics:\n${errors.join('\n')}`);
  return (r.program?.decs ?? []).map(topDec).join('\n');
}

/** Parse a single expression (as a top-level expression). */
export function sexpExp(src: string): string {
  const out = sexp(src);
  const m = /^\(it (.*)\)$/s.exec(out);
  if (!m) throw new Error(`not a single expression: ${out}`);
  return m[1] as string;
}

/**
 * Structural invariants of a parse: ids are dense, unique and pre-order;
 * spans are inside the source and every child span is inside its parent's.
 * Returns a list of violations (empty when fine).
 */
export function invariantViolations(src: string, r: ParseResult): string[] {
  const out: string[] = [];
  if (!r.program) {
    if (r.diagnostics.length === 0) out.push('no program and no diagnostics');
    return out;
  }
  const seen = new Set<number>();
  forEachNode(r.program, (n: AnyNode, parent: AnyNode | null) => {
    if (seen.has(n.id)) out.push(`duplicate id ${n.id}`);
    seen.add(n.id);
    const s = n.span;
    if (!(0 <= s.start && s.start <= s.end && s.end <= src.length)) {
      out.push(`${n.kind} ${n.id} span ${s.start}-${s.end} outside the source`);
    }
    if (parent) {
      if (parent.id >= n.id) out.push(`${n.kind} ${n.id} numbered before its parent ${parent.id}`);
      if (s.start < parent.span.start || s.end > parent.span.end) {
        out.push(
          `${n.kind} ${n.id} span ${s.start}-${s.end} outside parent ${parent.kind} ${parent.id} ${parent.span.start}-${parent.span.end}`,
        );
      }
    }
  });
  if (seen.size !== r.nodeCount) out.push(`nodeCount ${r.nodeCount} but ${seen.size} nodes`);
  for (let i = 0; i < seen.size; i++) if (!seen.has(i)) out.push(`id ${i} missing`);
  for (const d of r.diagnostics) {
    if (!(0 <= d.span.start && d.span.start <= d.span.end && d.span.end <= src.length)) {
      out.push(`diagnostic ${d.code} span ${d.span.start}-${d.span.end} outside the source`);
    }
  }
  return out;
}
