(* Small higher-order combinators: identity, constant, flip, composition, currying. *)
fun id x = x;
fun const x _ = x;
fun flip f (x, y) = f (y, x);
fun curry f x y = f (x, y);
fun uncurry f (x, y) = f x y;
fun compose (f, g) x = f (g x);
fun iterate (f, 0) x = x
  | iterate (f, n) x = iterate (f, n - 1) (f x);
val minus = flip (op -);
val five = minus (3, 8);
val addC = curry (op +);
val add10 = addC 10;
val viaO = (Int.toString o (fn x => x * 2)) 21;
val pipeline = List.map (size o Int.toString) [1, 22, 333];
val tenTimes = iterate (fn x => x + 1, 10) 0;
val konst = map (const "x") [1, 2, 3];
fun on f g (x, y) = f (g x, g y);
val byLength = on Int.compare size ("aa", "b");
