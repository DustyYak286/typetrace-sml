(* Depth-limited game search with an estimate, over a polymorphic game description. *)
type 'state game = {moves : 'state -> 'state list, estimate : 'state -> int, finished : 'state -> bool};
fun search (g : 'state game) (depth, maxing) s =
  if depth = 0 orelse #finished g s then #estimate g s
  else
    let
      val scores = map (search g (depth - 1, not maxing)) (#moves g s)
    in
      if maxing then foldl Int.max (~10000) scores else foldl Int.min 10000 scores
    end;
val nim : int game = {
  moves = fn n => List.filter (fn m => m >= 0) [n - 1, n - 2, n - 3],
  estimate = fn n => if n = 0 then ~1 else 0,
  finished = fn n => n = 0
};
val score = search nim (4, true) 5;
fun bestMove (g : 'state game) depth s =
  case #moves g s of
    [] => NONE
  | m :: ms =>
      SOME (foldl (fn (m', best) => if search g (depth, false) m' > search g (depth, false) best then m' else best) m ms);
val move = bestMove nim 3 5;
