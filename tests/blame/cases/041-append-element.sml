(* @bug "3" @fix "[3]"
   @mistake "appends a single element with @ without putting it in a list" *)
val l = [1, 2] @ 3;
