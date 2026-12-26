(* @bug "#\"b\"" @fix "\"b\""
   @mistake "passes a char where a string is expected" *)
fun join (s1, s2) = s1 ^ s2;
val r = join ("a", #"b");
