(* Mistake: using list functions on strings or string functions on lists. *)
(* error *)
val n = length "hello";
val m = size "hello";
(* error *)
val k = size [1, 2, 3];
(* error *)
val r = rev "abc";
