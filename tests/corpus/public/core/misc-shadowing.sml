(* Later declarations shadow earlier ones; earlier closures keep the old value. *)
val x = 1;
fun getX () = x;
val x = "now a string";
val stillOne = getX ();
val y = x ^ "!";
fun f n = n + 1;
fun g n = f n * 2;
fun f n = n - 1;
val usesOld = g 10;
val usesNew = f 10;
datatype t = A | B;
val a = A;
datatype t = A | C;
val a2 = A;
val list = [1, 2];
val list = "shadowed list";
