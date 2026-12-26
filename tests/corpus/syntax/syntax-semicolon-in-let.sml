(* Mistake: putting expressions separated by ; in the declaration part of a let. *)
(* error *)
fun go x =
  let
    print "start";
    val y = x + 1
  in
    y
  end;
fun goFixed x =
  let
    val _ = print "start"
    val y = x + 1
  in
    y
  end;
