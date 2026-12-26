(* Mistake: passing a function whose type does not fit the higher-order function's other arguments. *)
(* error *)
val lens = map size [1, 2, 3];
(* error *)
val incs = map (fn x => x + 1) ["a", "b"];
(* error *)
val evens = List.filter (fn x => x mod 2) [1, 2, 3];
val evensFixed = List.filter (fn x => x mod 2 = 0) [1, 2, 3];
