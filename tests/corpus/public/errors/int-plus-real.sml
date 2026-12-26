(* Mistake: adding an int and a real without converting. *)
fun area r = 3.14 * r * r;
(* error *)
val a = area 2;
(* error *)
fun total (n : int, x : real) = n + x;
fun totalFixed (n : int, x : real) = real n + x;
