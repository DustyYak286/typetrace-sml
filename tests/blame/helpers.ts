import type { CheckResult } from '../../packages/engine/src/contracts/result.js';
import type { ExplainInput } from '../../packages/engine/src/explain/index.js';

/** The explainer's input, taken from a CheckResult (fixtures or the engine). */
export function inputOf(source: string, r: CheckResult): ExplainInput {
  return {
    source,
    program: r.parse.program!,
    constraints: r.constraints,
    solverLog: r.solverLog,
    clashes: r.clashes,
    nodeTypes: r.nodeTypes,
    env: r.env,
    traces: r.traces,
  };
}
