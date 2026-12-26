(* Mistake: overloaded literal types cannot become strings, booleans, or pairs. *)
(* error *)
val folded = foldl (fn (item, total) => 2) "zero";
(* error *)
val sum = (let val flag = true in flag end) + 7;
(* error *)
val entries = ["entry", 3] : (int * string) list;
val savedWord = 0w2;
(* error *)
val byte = savedWord : Word8.word;
