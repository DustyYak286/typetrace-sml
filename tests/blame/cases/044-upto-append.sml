(* @bug "n" @nth 4 @fix "[n]"
   @mistake "appends a single element with @ without putting it in a list" *)
fun upto n = if n = 0 then [] else upto (n - 1) @ n;
