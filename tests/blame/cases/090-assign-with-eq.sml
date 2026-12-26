(* @bug "=" @nth 3 @fix ":="
   @mistake "assigns to a ref with = instead of :=" *)
val total = ref 0;
fun add n = total = !total + n;
