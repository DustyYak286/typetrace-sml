/**
 * Trace lines for module declarations, in the same numbered format as the
 * core derivations (contracts/trace.ts). For
 *
 *   structure ListStack :> STACK = struct type 'a t = 'a list ... end
 *
 * the lines read (rule in brackets, then the note):
 *
 *   (1) 'a t = 'a list                     [signature-type]  ListStack defines t
 *   (2) push : 'a * 'a t -> 'a t           [signature-spec]  STACK requires push
 *   (3) push : 'a * 'a list -> 'a list     [substitute]      from (1), (2): put in what
 *                                                            the abstract types stand for
 *   (4) ListStack.push : 'a * 'a list -> 'a list
 *                                          [signature-match] from (3): ListStack defines it
 *                                                            with the same type
 *   ...
 *   (n) ListStack.push : 'a * 'a ListStack.t -> 'a ListStack.t
 *                                          [opaque]          from (2): outside ListStack,
 *                                                            only the signature is visible
 */
import type { NodeId } from '../contracts/ast.js';
import type { StructureEnv } from '../contracts/env.js';
import type { DecTrace, DerivationRule, TraceLine } from '../contracts/trace.js';
import { printType, TypeNamer } from '../types/print.js';
import type { Scheme, Type, TyVarId } from '../contracts/types.js';
import { readable } from './display.js';
import type { MatchStep } from './match.js';
import {
  atLeastAsGeneral,
  ERROR_STAMP,
  forEachTyCon,
  mapType,
  sameScheme,
  stripAlias,
  substVars,
} from './semantics.js';
import type { MatchEvent } from './structure.js';

export interface TraceBuilder {
  readonly lines: TraceLine[];
}

interface LineInput {
  readonly fact: TraceLine['fact'];
  readonly rule: DerivationRule;
  readonly from?: readonly number[];
  readonly focus?: readonly (NodeId | null)[];
  readonly note: string;
}

function push(lines: TraceLine[], l: LineInput): number {
  const index = lines.length + 1;
  lines.push({
    index,
    fact: l.fact,
    rule: l.rule,
    from: [...new Set(l.from ?? [])].filter((n) => n < index).sort((a, b) => a - b),
    focus: (l.focus ?? []).filter((n): n is NodeId => n !== null && n >= 0),
    note: l.note,
    bindings: [],
    constraint: null,
  });
  return index;
}

const subject = (node: NodeId | null, text: string) => ({ node: node ?? -1, text });

/**
 * Rename the actual scheme's variables to the spec's when it is exactly as
 * general (just different names), so both lines show the same 'a.
 */
function alignedActual(actual: Scheme, spec: Scheme): Scheme {
  const g = atLeastAsGeneral(actual, spec);
  if (!g.ok) return actual;
  const targets = [...g.instance.values()];
  const pure =
    targets.every((t) => t.tag === 'var') &&
    new Set(targets.map((t) => (t.tag === 'var' ? t.id : -1))).size === targets.length;
  if (!pure || !sameScheme(actual, spec)) return actual;
  const sub = new Map<TyVarId, Type>(g.instance);
  return { quantified: spec.quantified, body: substVars(actual.body, sub) };
}

/** The type with every abbreviation expanded, as the substituted spec shows it. */
function expanded(s: Scheme): Scheme {
  return {
    quantified: s.quantified,
    body: mapType(s.body, (u) => (u.tag === 'var' || u.tag === 'rigid' ? u : stripAlias(u))),
  };
}

function qualified(prefix: string, path: readonly string[], name: string): string {
  return [prefix, ...path, name].filter((x) => x !== '').join('.');
}

/** The lines explaining one signature match (an ascription or a functor argument). */
export function matchLines(lines: TraceLine[], ev: MatchEvent): void {
  const steps = ev.result.steps;
  const argName = ev.functorResult?.argName ?? null;
  const strLabel =
    ev.kind === 'functor-argument' ? (argName ?? `the argument of ${ev.strName}`) : ev.strName;
  const structQual = ev.kind === 'functor-argument' ? (argName ?? '') : ev.strName;
  // Line numbers of the type realisation lines, by the stamp of the abstract type.
  const typeLine = new Map<number, number>();

  for (const s of steps) {
    if (s.kind !== 'type' || s.actual === null) continue;
    const stamp = s.spec.tag === 'con' ? s.spec.con.stamp : null;
    if (stamp === null) continue;
    const name = qualified('', s.path, s.name);
    if (!s.ok) {
      // The structure has the type, but not as the signature needs it.
      if (s.found)
        push(lines, {
          fact: {
            kind: 'equal',
            left: s.spec,
            right: expanded({ quantified: [], body: s.found }).body,
          },
          rule: 'signature-type',
          focus: [s.actualOrigin, s.specOrigin],
          note: `${strLabel} defines ${name} like this, which does not match ${ev.sigName} (see the error)`,
        });
      continue;
    }
    const n = push(lines, {
      fact: { kind: 'equal', left: s.spec, right: s.actual },
      rule: 'signature-type',
      focus: [s.specOrigin, s.actualOrigin],
      note: s.unchecked
        ? `not compared: ${ev.sigName} defines ${name} with a type that did not match, so ${strLabel}'s own ${name} is used`
        : `${strLabel} defines ${name}`,
    });
    typeLine.set(stamp, n);
  }

  const mentions = (sch: Scheme): number[] => {
    const out: number[] = [];
    forEachTyCon(sch.body, (c) => {
      const n = typeLine.get(c.stamp);
      if (n !== undefined) out.push(n);
    });
    return out;
  };

  for (const s of steps) {
    if (s.kind !== 'value') continue;
    const name = qualified('', s.path, s.name);
    const specLine = push(lines, {
      fact: { kind: 'has-scheme', subject: subject(s.specOrigin, name), scheme: s.spec },
      rule: 'signature-spec',
      focus: [s.specOrigin],
      note: `${ev.sigName} requires ${s.status === 'exn' ? 'exception ' : ''}${name}`,
    });
    let want = specLine;
    const uses = mentions(s.spec);
    if (uses.length > 0) {
      want = push(lines, {
        fact: { kind: 'has-scheme', subject: subject(s.specOrigin, name), scheme: s.realised },
        rule: 'substitute',
        from: [specLine, ...uses],
        focus: [s.specOrigin],
        note: 'put in what the abstract types stand for',
      });
    }
    if (s.actual === null) continue;
    const actual = alignedActual(expanded(s.actual), s.realised);
    push(lines, {
      fact: {
        kind: 'has-scheme',
        subject: subject(s.actualOrigin, qualified(structQual, s.path, s.name)),
        scheme: actual,
      },
      rule: 'signature-match',
      from: [want],
      focus: [s.actualOrigin, s.specOrigin],
      // No line numbers in notes: in a structure's trace these lines follow the body's.
      note: s.ok
        ? mentionsErrorType(s.realised)
          ? `not compared: a type this spec mentions did not match (see the error)`
          : sameScheme(s.actual, s.realised)
            ? `${strLabel} defines it with the same type`
            : `${strLabel} defines it with a more general type, so it matches`
        : failureNote(strLabel, s),
    });
  }
}

/** Does the spec mention SML/NJ's error type (a type that had the wrong number of parameters)? */
function mentionsErrorType(sch: Scheme): boolean {
  let found = false;
  forEachTyCon(sch.body, (c) => {
    if (c.stamp === ERROR_STAMP) found = true;
  });
  return found;
}

/** Why a value spec was not matched, for its `signature-match` line. */
function failureNote(strLabel: string, s: Extract<MatchStep, { kind: 'value' }>): string {
  if (s.failure === 'kind' && s.actualStatus) {
    const what = (status: typeof s.status): string =>
      status === 'exn'
        ? 'an exception constructor'
        : status === 'con'
          ? "a datatype's constructor"
          : 'an ordinary value';
    return `${strLabel}'s ${s.name} is ${what(s.actualStatus)}, not ${what(s.status)}, so it does not match`;
  }
  if (s.failure === 'unchecked')
    return `not compared: a type this spec mentions did not match (see the error)`;
  return `${strLabel} defines it with a type that does not match`;
}

/** For `:>`: the types the outside sees (abstract types are new). */
export function opaqueLines(
  lines: TraceLine[],
  strName: string,
  view: StructureEnv,
  specLines: ReadonlyMap<string, number>,
): void {
  for (const [name, v] of view.values) {
    const from = specLines.get(name);
    push(lines, {
      fact: {
        kind: 'has-scheme',
        subject: subject(v.origin, `${strName}.${name}`),
        scheme: v.scheme,
      },
      rule: 'opaque',
      from: from === undefined ? [] : [from],
      focus: [v.origin],
      note: `outside ${strName}, only the signature is visible`,
    });
  }
}

/** For a functor application: what the result's values become. */
export function functorResultLines(
  lines: TraceLine[],
  strName: string,
  functorName: string,
  formal: StructureEnv,
  actual: StructureEnv,
  typeLines: readonly number[],
): void {
  for (const [name, v] of actual.values) {
    const f = formal.values.get(name);
    let from: number[] = [...typeLines];
    if (f) {
      const n = push(lines, {
        fact: { kind: 'has-scheme', subject: subject(f.origin, name), scheme: f.scheme },
        rule: 'environment',
        focus: [f.origin],
        note: `${name} in the body of ${functorName}`,
      });
      from = [n, ...typeLines];
    }
    push(lines, {
      fact: {
        kind: 'has-scheme',
        subject: subject(v.origin, `${strName}.${name}`),
        scheme: { quantified: v.scheme.quantified, body: readable(v.scheme.body) },
      },
      rule: 'functor-argument',
      from,
      focus: [v.origin],
      note: `the parameter's types become the argument's`,
    });
  }
}

/** For a signature declaration: one line per value it requires. */
export function signatureLines(
  lines: TraceLine[],
  sigName: string,
  body: StructureEnv,
  path: string[] = [],
): void {
  for (const [name, v] of body.values) {
    if (v.status === 'con') continue;
    const full = [...path, name].join('.');
    push(lines, {
      fact: { kind: 'has-scheme', subject: subject(v.origin, full), scheme: v.scheme },
      rule: 'signature-spec',
      focus: [v.origin],
      note: `every ${sigName} must provide ${v.status === 'exn' ? 'exception ' : ''}${full}`,
    });
  }
  for (const [name, s] of body.structures) signatureLines(lines, sigName, s, [...path, name]);
}

/**
 * For a functor declaration: what the parameter provides inside the body
 * (its abstract types are new, unknown types such as O.t), and the result.
 */
export function functorDecLines(
  lines: TraceLine[],
  functorName: string,
  paramName: string | null,
  param: StructureEnv,
  result: StructureEnv,
): void {
  const from: number[] = [];
  const walk = (env: StructureEnv, path: string[]) => {
    for (const [name, v] of env.values) {
      if (v.status === 'con') continue;
      const full = [...(paramName ? [paramName] : []), ...path, name].join('.');
      from.push(
        push(lines, {
          fact: { kind: 'has-scheme', subject: subject(v.origin, full), scheme: v.scheme },
          rule: 'signature-spec',
          focus: [v.origin],
          note: `the parameter provides ${full}; its abstract types are unknown inside ${functorName}`,
        }),
      );
    }
    for (const [name, inner] of env.structures) walk(inner, [...path, name]);
  };
  walk(param, []);
  for (const [name, v] of result.values) {
    if (v.status === 'con') continue;
    push(lines, {
      fact: { kind: 'has-scheme', subject: subject(v.origin, name), scheme: v.scheme },
      rule: 'environment',
      focus: [v.origin],
      note: `${name} in the result of ${functorName}`,
    });
  }
}

/** Line numbers of the `signature-spec` lines, by value name (for `from` references). */
export function specLineIndex(lines: readonly TraceLine[]): Map<string, number> {
  const out = new Map<string, number>();
  for (const l of lines)
    if (l.rule === 'signature-spec' && l.fact.kind === 'has-scheme')
      out.set(l.fact.subject.text, l.index);
  return out;
}

/** Steps of a match that failed, for messages ("push does not match"). */
export function failedSteps(steps: readonly MatchStep[]): MatchStep[] {
  return steps.filter((s) => !s.ok);
}

/**
 * A DecTrace for a top-level module declaration: the lines plus the display
 * names of their type variables, assigned in order of first appearance.
 */
export function moduleDecTrace(dec: NodeId, title: string, lines: readonly TraceLine[]): DecTrace {
  const namer = new TypeNamer();
  for (const l of lines) {
    const f = l.fact;
    if (f.kind === 'has-type') printType(f.type, { namer });
    else if (f.kind === 'has-scheme') printType(f.scheme.body, { namer });
    else if (f.kind !== 'name-error') {
      printType(f.left, { namer });
      printType(f.right, { namer });
    }
  }
  return { dec, title, lines: [...lines], varNames: namer.toRecord() };
}
