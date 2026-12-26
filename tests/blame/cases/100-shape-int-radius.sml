(* @bug "2" @fix "2.0"
   @mistake "gives a real constructor an int" *)
datatype shape = Circle of real | Square of real;
fun area (Circle r) = 3.14 * r * r
  | area (Square s) = s * s;
val a = area (Circle 2);
