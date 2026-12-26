(* Mistake: true, false, nil, ::, ref and it cannot name a new constructor
   or exception. *)
(* error *)
datatype answer = true | false | maybe;
(* error *)
datatype 'a stack = nil | Push of 'a * 'a stack;
(* error *)
datatype cell = ref of int;
(* error *)
exception it;
(* error *)
exception nil of string;
(* error *)
exception Oops = SOME;
datatype ok = True | False | Nil;
exception Ref of int;
fun it x = x + 1;
