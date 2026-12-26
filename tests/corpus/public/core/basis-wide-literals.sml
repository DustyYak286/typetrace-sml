(* An integer or word literal takes the type a Basis function asks for: IntInf.int, Word8.word. *)
fun later () = Time.fromSeconds 3;
val stamp = Time.fromMilliseconds 1500;
val bytes = Word8Vector.fromList [0w1, 0w2];
val letter = Byte.byteToChar 0w65;
fun tomorrow () = Date.fromTimeUniv (Time.fromSeconds 86400);
