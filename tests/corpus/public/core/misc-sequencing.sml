(* Sequential expressions with ; inside parentheses, and printing. *)
fun logged x = (print ("got " ^ Int.toString x ^ "\n"); x * 2);
val doubled = logged 21;
fun countdown 0 = print "liftoff\n"
  | countdown n = (print (Int.toString n ^ " "); countdown (n - 1));
val _ = countdown 3;
val last = (1; 2; 3);
val unitResult = (print ""; ());
fun withSideEffects r = (r := !r + 1; r := !r * 2; !r);
val cell = ref 1;
val after = withSideEffects cell;
val letSeq =
  let
    val acc = ref []
  in
    acc := 1 :: !acc;
    acc := 2 :: !acc;
    !acc
  end;
