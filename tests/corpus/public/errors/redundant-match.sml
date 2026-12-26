(* Mistake: a rule that can never match because an earlier rule already covers it.
   SML/NJ reports redundant rules as errors. *)
(* error *)
fun describe n =
  case n of
    _ => "anything"
  | 0 => "zero";
(* error *)
fun len [] = 0
  | len xs = 1
  | len (_ :: xs) = 1 + len xs;
fun lenFixed [] = 0
  | lenFixed (_ :: xs) = 1 + lenFixed xs;
