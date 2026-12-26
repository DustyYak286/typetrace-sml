(* Mistake: calling map or filter with tupled arguments (they are curried). *)
(* error *)
val doubled = map (fn x => x * 2, [1, 2, 3]);
val doubledFixed = map (fn x => x * 2) [1, 2, 3];
(* error *)
val evens = List.filter ((fn x => x mod 2 = 0), [1, 2, 3]);
