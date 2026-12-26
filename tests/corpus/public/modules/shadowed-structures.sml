(* Redefining a structure: old values keep their old (now hidden) types, as SML/NJ prints them. *)
structure A = struct datatype t = T of int val mk = T end;
val a1 = A.mk 3;
structure A = struct datatype t = U end;
val a2 = a1;
val a3 = A.U;
structure Outer = struct structure Inner = struct datatype e = E val e = E end val pair = (Inner.e, 1) end;
val op1 = Outer.pair;
open Outer;
val op2 = pair;
val op3 = Inner.E;
open Inner;
val op4 = E;
structure Ab = struct type pair = int * string val p : pair = (1, "a") end;
val ab = Ab.p;
local structure Hidden = struct datatype h = H end in val hidden = Hidden.H end;
