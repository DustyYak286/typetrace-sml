(* @bug "String.sub s 0" @fix "String.sub (s, 0)"
   @mistake "calls String.sub with curried arguments" *)
fun firstChar s = String.sub s 0;
