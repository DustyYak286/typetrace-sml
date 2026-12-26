(* The datatype for these shapes was never declared, so Circle and Rect
   are not constructors. A pattern like Circle r then binds nothing, and
   every use of r is an unbound name too. *)

(* error *)
fun area (Circle r) = 3.14 * r * r
  | area (Rect (w, h)) = w * h;

(* error: NONE takes no argument, so x is not bound either. *)
fun first (NONE x) = x
  | first (SOME y) = y;

datatype shape = Circle of real | Rect of real * real;

fun area' (Circle r) = 3.14 * r * r
  | area' (Rect (w, h)) = w * h;
