(* @bug "\"abc\"" @fix "[\"abc\"]"
   @mistake "passes a string where a list of strings is expected" *)
fun concatAll [] = ""
  | concatAll (s :: ss) = s ^ concatAll ss;
val r = concatAll "abc";
