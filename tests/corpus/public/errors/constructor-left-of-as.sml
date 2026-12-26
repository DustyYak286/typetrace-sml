(* In `x as pattern`, x names the whole value, so it must be a variable.
   Writing the constructor first is a common slip. *)

(* error *)
fun firstOrEmpty (nil as xs) = xs
  | firstOrEmpty (x :: _) = [x];

(* Fine: the variable comes first. *)
fun firstOrEmpty' (xs as nil) = xs
  | firstOrEmpty' (x :: _) = [x];

datatype light = Red | Green;

(* error *)
val stop = fn (Red as l) => l | Green => Red;
