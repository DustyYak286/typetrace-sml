(* Mistake: using a reference as if it were its contents (missing !). *)
val count = ref 0;
(* error *)
val _ = count := count + 1;
val _ = count := !count + 1;
(* error *)
fun current () : int = count;
(* error *)
val s = !5;
