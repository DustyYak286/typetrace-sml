(* Continuation-passing style. *)
fun sumK ([], k) = k 0
  | sumK (x :: xs, k) = sumK (xs, fn s => k (x + s));
fun searchK (p, [], sc, fc) = fc ()
  | searchK (p, x :: xs, sc, fc) = if p x then sc x else searchK (p, xs, sc, fc);
fun findEven xs = searchK (fn x => x mod 2 = 0, xs, SOME, fn () => NONE);
fun factK (0, k) = k 1
  | factK (n, k) = factK (n - 1, fn r => k (n * r));
