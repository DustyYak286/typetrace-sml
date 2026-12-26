/**
 * @typetrace/engine public API.
 *
 *   import { check, printScheme } from '@typetrace/engine';
 *   const result = check('fun halved x = x div 2');
 */
export * from './contracts/span.js';
export type * from './contracts/ast.js';
export * from './contracts/types.js';
export type * from './contracts/constraints.js';
export * from './contracts/trace.js';
export type * from './contracts/diagnostics.js';
export * from './contracts/env.js';
export type * from './contracts/result.js';

export { TypeNamer, printType, printScheme, typeToTerm, type PrintOptions } from './types/print.js';
export {
  parseTypeTerm,
  printTypeTerm,
  canonicalize,
  normalizeTypeString,
  tyvarName,
  type TypeTerm,
} from './types/term.js';
export * from './types/builtins.js';
export { NotImplementedError } from './errors.js';
export { forEachNode, indexNodes, nodeSpans } from './ast/nodes.js';

export { parse } from './parse/index.js';
export { check } from './check/index.js';
export { explainClashes, type ExplainInput } from './explain/index.js';
