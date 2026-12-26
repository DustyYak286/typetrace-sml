(* @bug "\"hello\"" @fix "(explode \"hello\")"
   @mistake "passes a string where a list is expected" *)
fun count [] = 0
  | count (_ :: t) = 1 + count t;
val c = count "hello";
