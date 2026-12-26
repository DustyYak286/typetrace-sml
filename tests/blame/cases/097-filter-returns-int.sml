(* @bug "if x > 0 then x else 0" @fix "x > 0"
   @mistake "gives List.filter a function returning int" *)
fun positives xs = List.filter (fn x => if x > 0 then x else 0) xs;
