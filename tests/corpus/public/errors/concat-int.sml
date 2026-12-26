(* Mistake: joining a string and an int with ^ without Int.toString. *)
(* error *)
fun label (n : int) = "item " ^ n;
fun labelFixed n = "item " ^ Int.toString n;
fun tag n = "item " ^ n;
(* error *)
val t = tag 3;
(* error *)
val msg = "total: " ^ 3 + 4;
