/**
 * TypeTerm: a plain syntax tree for SML types, independent of the main parser.
 *
 * Used to (1) read types printed by SML/NJ in the differential tests,
 * (2) write the Basis signatures as text, and (3) print engine types in the
 * exact SML/NJ format. Comparisons go through `normalizeTypeString`, which
 * renames type variables canonically so 'a vs 'b naming never causes a
 * false mismatch.
 */

export type TypeTerm =
  | { readonly k: 'var'; readonly name: string }
  | {
      readonly k: 'con';
      readonly path: readonly string[];
      readonly name: string;
      readonly args: readonly TypeTerm[];
    }
  | { readonly k: 'arrow'; readonly from: TypeTerm; readonly to: TypeTerm }
  | { readonly k: 'tuple'; readonly elems: readonly TypeTerm[] }
  | {
      readonly k: 'record';
      readonly fields: readonly { readonly label: string; readonly type: TypeTerm }[];
      /** A flexible record whose remaining fields are unknown, printed `{a:int, ...}`. */
      readonly flexible?: boolean;
    };

// ---------------------------------------------------------------------------
// Printing (SML/NJ conventions)
// ---------------------------------------------------------------------------

/**
 * Print a type the way SML/NJ does: `*` binds tighter than `->`, `->` groups
 * to the right, type application is postfix and binds tightest, unit is
 * `unit`, records are `{a:int, b:string}`.
 */
export function printTypeTerm(t: TypeTerm): string {
  return printArrowLevel(t);
}

function printArrowLevel(t: TypeTerm): string {
  if (t.k === 'arrow') {
    const left = t.from.k === 'arrow' ? `(${printArrowLevel(t.from)})` : printTupleLevel(t.from);
    return `${left} -> ${printArrowLevel(t.to)}`;
  }
  return printTupleLevel(t);
}

function printTupleLevel(t: TypeTerm): string {
  if (t.k === 'tuple') {
    return t.elems
      .map((e) =>
        e.k === 'arrow' || e.k === 'tuple' ? `(${printArrowLevel(e)})` : printAppLevel(e),
      )
      .join(' * ');
  }
  return printAppLevel(t);
}

function printAppLevel(t: TypeTerm): string {
  switch (t.k) {
    case 'var':
      return t.name;
    case 'con': {
      const name = [...t.path, t.name].join('.');
      if (t.args.length === 0) return name;
      if (t.args.length === 1) {
        const a = t.args[0] as TypeTerm;
        const arg =
          a.k === 'arrow' || a.k === 'tuple' ? `(${printArrowLevel(a)})` : printAppLevel(a);
        return `${arg} ${name}`;
      }
      // SML/NJ prints multi-argument applications without a space: ('a,'b) forkTree.
      return `(${t.args.map(printArrowLevel).join(',')}) ${name}`;
    }
    case 'record': {
      const parts = t.fields.map((f) => `${f.label}:${printArrowLevel(f.type)}`);
      if (t.flexible) return `{${[...parts, '...'].join(', ')}}`;
      if (parts.length === 0) return 'unit';
      return `{${parts.join(', ')}}`;
    }
    case 'arrow':
    case 'tuple':
      return `(${printArrowLevel(t)})`;
  }
}

// ---------------------------------------------------------------------------
// Parsing
// ---------------------------------------------------------------------------

type Tok =
  | { t: 'tyvar'; v: string }
  | { t: 'id'; path: string[]; name: string }
  | { t: 'sym'; v: '->' | '*' | '(' | ')' | ',' | '{' | '}' | ':' };

function tokenize(src: string): Tok[] {
  const out: Tok[] = [];
  let i = 0;
  const isAlnum = (c: string) => /[A-Za-z0-9_']/.test(c);
  while (i < src.length) {
    const c = src[i] as string;
    if (/\s/.test(c)) {
      i++;
    } else if (src.startsWith('->', i)) {
      out.push({ t: 'sym', v: '->' });
      i += 2;
    } else if ('*(),{}:'.includes(c)) {
      out.push({ t: 'sym', v: c as '*' });
      i++;
    } else if (c === "'") {
      let j = i;
      while (j < src.length && isAlnum(src[j] as string)) j++;
      out.push({ t: 'tyvar', v: src.slice(i, j) });
      i = j;
    } else if (/[A-Za-z0-9_?]/.test(c)) {
      // Long identifier: segments separated by dots. `?` appears in SML/NJ's
      // dummy types (?.X1) and in hidden paths (?.tree).
      const parts: string[] = [];
      let j = i;
      for (;;) {
        const start = j;
        if (src[j] === '?') j++;
        else while (j < src.length && isAlnum(src[j] as string)) j++;
        if (j === start) throw new Error(`Bad type syntax at ${start} in: ${src}`);
        parts.push(src.slice(start, j));
        if (src[j] === '.' && j + 1 < src.length && /[A-Za-z0-9_?]/.test(src[j + 1] as string)) j++;
        else break;
      }
      out.push({ t: 'id', path: parts.slice(0, -1), name: parts[parts.length - 1] as string });
      i = j;
    } else {
      throw new Error(`Unexpected character '${c}' in type: ${src}`);
    }
  }
  return out;
}

/** Parse an SML type, e.g. "('a * 'b -> 'b) -> 'b -> 'a list -> 'b". Throws on bad syntax. */
export function parseTypeTerm(src: string): TypeTerm {
  const toks = tokenize(src);
  let pos = 0;
  const peek = (): Tok | undefined => toks[pos];
  const isSym = (v: string) => {
    const t = peek();
    return t !== undefined && t.t === 'sym' && t.v === v;
  };
  const expectSym = (v: string) => {
    if (!isSym(v)) throw new Error(`Expected '${v}' at token ${pos} in type: ${src}`);
    pos++;
  };

  function ty(): TypeTerm {
    const left = tupleTy();
    if (isSym('->')) {
      pos++;
      return { k: 'arrow', from: left, to: ty() };
    }
    return left;
  }

  function tupleTy(): TypeTerm {
    const first = appTy();
    if (!isSym('*')) return first;
    const elems = [first];
    while (isSym('*')) {
      pos++;
      elems.push(appTy());
    }
    return { k: 'tuple', elems };
  }

  function appTy(): TypeTerm {
    let t = atom();
    for (;;) {
      const n = peek();
      if (n && n.t === 'id') {
        pos++;
        t = { k: 'con', path: n.path, name: n.name, args: [t] };
      } else return t;
    }
  }

  function atom(): TypeTerm {
    const n = peek();
    if (!n) throw new Error(`Unexpected end of type: ${src}`);
    if (n.t === 'tyvar') {
      pos++;
      return { k: 'var', name: n.v };
    }
    if (n.t === 'id') {
      pos++;
      if (n.path.length === 0 && n.name === 'unit') return { k: 'record', fields: [] };
      return { k: 'con', path: n.path, name: n.name, args: [] };
    }
    if (n.v === '(') {
      pos++;
      const first = ty();
      if (isSym(',')) {
        const args = [first];
        while (isSym(',')) {
          pos++;
          args.push(ty());
        }
        expectSym(')');
        const c = peek();
        if (!c || c.t !== 'id')
          throw new Error(`Expected a type constructor after (${args.length} args) in: ${src}`);
        pos++;
        return { k: 'con', path: c.path, name: c.name, args };
      }
      expectSym(')');
      return first;
    }
    if (n.v === '{') {
      pos++;
      const fields: { label: string; type: TypeTerm }[] = [];
      if (!isSym('}')) {
        for (;;) {
          const l = peek();
          if (!l || l.t !== 'id') throw new Error(`Expected a record label in: ${src}`);
          pos++;
          expectSym(':');
          fields.push({ label: l.name, type: ty() });
          if (isSym(',')) pos++;
          else break;
        }
      }
      expectSym('}');
      if (fields.length === 0) return { k: 'record', fields: [] };
      // A record with labels exactly 1..n (n >= 2) is a tuple.
      const sorted = [...fields].sort((a, b) => compareLabelText(a.label, b.label));
      if (sorted.length >= 2 && sorted.every((f, i) => f.label === String(i + 1))) {
        return { k: 'tuple', elems: sorted.map((f) => f.type) };
      }
      return { k: 'record', fields: sorted };
    }
    throw new Error(`Unexpected '${n.v}' in type: ${src}`);
  }

  const result = ty();
  if (pos !== toks.length) throw new Error(`Trailing tokens in type: ${src}`);
  return result;
}

function compareLabelText(a: string, b: string): number {
  const na = /^[1-9][0-9]*$/.test(a);
  const nb = /^[1-9][0-9]*$/.test(b);
  if (na && nb) return Number(a) - Number(b);
  if (na) return -1;
  if (nb) return 1;
  return a < b ? -1 : a > b ? 1 : 0;
}

// ---------------------------------------------------------------------------
// Canonical naming
// ---------------------------------------------------------------------------

/**
 * 'a, 'b, ..., 'z, 'ba, 'bb, ... as SML/NJ names them: the index in base 26
 * with the digits a to z (equality variables get a second quote).
 */
export function tyvarName(index: number, eq: boolean): string {
  let letters = '';
  let n = index;
  do {
    letters = String.fromCharCode(97 + (n % 26)) + letters;
    n = Math.floor(n / 26);
  } while (n > 0);
  return `${eq ? "''" : "'"}${letters}`;
}

/**
 * Rename type variables in order of first appearance ('a, 'b, ...; equality
 * variables keep their extra quote and share the counter), and SML/NJ dummy
 * types (?.X1, ?.X2, ...) likewise. Two types are alpha-equivalent iff their
 * canonical forms print identically.
 */
export function canonicalize(t: TypeTerm): TypeTerm {
  const vars = new Map<string, string>();
  const dummies = new Map<string, string>();
  const go = (u: TypeTerm): TypeTerm => {
    switch (u.k) {
      case 'var': {
        let n = vars.get(u.name);
        if (n === undefined) {
          n = tyvarName(vars.size, u.name.startsWith("''"));
          vars.set(u.name, n);
        }
        return { k: 'var', name: n };
      }
      case 'con': {
        if (
          u.path.length === 1 &&
          u.path[0] === '?' &&
          /^X[0-9]+$/.test(u.name) &&
          u.args.length === 0
        ) {
          let n = dummies.get(u.name);
          if (n === undefined) {
            n = `X${dummies.size + 1}`;
            dummies.set(u.name, n);
          }
          return { k: 'con', path: ['?'], name: n, args: [] };
        }
        return { ...u, args: u.args.map(go) };
      }
      case 'arrow':
        return { k: 'arrow', from: go(u.from), to: go(u.to) };
      case 'tuple':
        return { k: 'tuple', elems: u.elems.map(go) };
      case 'record':
        return { k: 'record', fields: u.fields.map((f) => ({ label: f.label, type: go(f.type) })) };
    }
  };
  return go(t);
}

/** Parse, canonicalize and re-print. Throws on unparsable input. */
export function normalizeTypeString(src: string): string {
  return printTypeTerm(canonicalize(parseTypeTerm(src)));
}
