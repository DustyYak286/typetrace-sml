(* @bug "count" @nth 3 @fix "!count"
   @mistake "forgets ! to read a ref" *)
val count = ref 0;
fun incr () = count := count + 1;
