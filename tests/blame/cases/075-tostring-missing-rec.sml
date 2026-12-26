(* @bug "xs" @nth 2 @fix "toString xs"
   @mistake "joins the tail list instead of its string" *)
fun toString [] = ""
  | toString (x :: xs) = Int.toString x ^ ", " ^ xs;
