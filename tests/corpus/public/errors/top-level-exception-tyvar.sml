(* An exception declared outside every function must have a fixed type:
   'a would have to stand for one type for the rest of the program. *)

(* error *)
exception Wrapped of 'a;

(* error: the let is not inside a function, so this is still top level. *)
val count = let exception Box of 'a list in 0 end;

(* Fine: a specific type. *)
exception Code of int;

(* Fine: inside a function, 'a is the function's type variable. *)
fun wrap x = let exception Box of 'a in (raise Box x) handle Box y => [y] end;
