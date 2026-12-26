(* Infinite streams built from suspended computations. *)
datatype 'a stream = Cons of 'a * (unit -> 'a stream);
fun from n = Cons (n, fn () => from (n + 1));
fun head (Cons (x, _)) = x;
fun tail (Cons (_, t)) = t ();
fun take (_, 0) = []
  | take (Cons (x, t), n) = x :: take (t (), n - 1);
fun smap f (Cons (x, t)) = Cons (f x, fn () => smap f (t ()));
fun sfilter p (Cons (x, t)) =
  if p x then Cons (x, fn () => sfilter p (t ())) else sfilter p (t ());
fun zipWith f (Cons (x, s), Cons (y, t)) = Cons (f (x, y), fn () => zipWith f (s (), t ()));
val nats = from 0;
val firstFive = take (nats, 5);
val evens = take (sfilter (fn n => n mod 2 = 0) nats, 4);
val squares = take (smap (fn n => n * n) nats, 4);
fun repeat x = Cons (x, fn () => repeat x);
val ones = take (repeat 1, 3);
