(* map, filter and the two folds from the Basis, used together. *)
val squares = map (fn x => x * x) [1, 2, 3, 4];
val evens = List.filter (fn x => x mod 2 = 0) [1, 2, 3, 4];
val total = foldl (op +) 0 [1, 2, 3];
val reversed = foldl (op ::) [] [1, 2, 3];
val copied = foldr (op ::) [] [1, 2, 3];
val joined = foldr (fn (s, acc) => s ^ acc) "" ["a", "b", "c"];
fun sumOfSquares xs = foldl (op +) 0 (map (fn x => x * x) xs);
fun countIf p xs = length (List.filter p xs);
fun maxAll [] = NONE
  | maxAll (x :: xs) = SOME (foldl Int.max x xs);
fun flatMap f xs = List.concat (map f xs);
val pairs = flatMap (fn x => [(x, true), (x, false)]) [1, 2];
fun mapPartial f xs = List.mapPartial f xs;
val parsed = mapPartial Int.fromString ["1", "x", "3"];
val anyNeg = List.exists (fn x => x < 0) [1, ~2, 3];
val allPos = List.all (fn x => x > 0) [1, 2, 3];
