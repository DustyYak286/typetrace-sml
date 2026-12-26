(* @bug "::" @nth 2 @fix "+"
   @mistake "uses :: where + adds numbers" *)
fun len [] = 0
  | len (_ :: xs) = 1 :: len xs;
