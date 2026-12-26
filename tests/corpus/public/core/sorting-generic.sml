(* Sorting with a comparison function, so one sort works for any element type. *)
fun insert cmp (x, []) = [x]
  | insert cmp (x, y :: ys) =
      case cmp (x, y) of
        GREATER => y :: insert cmp (x, ys)
      | _ => x :: y :: ys;
fun isort cmp [] = []
  | isort cmp (x :: xs) = insert cmp (x, isort cmp xs);
fun quicksort cmp [] = []
  | quicksort cmp (p :: xs) =
      let
        val smaller = List.filter (fn x => cmp (x, p) = LESS) xs
        val rest = List.filter (fn x => cmp (x, p) <> LESS) xs
      in
        quicksort cmp smaller @ [p] @ quicksort cmp rest
      end;
val ints = isort Int.compare [3, 1, 2];
val strs = quicksort String.compare ["pear", "apple", "fig"];
fun byLength (a, b) = Int.compare (size a, size b);
val byLen = isort byLength ["ccc", "a", "bb"];
fun descending cmp (a, b) = cmp (b, a);
val down = quicksort (descending Int.compare) [1, 3, 2];
