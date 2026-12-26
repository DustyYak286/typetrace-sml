(* Polymorphic functions over pairs, options and lists, with types that need care. *)
fun mapPair f (a, b) = (f a, f b);
fun curryPair f a b = f (a, b);
fun optionToList NONE = []
  | optionToList (SOME x) = [x];
fun catOptions [] = []
  | catOptions (NONE :: rest) = catOptions rest
  | catOptions (SOME x :: rest) = x :: catOptions rest;
fun lookupAll k pairs = List.mapPartial (fn (k', v) => if k = k' then SOME v else NONE) pairs;
fun transpose ([] :: _) = []
  | transpose [] = []
  | transpose rows = map hd rows :: transpose (map tl rows);
fun cartesian (xs, ys) = List.concat (map (fn x => map (fn y => (x, y)) ys) xs);
fun groupBy eq [] = []
  | groupBy eq (x :: xs) =
      let
        val same = List.filter (fn y => eq (x, y)) xs
        val other = List.filter (fn y => not (eq (x, y))) xs
      in
        (x :: same) :: groupBy eq other
      end;
val m = transpose [[1, 2], [3, 4]];
val c = cartesian ([1, 2], ["a"]);
val g = groupBy (fn (a, b) => a mod 3 = b mod 3) [1, 2, 3, 4, 5, 6];
