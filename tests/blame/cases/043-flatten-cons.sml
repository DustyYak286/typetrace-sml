(* @bug "::" @nth 2 @fix "@"
   @mistake "joins two lists with :: instead of @" *)
fun flatten [] = []
  | flatten (l :: ls) = l :: flatten ls;
val total : int list = flatten [[1, 2], [3]];
