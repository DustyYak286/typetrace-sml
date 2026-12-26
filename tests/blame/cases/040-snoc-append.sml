(* @bug "xs @ x" @fix "xs @ [x]"
   @mistake "appends a single element with @ without putting it in a list" *)
fun snoc (xs, x) = xs @ x;
val l = snoc ([1, 2], 3);
