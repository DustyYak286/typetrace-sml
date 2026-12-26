(* Mistake: the pattern of a val has another shape than the value it is bound to. *)
(* error *)
val (a, b) = 1;
(* error *)
val (c, d) = (1, 2, 3);
val (c2, d2, e2) = (1, 2, 3);
(* error *)
val {x, y} = 1;
val {x = x2, y = y2} = {x = 1, y = 2};
(* error *)
val (f : int, g) = (true, 2);
val (f2 : int, g2) = (1, 2);
