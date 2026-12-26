(* Mistake: leaving out the parentheses around a constructor pattern with arguments. *)
datatype shape = Circle of real | Square of real;
(* error *)
fun area Circle r = 3.14 * r * r
  | area Square s = s * s;
fun areaFixed (Circle r) = 3.14 * r * r
  | areaFixed (Square s) = s * s;
