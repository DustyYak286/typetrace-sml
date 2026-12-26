(* abs is defined on int and real, but not on word: a word is never
   negative. *)

(* error *)
fun size (w : word) = abs w;

fun size' (w : word) = w;
