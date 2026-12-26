(* Mistakes the lexer and parser catch: - as a sign, and a character literal with two characters. *)
(* error *)
val c = [-1, 2];
val d = [~1, 2];
(* error *)
val bad = #"ab";
val good = #"a";
