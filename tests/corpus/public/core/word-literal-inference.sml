(* Word literals keep their word overload class when unified with fresh variables. *)
val small = 0w3;
val byte : Word8.word = 0w7;
val choose = fn 0w0 => false | _ => true;
val chooseByte : Word8.word -> bool = fn 0w0 => false | _ => true;
val words = [0w1, 0w2];
val integers : IntInf.int list = [1, 2];
