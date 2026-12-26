(* Mistake: a real tab inside a string, and a character constant that is
   not ASCII. Write \t for a tab; use a string for other text. *)
(* error *)
val tabbed = "a	b";
val escaped = "a\tb";
(* error *)
val e = #"é";
val word = "café";
