(* Repeated identity applications retain shared intermediate types. *)
fun through y = let fun identity x = x in identity identity identity identity y end;
val answer = through 7;
