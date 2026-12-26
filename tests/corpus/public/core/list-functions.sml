(* Writing list functions by recursion: take, drop, nth, flatten, interleave. *)
fun take (_, 0) = []
  | take ([], _) = []
  | take (x :: xs, n) = x :: take (xs, n - 1);
fun drop (xs, 0) = xs
  | drop ([], _) = []
  | drop (_ :: xs, n) = drop (xs, n - 1);
fun nth (x :: _, 0) = SOME x
  | nth (_ :: xs, n) = nth (xs, n - 1)
  | nth ([], _) = NONE;
fun flatten [] = []
  | flatten (l :: ls) = l @ flatten ls;
fun interleave ([], ys) = ys
  | interleave (xs, []) = xs
  | interleave (x :: xs, y :: ys) = x :: y :: interleave (xs, ys);
fun count (x, []) = 0
  | count (x, y :: ys) = (if x = y then 1 else 0) + count (x, ys);
fun range (lo, hi) = if lo > hi then [] else lo :: range (lo + 1, hi);
fun maxList [] = NONE
  | maxList (x :: xs) =
      (case maxList xs of
         NONE => SOME x
       | SOME m => SOME (if x > m then x else m));
val firstThree = take ([1, 2, 3, 4, 5], 3);
val flat = flatten [[1, 2], [], [3]];
val oneToFive = range (1, 5);
