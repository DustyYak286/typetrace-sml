(* A regular-expression matcher written with continuations. *)
datatype regexp =
    Zero
  | One
  | Char of char
  | Plus of regexp * regexp
  | Times of regexp * regexp
  | Star of regexp;
fun match (Zero, _, _) = false
  | match (One, cs, k) = k cs
  | match (Char c, [], _) = false
  | match (Char c, c' :: cs, k) = c = c' andalso k cs
  | match (Plus (r1, r2), cs, k) = match (r1, cs, k) orelse match (r2, cs, k)
  | match (Times (r1, r2), cs, k) = match (r1, cs, fn cs' => match (r2, cs', k))
  | match (Star r, cs, k) =
      k cs orelse match (r, cs, fn cs' => cs' <> cs andalso match (Star r, cs', k));
fun accepts r s = match (r, explode s, fn rest => rest = []);
val ab = Times (Char #"a", Star (Char #"b"));
val yes = accepts ab "abbb";
val no = accepts ab "ba";
val either = accepts (Plus (Char #"x", Char #"y")) "y";
