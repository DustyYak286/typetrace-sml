(* Mistake: an annotation promises a fully polymorphic type, but the code needs a specific one. *)
(* error *)
fun first (xs : 'a list) : 'a = hd xs + 0;
(* error *)
fun toStr (x : 'a) : string = Int.toString x;
fun toStrFixed (x : int) : string = Int.toString x;
(* error *)
val f : 'a -> 'a = fn x => x + 1;
