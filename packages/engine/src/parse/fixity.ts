/**
 * Fixity environment for the parser, and resolution of infix sequences.
 *
 * Fixity is lexically scoped: `infix` inside `let` lasts until its `end`, inside
 * `local d1 in d2 end` the fixities of d2 are exported and those of d1 are not,
 * and fixities inside `struct ... end` never leave the structure.
 */
import { TOP_LEVEL } from '../basis/basis.js';

export interface Fixity {
  readonly assoc: 'left' | 'right';
  readonly prec: number;
}

/** A change made by a fixity declaration: a new fixity, or null for `nonfix`. */
export type FixityChange = readonly [name: string, fixity: Fixity | null];

export function initialFixities(): Map<string, Fixity> {
  const out = new Map<string, Fixity>();
  for (const v of TOP_LEVEL) if (v.infix) out.set(v.name, v.infix);
  return out;
}

export class FixityEnv {
  private current: Map<string, Fixity>;
  /** One log per open `local ... in` body, recording the changes it exports. */
  private readonly logs: FixityChange[][] = [];

  constructor(initial: Map<string, Fixity> = initialFixities()) {
    this.current = initial;
  }

  get(name: string): Fixity | undefined {
    return this.current.get(name);
  }

  set(name: string, fixity: Fixity | null): void {
    if (fixity) this.current.set(name, fixity);
    else this.current.delete(name);
    this.logs[this.logs.length - 1]?.push([name, fixity]);
  }

  /** Run `body` in a scope whose fixity declarations are forgotten afterwards (let, struct). */
  scoped<T>(body: () => T): T {
    const saved = new Map(this.current);
    this.logs.push([]);
    try {
      return body();
    } finally {
      this.logs.pop();
      this.current = saved;
    }
  }

  /**
   * `local d1 in d2 end`: d1's fixities are visible in d2 only, d2's are exported.
   * `locals` and `body` are parsed in order.
   */
  local<A, B>(locals: () => A, body: () => B): [A, B] {
    const saved = new Map(this.current);
    let a: A;
    let changes: FixityChange[] = [];
    this.logs.push([]);
    try {
      a = locals();
      this.logs.pop();
      changes = [];
      this.logs.push(changes);
      const b = body();
      return [a, b];
    } finally {
      this.logs.pop();
      this.current = saved;
      for (const [name, fixity] of changes) this.set(name, fixity);
    }
  }
}

/**
 * Resolve `x0 op1 x1 op2 x2 ... opn xn` by precedence; equal precedence groups
 * by associativity. Mixed associativity at equal precedence groups to the left
 * (as SML/NJ does) and is reported through `onMixed`.
 */
export function resolveInfix<T, O extends { readonly fixity: Fixity }>(
  operands: readonly T[],
  ops: readonly O[],
  combine: (op: O, left: T, right: T) => T,
  onMixed: (a: O, b: O) => void,
): T {
  const out: T[] = [operands[0] as T];
  const stack: O[] = [];
  const reduce = () => {
    const op = stack.pop() as O;
    const right = out.pop() as T;
    const left = out.pop() as T;
    out.push(combine(op, left, right));
  };
  ops.forEach((op, i) => {
    for (;;) {
      const top = stack[stack.length - 1];
      if (!top) break;
      const a = top.fixity;
      const b = op.fixity;
      if (a.prec > b.prec) reduce();
      else if (a.prec === b.prec) {
        if (a.assoc !== b.assoc) onMixed(top, op);
        if (a.assoc === 'right' && b.assoc === 'right') break;
        reduce();
      } else break;
    }
    stack.push(op);
    out.push(operands[i + 1] as T);
  });
  while (stack.length > 0) reduce();
  return out[0] as T;
}
