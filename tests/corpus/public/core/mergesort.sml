(* Merge sort on integer lists. *)
fun deal (items, evens, odds) =
  case items of
    [] => (evens, odds)
  | first :: others => deal (others, first :: odds, evens);
fun weave (left, right) =
  case (left, right) of
    ([], _) => right
  | (_, []) => left
  | (a :: more, b :: rest) =>
      if b < a then b :: weave (left, rest) else a :: weave (more, right);
fun sort items =
  if length items < 2 then items
  else
    let
      val (one, two) = deal (items, [], [])
    in
      weave (sort one, sort two)
    end;
fun sorted (x :: y :: rest) = x <= y andalso sorted (y :: rest)
  | sorted _ = true;
val s = sort [5, 3, 8, 1, 9, 2];
val ok = sorted s;
