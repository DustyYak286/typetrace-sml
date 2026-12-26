(* Mistake: parentheses around the variable before as. Write x as p, or
   x : t as p, with no parentheses before as. *)
(* error *)
fun swap ((p) as (a, b)) = (b, a, p);
(* error *)
val (whole : int * int) as (c, d) = (1, 2);
fun swap' (p as (a, b)) = (b, a, p);
val whole' : int * int as (c', d') = (1, 2);
