(* Mistake: a recursive function written with val and fn needs val rec (or fun). *)
(* error *)
val fact = fn n => if n = 0 then 1 else n * fact (n - 1);
val rec factFixed = fn n => if n = 0 then 1 else n * factFixed (n - 1);
