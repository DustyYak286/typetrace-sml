(* Exception replications print the name on the right of the declaration. *)
exception Problem of int;
exception Alias = Problem;
exception Again = Alias;
exception Subscript = Subscript;
