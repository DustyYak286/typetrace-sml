(* Mistake: the body of a let has a different type than the function promises. *)
(* error *)
fun area (w, h) : int =
  let
    val a = w * h
  in
    Int.toString a
  end;
(* error *)
val x =
  let
    val y = 3
  in
    y ^ "!"
  end;
