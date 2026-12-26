/**
 * Fresh names for module elaboration: type constructor stamps and type
 * variable ids. They must come from the same counters as the core
 * elaborator's, so once inference's core API is in, `check` passes
 * its supply in; `counterSupply` is for tests and standalone use.
 */
import type { TyVarId } from '../contracts/types.js';
import { FIRST_USER_STAMP } from '../types/builtins.js';

export interface Supply {
  freshStamp(): number;
  freshVar(): TyVarId;
}

export function counterSupply(firstStamp = FIRST_USER_STAMP, firstVar = 0): Supply {
  let stamp = firstStamp;
  let v = firstVar;
  return {
    freshStamp: () => stamp++,
    freshVar: () => v++,
  };
}
