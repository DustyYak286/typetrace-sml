/**
 * The core elaborator as module elaboration (src/modules) sees it.
 *
 * - `elabDec`: one core declaration (val, fun, type, datatype, exception,
 *   local, open, fixity) inside a structure body, in a given environment;
 *   returns what it binds, with types resolved. Overloading defaults and the
 *   value restriction are settled per declaration, as SML/NJ does.
 * - `freshStamp`, `freshVar`: new type constructor stamps and type variable
 *   ids from the same counters the core uses, so nothing collides.
 *
 * Long identifiers are looked up through `Env`/`StructureEnv` (see env.ts);
 * schemes are instantiated by the core when a value is used.
 */
import type { CoreApi, Supply } from '../modules/index.js';
import type { Elaborator } from './elaborate.js';
import { GENERIC_LEVEL } from './solver.js';

export type { CoreApi, Supply };

export function coreApi(el: Elaborator): CoreApi & Supply {
  return {
    elabDec: (dec, env, path) => el.elabCoreDecIn(dec, env, path),
    freshStamp: () => el.freshStamp(),
    // Module code uses these ids only inside schemes and type functions.
    freshVar: () => el.solver.freshId(GENERIC_LEVEL),
  };
}
