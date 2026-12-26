(* A tiny game: players, outcomes and choosing the best move by search. *)
datatype player = Maxie | Minnie;
datatype outcome = Winner of player | Draw;
datatype tree = Done of int | Choice of player * tree list;
fun other Maxie = Minnie
  | other Minnie = Maxie;
fun value (Done v) = v
  | value (Choice (Maxie, ts)) = foldl Int.max (~1000) (map value ts)
  | value (Choice (Minnie, ts)) = foldl Int.min 1000 (map value ts);
fun outcome v = if v > 0 then Winner Maxie else if v < 0 then Winner Minnie else Draw;
val game = Choice (Maxie, [Choice (Minnie, [Done 3, Done ~1]), Choice (Minnie, [Done 0, Done 5])]);
val best = value game;
val result = outcome best;
fun show (Winner Maxie) = "Maxie wins"
  | show (Winner Minnie) = "Minnie wins"
  | show Draw = "draw";
val text = show result;
