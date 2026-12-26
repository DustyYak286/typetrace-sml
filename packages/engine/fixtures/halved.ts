/**
 * Reference fixture: the exact CheckResult the engine should produce for the
 * worked example `fun halved x = x div 2`.
 *
 * The engine must match it exactly (test/infer/fixtures-engine.test.ts), and
 * the website's tests use it as data.
 */
import type { Program } from '../src/contracts/ast.js';
import type { CheckResult } from '../src/contracts/result.js';
import { emptyEnv } from '../src/contracts/env.js';
import { arrow, monoScheme, tuple, tvar } from '../src/contracts/types.js';
import { intType } from '../src/types/builtins.js';

export const source = 'fun halved x = x div 2\n';

const s = (start: number, end: number) => ({ start, end });

// Offsets: fun=0..3 halved=4..10 x=11 '='=13 x=15 div=17..20 2=21
const program: Program = {
  kind: 'Program',
  id: 0,
  span: s(0, 22),
  decs: [
    {
      kind: 'TopDec',
      id: 1,
      span: s(0, 22),
      topExp: false,
      dec: {
        kind: 'FunDec',
        id: 2,
        span: s(0, 22),
        tyvars: [],
        bindings: [
          {
            kind: 'FunBind',
            id: 3,
            span: s(4, 22),
            name: { kind: 'Ident', id: 4, span: s(4, 10), name: 'halved' },
            clauses: [
              {
                kind: 'FunClause',
                id: 5,
                span: s(4, 22),
                name: { kind: 'Ident', id: 6, span: s(4, 10), name: 'halved' },
                infix: false,
                resultTy: null,
                params: [
                  {
                    kind: 'VarPat',
                    id: 7,
                    span: s(11, 12),
                    opPrefixed: false,
                    name: { kind: 'LongId', id: 8, span: s(11, 12), qualifiers: [], name: 'x' },
                  },
                ],
                body: {
                  kind: 'InfixAppExp',
                  id: 9,
                  span: s(15, 22),
                  op: { kind: 'LongId', id: 10, span: s(17, 20), qualifiers: [], name: 'div' },
                  left: {
                    kind: 'VarExp',
                    id: 11,
                    span: s(15, 16),
                    opPrefixed: false,
                    name: { kind: 'LongId', id: 12, span: s(15, 16), qualifiers: [], name: 'x' },
                  },
                  right: {
                    kind: 'ConstExp',
                    id: 13,
                    span: s(21, 22),
                    value: { type: 'int', text: '2' },
                  },
                },
              },
            ],
          },
        ],
      },
    },
  ],
};

const a = tvar(0); // 'a: the input
const b = tvar(1); // 'b: the result
const intPair = tuple([intType, intType]);
const divType = arrow(intPair, intType);

const provenance = (node: number, span: { start: number; end: number }, traceLine: number) => ({
  node,
  span,
  related: [],
  traceLine,
});

export const result: CheckResult = {
  parse: { program, diagnostics: [], nodeCount: 14 },
  bindings: [
    {
      name: 'halved',
      kind: 'val',
      scheme: monoScheme(arrow(intType, intType)),
      printed: 'int -> int',
      dec: 1,
      span: s(4, 10),
    },
  ],
  traces: [
    {
      dec: 1,
      title: 'fun halved',
      varNames: { 0: "'a", 1: "'b" },
      lines: [
        {
          index: 1,
          fact: { kind: 'has-type', subject: { node: 4, text: 'halved' }, type: arrow(a, b) },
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
          fact: { kind: 'has-type', subject: { node: 9, text: 'x div 2' }, type: b },
          rule: 'inputs-outputs',
          from: [1],
          focus: [9],
          note: 'the body is the result',
          bindings: [],
          constraint: null,
        },
        {
          index: 4,
          fact: { kind: 'has-type', subject: { node: 10, text: 'div' }, type: divType },
          rule: 'known-types',
          from: [],
          focus: [10],
          note: 'definition of div',
          bindings: [],
          constraint: null,
        },
        {
          index: 5,
          fact: { kind: 'has-type', subject: { node: 11, text: 'x' }, type: intType },
          rule: 'known-types',
          from: [4, 3],
          focus: [11],
          note: "x is div's first argument",
          bindings: [],
          constraint: 0,
        },
        {
          index: 6,
          fact: { kind: 'equal', left: a, right: intType },
          rule: 'unify',
          from: [2, 5],
          focus: [7, 11],
          note: 'x cannot have two different types',
          bindings: [{ var: 0, to: intType, cause: 0, seq: 0 }],
          constraint: 0,
        },
        {
          index: 7,
          fact: { kind: 'has-type', subject: { node: 13, text: '2' }, type: intType },
          rule: 'known-types',
          from: [4, 3],
          focus: [13],
          note: "2 is div's second argument",
          bindings: [],
          constraint: 0,
        },
        {
          index: 8,
          fact: { kind: 'has-type', subject: { node: 9, text: 'x div 2' }, type: intType },
          rule: 'known-types',
          from: [4],
          focus: [9],
          note: 'div returns an int',
          bindings: [],
          constraint: 1,
        },
        {
          index: 9,
          fact: { kind: 'equal', left: b, right: intType },
          rule: 'unify',
          from: [3, 8],
          focus: [9],
          note: 'the body cannot have two different types',
          bindings: [{ var: 1, to: intType, cause: 1, seq: 1 }],
          constraint: 1,
        },
        {
          index: 10,
          fact: {
            kind: 'has-scheme',
            subject: { node: 4, text: 'halved' },
            scheme: monoScheme(arrow(intType, intType)),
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
  ],
  nodeTypes: new Map([
    [7, intType],
    [9, intType],
    [10, divType],
    [11, intType],
    [13, intType],
  ]),
  nodeSchemes: new Map([[4, monoScheme(arrow(intType, intType))]]),
  constraints: [
    {
      kind: 'equal',
      id: 0,
      expected: intPair,
      actual: tuple([a, intType]),
      prov: { reason: 'infix-operands', ...provenance(9, s(15, 22), 5) },
    },
    {
      kind: 'equal',
      id: 1,
      expected: b,
      actual: intType,
      prov: { reason: 'fun-result', ...provenance(9, s(15, 22), 8) },
    },
  ],
  solverLog: [
    { var: 0, to: intType, cause: 0, seq: 0 },
    { var: 1, to: intType, cause: 1, seq: 1 },
  ],
  clashes: [],
  diagnostics: [],
  env: emptyEnv,
};
