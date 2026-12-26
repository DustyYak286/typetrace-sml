(* Tuples, selectors, nested tuples and the unit value. *)
val p = (1, "one");
val q = (true, (2.0, #"c"), [3]);
val first = #1 p;
val second = #2 p;
val inner = #1 (#2 q);
fun swap (x, y) = (y, x);
fun addPair (x, y) = x + y;
fun fst3 (x, _, _) = x;
fun nest x = ((x, x), x);
val u = ();
fun ignoreArg () = 5;
val five = ignoreArg ();
val asRecord = {1 = "a", 2 = "b"};
val same = asRecord = ("a", "b");
fun distance ((x1, y1), (x2, y2)) =
  Math.sqrt ((x2 - x1) * (x2 - x1) + (y2 - y1) * (y2 - y1));
