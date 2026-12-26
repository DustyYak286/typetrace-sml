(* Strings and characters: ^, size, explode, implode, and conversions. *)
val greeting = "Hello" ^ ", " ^ "world";
val len = size greeting;
val firstChar = String.sub (greeting, 0);
val letters = explode "abc";
val word = implode [#"x", #"y", #"z"];
val code = ord #"A";
val back = chr 66;
val oneCharString = str #"q";
val joined = String.concat ["a", "b", "c"];
val upper = Char.toUpper #"m";
val isDigit = Char.isDigit #"7";
fun shout s = s ^ "!";
fun initial (name : string) = String.sub (name, 0);
fun reverseString s = implode (rev (explode s));
val cmp = "apple" < "banana";
val sameText = "abc" = "abc";
val escaped = "tab\tnewline\nquote\"backslash\\";
val numberText = Int.toString 42 ^ " and " ^ Real.toString 2.5;
