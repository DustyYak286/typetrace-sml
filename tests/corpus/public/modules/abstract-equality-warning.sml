(* Equality on an abstract equality type uses SML/NJ's general equality test. *)
functor Equal (X : sig eqtype t end) = struct fun same (x : X.t) = x = x end;
fun sameTime (x : Time.time) = x = x;
fun sameDate (x : Date.date) = x = x;
