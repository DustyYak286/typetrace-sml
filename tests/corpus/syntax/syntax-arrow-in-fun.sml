(* Mistake: writing => in a fun clause (it takes =) or = in a case rule (it takes =>). *)
(* error *)
fun double x => x * 2;
fun doubleFixed x = x * 2;
(* error *)
fun describe n =
  case n of
    0 = "zero"
  | _ = "other";
