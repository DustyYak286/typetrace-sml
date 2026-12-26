(* Polymorphic functions: each use can choose its own types. *)
fun halved x = x div 2;
datatype 'a rope = Nil | Piece of 'a | Join of 'a rope * 'a rope;
fun pieces Nil = 0
  | pieces (Piece _) = 1
  | pieces (Join (a, b)) = pieces a + pieces b;
fun flip Nil = Nil
  | flip (Piece x) = Piece x
  | flip (Join (a, b)) = Join (flip b, flip a);
fun total (r : int rope) : int =
  case r of Nil => 0 | Piece n => n | Join (a, b) => total b + total a;
fun onto (Nil, acc) = acc
  | onto (Piece x, acc) = x :: acc
  | onto (Join (a, b), acc) = onto (a, onto (b, acc));
fun left (p : 'a, q : 'b) : 'a = p;
fun same (v : 'a) : 'a = v;
fun swap (p, q) = (q, p);
datatype ('k, 'v) trail = Stop of 'k | Step of 'v * ('k, 'v) trail;
type numbers = int rope;
type 'a loop = ('a, 'a) trail;
fun goal (Stop k) = k
  | goal (Step (_, rest)) = goal rest;
fun holds (_, Nil) = false
  | holds (x, Piece y) = x = y
  | holds (x, Join (a, b)) = holds (x, a) orelse holds (x, b);
val r : numbers = Join (Piece 3, Nil);
val way : bool loop = Step (true, Stop false);
val pairs = (same 3, same "three");
fun twice f x = f (f x);
fun always x _ = x;
