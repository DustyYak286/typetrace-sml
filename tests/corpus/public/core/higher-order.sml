(* Higher-order functions, currying and partial application. *)
fun map' f [] = []
  | map' f (x :: xs) = f x :: map' f xs;
fun filter' p [] = []
  | filter' p (x :: xs) = if p x then x :: filter' p xs else filter' p xs;
fun foldr' f z [] = z
  | foldr' f z (x :: xs) = f (x, foldr' f z xs);
fun foldl' f z [] = z
  | foldl' f z (x :: xs) = foldl' f (f (x, z)) xs;
fun compose (f, g) x = f (g x);
fun curry f x y = f (x, y);
fun uncurry f (x, y) = f x y;
fun addC x y = x + y;
fun addT (x, y) = x + y;
val inc = addC 1;
val sumList = foldr' (op +) 0;
val total = sumList [1, 2, 3];
val lengths = map' String.size ["a", "bb"];
val evens = filter' (fn x => x mod 2 = 0) [1, 2, 3, 4];
val composed = (fn x => x + 1) o (fn y => y * 2);
fun exists' p xs = foldr' (fn (x, acc) => p x orelse acc) false xs;
val strs = List.map Int.toString [1, 2, 3];
val concatAll = foldr (op ^) "";
