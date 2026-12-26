(* Type annotations on patterns, results, expressions and explicit type variables. *)
fun square (x : int) = x * x;
fun half (x : real) : real = x / 2.0;
fun length' (xs : 'a list) : int =
  case xs of
    [] => 0
  | _ :: rest => 1 + length' rest;
fun 'a ident (x : 'a) : 'a = x;
fun ('a, 'b) swap (p : 'a * 'b) : 'b * 'a = (#2 p, #1 p);
val empty : int list = [];
val nothing : string option = NONE;
val f : int -> int = fn x => x + 1;
val pair = (3 : int, "x" : string);
fun firstOf (x :: _ : 'a list) = SOME x
  | firstOf [] = NONE;
fun apply (g : 'a -> 'b) (x : 'a) : 'b = g x;
val n = apply (fn s => size s) "four";
