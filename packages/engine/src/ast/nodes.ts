/**
 * Generic AST helpers that work for every node kind.
 */
import type { AnyNode, NodeId, Program } from '../contracts/ast.js';
import type { Span } from '../contracts/span.js';

function isNode(x: unknown): x is AnyNode {
  return (
    typeof x === 'object' &&
    x !== null &&
    typeof (x as { id?: unknown }).id === 'number' &&
    typeof (x as { span?: unknown }).span === 'object' &&
    typeof (x as { kind?: unknown }).kind === 'string'
  );
}

/**
 * Visit every node of a tree, parents before children, fields in order.
 * Uses its own stack, not recursion: flat code like `a andalso b andalso ...`
 * with thousands of operands is a tree thousands of levels deep.
 */
export function forEachNode(
  root: AnyNode,
  visit: (node: AnyNode, parent: AnyNode | null) => void,
): void {
  const stack: [unknown, AnyNode | null][] = [[root, null]];
  for (let top = stack.pop(); top; top = stack.pop()) {
    const [x, parent] = top;
    if (Array.isArray(x)) {
      for (let k = x.length - 1; k >= 0; k--) stack.push([x[k], parent]);
      continue;
    }
    if (typeof x !== 'object' || x === null) continue;
    const self = isNode(x) ? x : null;
    if (self) visit(self, parent);
    // Pushed last to first, so the first field is visited first.
    const fields = Object.entries(x);
    for (let k = fields.length - 1; k >= 0; k--) {
      const [key, value] = fields[k] as [string, unknown];
      if (key !== 'span') stack.push([value, self ?? parent]);
    }
  }
}

/** Map every node id to its node. */
export function indexNodes(program: Program): Map<NodeId, AnyNode> {
  const out = new Map<NodeId, AnyNode>();
  forEachNode(program, (n) => out.set(n.id, n));
  return out;
}

/** Map every node id to its span. */
export function nodeSpans(program: Program): Map<NodeId, Span> {
  const out = new Map<NodeId, Span>();
  forEachNode(program, (n) => out.set(n.id, n.span));
  return out;
}
