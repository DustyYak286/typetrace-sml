(* Mistake: treating the result of explode (a char list) as a string, or the reverse. *)
(* error *)
fun firstChar (s : string) = hd s;
fun firstCharFixed s = hd (explode s);
(* error *)
val n = size (explode "abc");
(* error *)
val w = implode "abc";
