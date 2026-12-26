(* Mistake: the value of (e1; e2) is the value of e2, so its type must fit where it is used. *)
(* error *)
fun logAndAdd (x, y) = (print "adding\n"; x + y) ^ "!";
(* error *)
val n : int = (3; "three");
val fine = (print "ok\n"; 5);
