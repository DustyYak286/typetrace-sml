(* Mistake: mixing up characters (#"a") and strings ("a"). *)
(* error *)
val s = "a" ^ #"b";
(* error *)
fun startsWithA s = String.sub (s, 0) = "a";
fun startsWithAFixed s = String.sub (s, 0) = #"a";
(* error *)
val c : char = "c";
