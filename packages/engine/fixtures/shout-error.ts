/**
 * Reference fixture for a type error: the target shape of an explained
 * diagnostic and of the error view.
 *
 *   fun shout x = x ^ "!"
 *   val n = shout 5
 *
 * SML/NJ says "operator and operand do not agree". We say what conflicts,
 * show the evidence for both sides, rank the suspects and offer a verified
 * fix.
 */
import type { Program } from '../src/contracts/ast.js';
import type { CheckResult } from '../src/contracts/result.js';
import { emptyEnv } from '../src/contracts/env.js';
import { arrow, monoScheme, tuple, tvar } from '../src/contracts/types.js';
import { intType, stringType } from '../src/types/builtins.js';

export const source = 'fun shout x = x ^ "!"\nval n = shout 5\n';

const s = (start: number, end: number) => ({ start, end });
const id = (nid: number, start: number, end: number, name: string) => ({
  kind: 'LongId' as const,
  id: nid,
  span: s(start, end),
  qualifiers: [],
  name,
});

// Line 1: fun=0 shout=4..9 x=10 '='=12 x=14 ^=16 "!"=18..21
// Line 2 starts at 22: val=22 n=26 '='=28 shout=30..35 5=36
const program: Program = {
  kind: 'Program',
  id: 0,
  span: s(0, 37),
  decs: [
    {
      kind: 'TopDec',
      id: 1,
      span: s(0, 21),
      topExp: false,
      dec: {
        kind: 'FunDec',
        id: 2,
        span: s(0, 21),
        tyvars: [],
        bindings: [
          {
            kind: 'FunBind',
            id: 3,
            span: s(4, 21),
            name: { kind: 'Ident', id: 4, span: s(4, 9), name: 'shout' },
            clauses: [
              {
                kind: 'FunClause',
                id: 5,
                span: s(4, 21),
                name: { kind: 'Ident', id: 6, span: s(4, 9), name: 'shout' },
                infix: false,
                resultTy: null,
                params: [
                  {
                    kind: 'VarPat',
                    id: 7,
                    span: s(10, 11),
                    opPrefixed: false,
                    name: id(8, 10, 11, 'x'),
                  },
                ],
                body: {
                  kind: 'InfixAppExp',
                  id: 9,
                  span: s(14, 21),
                  op: id(10, 16, 17, '^'),
                  left: {
                    kind: 'VarExp',
                    id: 11,
                    span: s(14, 15),
                    opPrefixed: false,
                    name: id(12, 14, 15, 'x'),
                  },
                  right: {
                    kind: 'ConstExp',
                    id: 13,
                    span: s(18, 21),
                    value: { type: 'string', text: '"!"' },
                  },
                },
              },
            ],
          },
        ],
      },
    },
    {
      kind: 'TopDec',
      id: 14,
      span: s(22, 37),
      topExp: false,
      dec: {
        kind: 'ValDec',
        id: 15,
        span: s(22, 37),
        tyvars: [],
        bindings: [
          {
            kind: 'ValBind',
            id: 16,
            span: s(26, 37),
            rec: false,
            pat: {
              kind: 'VarPat',
              id: 17,
              span: s(26, 27),
              opPrefixed: false,
              name: id(18, 26, 27, 'n'),
            },
            exp: {
              kind: 'AppExp',
              id: 19,
              span: s(30, 37),
              fn: {
                kind: 'VarExp',
                id: 20,
                span: s(30, 35),
                opPrefixed: false,
                name: id(21, 30, 35, 'shout'),
              },
              arg: { kind: 'ConstExp', id: 22, span: s(36, 37), value: { type: 'int', text: '5' } },
            },
          },
        ],
      },
    },
  ],
};

const a = tvar(0);
const b = tvar(1);
const c = tvar(2);
const strPair = tuple([stringType, stringType]);
const caretType = arrow(strPair, stringType);
const shoutType = arrow(stringType, stringType);
const prov = (
  reason: 'infix-operands' | 'fun-result' | 'app-arg',
  node: number,
  start: number,
  end: number,
  traceLine: number,
) => ({
  reason,
  node,
  span: s(start, end),
  related: [],
  traceLine,
});

const expectedEvidence = {
  summary: 'shout takes a string because its body joins x with "!" using ^',
  steps: [
    {
      constraint: 0,
      reason: 'infix-operands' as const,
      node: 11,
      span: s(14, 15),
      text: 'x is the left operand of ^, and ^ joins two strings, so x : string',
      type: stringType,
    },
    {
      constraint: 2,
      reason: 'app-arg' as const,
      node: 20,
      span: s(30, 35),
      text: 'so shout : string -> string (line 1), and its argument must be a string',
      type: stringType,
    },
  ],
};

const actualEvidence = {
  summary: '5 is an int literal',
  steps: [
    {
      constraint: 2,
      reason: 'app-arg' as const,
      node: 22,
      span: s(36, 37),
      text: '5 is written without quotes, so it is an int',
      type: intType,
    },
  ],
};

export const result: CheckResult = {
  parse: { program, diagnostics: [], nodeCount: 23 },
  bindings: [
    {
      name: 'shout',
      kind: 'val',
      scheme: monoScheme(shoutType),
      printed: 'string -> string',
      dec: 1,
      span: s(4, 9),
    },
  ],
  traces: [
    {
      dec: 1,
      title: 'fun shout',
      varNames: { 0: "'a", 1: "'b" },
      lines: [
        {
          index: 1,
          fact: { kind: 'has-type', subject: { node: 4, text: 'shout' }, type: arrow(a, b) },
          rule: 'start-general',
          from: [],
          focus: [4],
          note: 'start with the most general type',
          bindings: [],
          constraint: null,
        },
        {
          index: 2,
          fact: { kind: 'has-type', subject: { node: 7, text: 'x' }, type: a },
          rule: 'inputs-outputs',
          from: [1],
          focus: [7],
          note: 'x is the input',
          bindings: [],
          constraint: null,
        },
        {
          index: 3,
          fact: { kind: 'has-type', subject: { node: 9, text: 'x ^ "!"' }, type: b },
          rule: 'inputs-outputs',
          from: [1],
          focus: [9],
          note: 'the body is the result',
          bindings: [],
          constraint: null,
        },
        {
          index: 4,
          fact: { kind: 'has-type', subject: { node: 10, text: '^' }, type: caretType },
          rule: 'known-types',
          from: [],
          focus: [10],
          note: 'definition of ^',
          bindings: [],
          constraint: null,
        },
        {
          index: 5,
          fact: { kind: 'has-type', subject: { node: 11, text: 'x' }, type: stringType },
          rule: 'known-types',
          from: [4, 3],
          focus: [11],
          note: 'x is the left operand of ^',
          bindings: [],
          constraint: 0,
        },
        {
          index: 6,
          fact: { kind: 'equal', left: a, right: stringType },
          rule: 'unify',
          from: [2, 5],
          focus: [7, 11],
          note: 'x cannot have two different types',
          bindings: [{ var: 0, to: stringType, cause: 0, seq: 0 }],
          constraint: 0,
        },
        {
          index: 7,
          fact: { kind: 'has-type', subject: { node: 13, text: '"!"' }, type: stringType },
          rule: 'known-types',
          from: [4, 3],
          focus: [13],
          note: '"!" is the right operand of ^',
          bindings: [],
          constraint: 0,
        },
        {
          index: 8,
          fact: { kind: 'has-type', subject: { node: 9, text: 'x ^ "!"' }, type: stringType },
          rule: 'known-types',
          from: [4],
          focus: [9],
          note: '^ returns a string',
          bindings: [],
          constraint: 1,
        },
        {
          index: 9,
          fact: { kind: 'equal', left: b, right: stringType },
          rule: 'unify',
          from: [3, 8],
          focus: [9],
          note: 'the body cannot have two different types',
          bindings: [{ var: 1, to: stringType, cause: 1, seq: 1 }],
          constraint: 1,
        },
        {
          index: 10,
          fact: {
            kind: 'has-scheme',
            subject: { node: 4, text: 'shout' },
            scheme: monoScheme(shoutType),
          },
          rule: 'substitute',
          from: [1, 6, 9],
          focus: [4],
          note: 'substitute into the start',
          bindings: [],
          constraint: null,
        },
      ],
    },
    {
      dec: 14,
      title: 'val n',
      varNames: { 2: "'a" },
      lines: [
        {
          index: 1,
          fact: { kind: 'has-type', subject: { node: 17, text: 'n' }, type: c },
          rule: 'start-general',
          from: [],
          focus: [17],
          note: 'start with the most general type',
          bindings: [],
          constraint: null,
        },
        {
          index: 2,
          fact: { kind: 'has-type', subject: { node: 19, text: 'shout 5' }, type: c },
          rule: 'val-binding',
          from: [1],
          focus: [19],
          note: 'n is bound to shout 5',
          bindings: [],
          constraint: null,
        },
        {
          index: 3,
          fact: { kind: 'has-type', subject: { node: 20, text: 'shout' }, type: shoutType },
          rule: 'environment',
          from: [],
          focus: [20],
          note: 'defined earlier (fun shout, line 1)',
          bindings: [],
          constraint: null,
        },
        {
          index: 4,
          fact: { kind: 'has-type', subject: { node: 22, text: '5' }, type: intType },
          rule: 'literals',
          from: [],
          focus: [22],
          note: '5 is an int',
          bindings: [],
          constraint: null,
        },
        {
          index: 5,
          fact: { kind: 'clash', left: stringType, right: intType, diagnostic: 0 },
          rule: 'unify',
          from: [3, 4],
          focus: [20, 22],
          note: 'shout expects a string, but 5 is an int',
          bindings: [],
          constraint: 2,
        },
      ],
    },
  ],
  nodeTypes: new Map([
    [7, stringType],
    [9, stringType],
    [10, caretType],
    [11, stringType],
    [13, stringType],
    [20, shoutType],
    [22, intType],
  ]),
  nodeSchemes: new Map([[4, monoScheme(shoutType)]]),
  constraints: [
    {
      kind: 'equal',
      id: 0,
      expected: strPair,
      actual: tuple([a, stringType]),
      prov: prov('infix-operands', 9, 14, 21, 5),
    },
    {
      kind: 'equal',
      id: 1,
      expected: b,
      actual: stringType,
      prov: prov('fun-result', 9, 14, 21, 8),
    },
    {
      kind: 'equal',
      id: 2,
      expected: stringType,
      actual: intType,
      prov: prov('app-arg', 19, 30, 37, 5),
    },
  ],
  solverLog: [
    { var: 0, to: stringType, cause: 0, seq: 0 },
    { var: 1, to: stringType, cause: 1, seq: 1 },
  ],
  clashes: [{ kind: 'mismatch', constraint: 2, left: stringType, right: intType, path: [] }],
  diagnostics: [
    {
      severity: 'error',
      phase: 'type',
      code: 'ARG_MISMATCH',
      span: s(30, 37),
      message: 'shout expects a string, but 5 is an int',
      detail:
        'shout has type string -> string because its body uses x ^ "!" (line 1), and ^ joins two strings. ' +
        'Here it is applied to 5, which is an int.',
      conflict: { expected: stringType, actual: intType, expectedEvidence, actualEvidence },
      suspects: [
        {
          node: 22,
          span: s(36, 37),
          score: 0.6,
          rationale: 'The argument 5 is an int, but shout was written for strings.',
        },
        {
          node: 9,
          span: s(14, 21),
          score: 0.4,
          rationale:
            'If shout was meant to take an int, its body x ^ "!" is what makes it take a string.',
        },
      ],
      fixes: [
        {
          title: 'Turn 5 into a string: shout (Int.toString 5)',
          edits: [{ span: s(36, 37), newText: '(Int.toString 5)' }],
          verified: true,
          confidence: 'possible',
          suspect: 0,
          action: 'Turn 5 into a string',
        },
        {
          title: 'Pass a string literal: shout "5"',
          edits: [{ span: s(36, 37), newText: '"5"' }],
          verified: true,
          confidence: 'possible',
          suspect: 0,
          action: 'Pass a string literal',
        },
      ],
      traceRef: { dec: 14, line: 5 },
      smlnjMessage:
        "operator and operand do not agree [overload - bad instantiation]\n  operator domain: string\n  operand:         'Z[INT]\n  in expression: shout 5",
    },
  ],
  env: emptyEnv,
};
