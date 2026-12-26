(* @bug "\"abc\"" @fix "[\"abc\"]"
   @mistake "passes a string where a list of strings is expected" *)
fun prefixAll (p, []) = []
  | prefixAll (p, s :: ss) = p ^ s :: prefixAll (p, ss);
val r = prefixAll ("x", "abc");
