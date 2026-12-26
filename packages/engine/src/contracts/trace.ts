/**
 * The step trace, as numbered lines, each stating one fact with its justification,
 * e.g.
 *
 *   (1) halved : 'a -> 'b        start fully general
 *   (2) x : 'a                   from (1), x is the input
 *   (3) x div 2 : 'b             from (1), the body is the result
 *   (4) div : int * int -> int   definition of div
 *   (5) x : int                  from (4) and (3)
 *   (6) 'a = int                 from (2) and (5)
 *   ...
 *  (10) halved : int -> int      from (1), (6) and (9)
 *
 * CONTRACT: produced by inference, rendered by the UI, linked
 * from diagnostics. Change only through a "contract:" PR.
 *
 * packages/engine/fixtures/halved.ts is the reference example of this format.
 */
import type { NodeId } from './ast.js';
import type { Binding, ConstraintId } from './constraints.js';
import type { Scheme, Type, TyVarId } from './types.js';

/**
 * Why a line holds. The first eight are the main rules, which Help lists; the
 * rest cover particular constructs.
 */
export type DerivationRule =
  | 'name-resolution'
  | 'start-general'
  | 'inputs-outputs'
  | 'known-types'
  | 'patterns'
  | 'literals'
  | 'clauses-agree'
  | 'if-branches'
  | 'case-arms'
  | 'boolean-context'
  | 'unify'
  | 'stays-polymorphic'
  | 'annotation'
  | 'environment'
  | 'instantiate'
  | 'generalize'
  | 'substitute'
  | 'datatype'
  | 'equality-type'
  | 'overload-default'
  | 'value-restriction'
  | 'recursive-call'
  | 'val-binding'
  | 'list-elements'
  | 'tuples'
  | 'type-abbreviation'
  | 'exception'
  // Modules: signature matching and functors.
  | 'signature-spec'
  | 'signature-type'
  | 'signature-match'
  | 'opaque'
  | 'functor-argument';

export interface DerivationRuleInfo {
  /** 1-8 for the main rules; null for the extras. */
  readonly number: number | null;
  readonly title: string;
  readonly summary: string;
}

export const DERIVATION_RULES: Readonly<Record<DerivationRule, DerivationRuleInfo>> = {
  'name-resolution': {
    number: null,
    title: 'Check names',
    summary:
      "SML/NJ checks that every name is defined before it checks types. A name that isn't defined tells nothing about types; checking goes on to find the other type errors.",
  },
  'start-general': {
    number: 1,
    title: 'Start fully general',
    summary:
      'Begin with the most general type: a new type variable for each type not known yet (the function, its input, its result).',
  },
  'inputs-outputs': {
    number: 2,
    title: 'Inputs and outputs',
    summary: 'The input pattern has the input type, and the body has the result type.',
  },
  'known-types': {
    number: 3,
    title: 'Known types fix unknowns',
    summary:
      "Operators, constructors and library functions have known types. A function's type gives the type of its argument and of its result; a polymorphic one, like :: or map, can take different types at each use.",
  },
  patterns: {
    number: 4,
    title: 'Patterns fix input types',
    summary:
      'Matching on [] and x :: xs makes the value a list; Empty and Node make it a tree. Each part of a pattern gets the matching part of the type.',
  },
  literals: {
    number: 5,
    title: 'Literals fix types',
    summary: '0 is an int, 2.5 is a real, "a" is a string and #"a" is a char.',
  },
  'clauses-agree': {
    number: 6,
    title: 'All clauses agree',
    summary:
      'Every clause of a function takes the same type of input and returns the same type of result. So do the rules of a handle.',
  },
  'if-branches': {
    number: null,
    title: 'If branches agree',
    summary:
      'The then and else branches have the same type, which is the type of the if expression.',
  },
  'case-arms': {
    number: null,
    title: 'Case arms agree',
    summary:
      'Every pattern of a case must match the value being examined, and every arm returns the same type: the type of the whole case.',
  },
  'boolean-context': {
    number: null,
    title: 'A boolean is required',
    summary: 'An if or while condition and each operand of andalso or orelse must have type bool.',
  },
  unify: {
    number: 7,
    title: 'Equal types unify',
    summary:
      "When one value must have two types, those types are equal: unify them and use what that teaches everywhere. If they can't be equal, it is a type error.",
  },
  'stays-polymorphic': {
    number: 8,
    title: 'What stays general stays polymorphic',
    summary:
      'A type variable that nothing fixes stays a type variable in the final type, so each later use can choose any type for it.',
  },
  annotation: {
    number: null,
    title: 'Written type',
    summary: 'SML works out the type of the code, which must agree with the type written on it.',
  },
  environment: {
    number: null,
    title: 'Defined earlier',
    summary: 'A name defined earlier in the program has the type found for it there.',
  },
  instantiate: {
    number: null,
    title: 'Polymorphic use',
    summary:
      "Each use of a polymorphic value can choose its own types for that value's polymorphic variables.",
  },
  generalize: {
    number: null,
    title: 'Generalize',
    summary:
      'A finished declaration can keep type variables general for later uses, unless they are shared with its surroundings or limited by the value restriction.',
  },
  substitute: {
    number: null,
    title: 'Substitute',
    summary: 'Put everything learned back into the starting type.',
  },
  datatype: {
    number: null,
    title: 'Datatype declaration',
    summary: 'A datatype declaration gives each constructor its type.',
  },
  'equality-type': {
    number: null,
    title: 'Equality type',
    summary: "Using = or <> requires a type that supports equality, written ''a.",
  },
  'overload-default': {
    number: null,
    title: 'Overloading default',
    summary: 'When nothing decides whether +, -, * or < work on int, real or word, SML picks int.',
  },
  'value-restriction': {
    number: null,
    title: 'Value restriction',
    summary:
      'Only a value (a fn, a constant, a constructor applied to values) can be polymorphic. A val bound to a computation, such as a function call, keeps its type variables unknown instead.',
  },
  'recursive-call': {
    number: null,
    title: 'Recursive call',
    summary:
      'Inside its own definition a function is not polymorphic yet: every recursive call has the one type the function started with, as far as it is known.',
  },
  'val-binding': {
    number: null,
    title: 'Val binding',
    summary:
      'In val x = e, the name x has the type of e; with a pattern on the left, as in val (a, b) = e, the pattern has the type of e.',
  },
  'list-elements': {
    number: null,
    title: 'List elements agree',
    summary:
      'All elements of a list have the same type: [a, b, c] has type t list when a, b and c all have type t.',
  },
  tuples: {
    number: null,
    title: 'Tuples and records',
    summary:
      'A tuple has the types of its components, in order: if a : t and b : u, then (a, b) : t * u. A record has the types of its fields.',
  },
  'type-abbreviation': {
    number: null,
    title: 'Type abbreviation',
    summary:
      'type t = ... gives a type a second name: t and the type it stands for are the same type.',
  },
  exception: {
    number: null,
    title: 'Exception declaration',
    summary:
      'exception E gives the constructor E the type exn; exception E of t gives it the type t -> exn.',
  },
  'signature-spec': {
    number: null,
    title: 'Signature spec',
    summary: 'A signature lists the types and values a structure must provide, with their types.',
  },
  'signature-type': {
    number: null,
    title: "The structure's types",
    summary:
      "Each type the signature leaves abstract (type 'a t) stands for the type the structure defines with that name.",
  },
  'signature-match': {
    number: null,
    title: 'Matches the spec',
    summary:
      "A value matches its spec when its type is at least as general: choosing types for its type variables gives the spec's type.",
  },
  opaque: {
    number: null,
    title: 'Opaque ascription (:>)',
    summary:
      'Outside the structure only the signature is visible: its abstract types are new types, and nobody can see what they stand for.',
  },
  'functor-argument': {
    number: null,
    title: 'Functor argument',
    summary:
      "Applying a functor checks the argument against the parameter's signature; the parameter's types become the argument's types.",
  },
};

/** The code a fact is about, with its source text for display ("x div 2"). */
export interface Subject {
  readonly node: NodeId;
  readonly text: string;
}

export type Fact =
  /** A name-resolution error, with no claimed type. */
  | { readonly kind: 'name-error'; readonly subject: Subject; readonly diagnostic: number }

  /** `x : 'a`, `x div 2 : 'b`, `div : int * int -> int`. */
  | { readonly kind: 'has-type'; readonly subject: Subject; readonly type: Type }
  /** `'a = int`. */
  | { readonly kind: 'equal'; readonly left: Type; readonly right: Type }
  /** A final, generalized type: `halved : int -> int`, `size : 'a tree -> int`. */
  | { readonly kind: 'has-scheme'; readonly subject: Subject; readonly scheme: Scheme }
  /** The two types cannot be equal: the line where a type error is found. */
  | {
      readonly kind: 'clash';
      readonly left: Type;
      readonly right: Type;
      /** Index into CheckResult.diagnostics. */
      readonly diagnostic: number;
    };

export interface TraceLine {
  /** 1-based, as in "(3)". Unique within its DecTrace. */
  readonly index: number;
  readonly fact: Fact;
  readonly rule: DerivationRule;
  /** Earlier lines this one follows from ("from (2) and (5)"). */
  readonly from: readonly number[];
  /** Nodes to highlight in the editor while this line is selected. */
  readonly focus: readonly NodeId[];
  /** Short plain-English justification: "x is the input", "definition of div". */
  readonly note: string;
  /**
   * Substitution bindings made at this step (empty for most lines). A
   * binding's `var` may be a record row (the `rest` of a flexible record such
   * as `{a:'c, ...}`); its `to` is then a record holding the fields the row
   * stands for, with its own `rest` (null once the record is closed).
   */
  readonly bindings: readonly Binding[];
  /** The constraint this line states or solves, if any. */
  readonly constraint: ConstraintId | null;
}

/** The derivation for one top-level declaration. */
export interface DecTrace {
  /** The TopDec node. */
  readonly dec: NodeId;
  /** What students see as the heading: "fun halved", "val xs", "datatype 'a tree". */
  readonly title: string;
  readonly lines: readonly TraceLine[];
  /**
   * Display names of the type variables used in this derivation, assigned in
   * order of first appearance ('a, 'b, ''c, ...), so a variable keeps its
   * name on every line.
   */
  readonly varNames: Readonly<Record<TyVarId, string>>;
}
