/**
 * A stand-in for the core elaborator, just enough to test structures
 * and functors before the real one exists: `val x = (... : ty)` takes the
 * annotation's type, `val x = y` copies y's type, and `type`, `datatype` and
 * `exception` declarations bind what they declare.
 */
import type { Dec } from '../../src/contracts/ast.js';
import type { Env, StructureEnv } from '../../src/contracts/env.js';
import { arrow, type TyCon, type Type, type VarType } from '../../src/contracts/types.js';
import { exnType } from '../../src/types/builtins.js';
import type { Diagnostics } from '../../src/modules/diag.js';
import { EnvBuilder, lookupLongValue, scopeOf } from '../../src/modules/env.js';
import type { CoreApi } from '../../src/modules/structure.js';
import type { Supply } from '../../src/modules/supply.js';
import { elabTy, implicitTyVars, strictTyVars, tyvarType } from '../../src/modules/tyexp.js';

export function fakeCore(supply: Supply, diags: Diagnostics): CoreApi {
  return {
    elabDec(dec: Dec, env: Env, path: readonly string[]): StructureEnv {
      const out = new EnvBuilder();
      const scope = () => scopeOf(env, out.build());
      switch (dec.kind) {
        case 'ValDec':
          for (const b of dec.bindings) {
            if (b.pat.kind !== 'VarPat') throw new Error('fake core: only val x = ...');
            const name = b.pat.name.name;
            if (b.exp.kind === 'AnnotExp') {
              const tv = implicitTyVars();
              const body = elabTy(b.exp.ty, scope(), tv, supply, diags);
              out.setValue(name, {
                scheme: { quantified: [...tv.vars.values()].map((v) => v.id), body },
                status: 'var',
                origin: b.pat.id,
                siblings: null,
              });
            } else if (b.exp.kind === 'VarExp') {
              const r = lookupLongValue(scope(), b.exp.name);
              if (!r.ok) {
                diags.add({
                  code: 'UNBOUND_VALUE',
                  span: b.exp.span,
                  message: `unbound ${b.exp.name.name}`,
                  detail: '',
                  smlnj: null,
                });
                continue;
              }
              out.setValue(name, { ...r.value, status: 'var', origin: b.pat.id, siblings: null });
            } else throw new Error('fake core: only annotated or variable expressions');
          }
          return out.build();
        case 'TypeDec':
          for (const t of dec.bindings) {
            const params: [string, VarType][] = t.tyvars.map((v) => [
              v.name,
              tyvarType(supply.freshVar(), v.name),
            ]);
            const body = elabTy(
              t.ty,
              scope(),
              strictTyVars(params, 'type declaration'),
              supply,
              diags,
            );
            out.setType(t.name.name, {
              params: params.map(([, v]) => v.id),
              body,
              tycon: null,
              constructors: [],
              origin: t.name.id,
            });
          }
          return out.build();
        case 'DatatypeDec':
          for (const d of dec.bindings) {
            const params: [string, VarType][] = d.tyvars.map((v) => [
              v.name,
              tyvarType(supply.freshVar(), v.name),
            ]);
            const tc: TyCon = {
              name: d.name.name,
              stamp: supply.freshStamp(),
              arity: params.length,
              path,
              equality: 'ifArgs',
            };
            const result: Type = { tag: 'con', con: tc, args: params.map(([, v]) => v) };
            const names = d.constructors.map((c) => c.name.name);
            out.setType(d.name.name, {
              params: params.map(([, v]) => v.id),
              body: result,
              tycon: tc,
              constructors: names,
              origin: d.name.id,
            });
            for (const c of d.constructors) {
              const t = c.arg
                ? arrow(
                    elabTy(c.arg, scope(), strictTyVars(params, 'datatype'), supply, diags),
                    result,
                  )
                : result;
              out.setValue(c.name.name, {
                scheme: { quantified: params.map(([, v]) => v.id), body: t },
                status: 'con',
                origin: c.name.id,
                siblings: names,
              });
            }
          }
          return out.build();
        case 'ExceptionDec':
          for (const e of dec.bindings) {
            if (e.kind !== 'ExNew') throw new Error('fake core: only new exceptions');
            const t = e.arg
              ? arrow(elabTy(e.arg, scope(), implicitTyVars(), supply, diags), exnType)
              : exnType;
            out.setValue(e.name.name, {
              scheme: { quantified: [], body: t },
              status: 'exn',
              origin: e.name.id,
              siblings: null,
            });
          }
          return out.build();
        default:
          throw new Error(`fake core: ${dec.kind} not supported`);
      }
    },
  };
}
