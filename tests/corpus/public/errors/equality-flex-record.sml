(* Mistake: = needs every field of a record to admit equality, also the
   fields that only become known after the comparison. *)
fun ok x = (#a x, x = x, x : {a : int, b : string});
(* error *)
fun real x = (#a x, x = x, x : {a : int, b : real});
(* error *)
fun func x = (x = x, #a x, x : {a : int, b : int -> int});
fun later x = (x = x, #name x, x : {name : string, age : int});
