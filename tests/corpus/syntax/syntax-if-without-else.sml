(* Mistake: an if without else; in SML every if needs both branches. *)
(* error *)
fun warn n = if n < 0 then print "negative\n";
fun warnFixed n = if n < 0 then print "negative\n" else ();
