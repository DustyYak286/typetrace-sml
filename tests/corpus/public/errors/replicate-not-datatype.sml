(* Only a datatype can be replicated. int and string are built-in types
   with no constructors; to give one a second name, use type. *)

(* error *)
datatype number = datatype int;

type number = int;
val n : number = 3;
