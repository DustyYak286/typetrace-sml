(* Matches that do not cover every case compile with a warning, not an error. *)
fun head (x :: _) = x;
fun fromSome (SOME x) = x;
fun firstTwo [a, b] = (a, b);
val (q, r) = (17 div 5, 17 mod 5);
val SOME v = SOME 3;
val x :: rest = [1, 2, 3];
fun describe 0 = "zero"
  | describe 1 = "one";
fun color "red" = 1
  | color "green" = 2;
datatype dir = N | E | S | W;
fun turn N = E
  | turn E = S
  | turn S = W;
val h = head [4, 5];
