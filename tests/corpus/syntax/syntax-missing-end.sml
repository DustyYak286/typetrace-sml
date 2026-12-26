(* Mistake: a let without its end. *)
(* error *)
fun area (w, h) =
  let
    val a = w * h
  in
    a;
fun areaFixed (w, h) =
  let
    val a = w * h
  in
    a
  end;
