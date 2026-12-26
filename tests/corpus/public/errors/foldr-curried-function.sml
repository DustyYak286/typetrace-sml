(* Mistake: giving foldl/foldr a curried function; they need one that takes a pair. *)
(* error *)
val total = foldr (fn x => fn acc => x + acc) 0 [1, 2, 3];
val totalFixed = foldr (fn (x, acc) => x + acc) 0 [1, 2, 3];
(* error *)
val wrongOrder = foldl (op +) [1, 2, 3] 0;
