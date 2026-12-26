(* Mistake: passing a value of one datatype to a function that expects another. *)
datatype shape = Circle of real | Square of real;
datatype color = Red | Green;
fun area (Circle r) = 3.14 * r * r
  | area (Square s) = s * s;
(* error *)
val a = area Red;
(* error *)
val shapes = [Circle 1.0, Red];
(* error *)
fun paint (c : color) = case c of Red => Circle 1.0 | Green => "green";
