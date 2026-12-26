(* Literal forms: negative, hex and word numbers, reals with exponents, escapes. *)
val neg = ~42;
val hex = 0x1F;
val negHex = ~0xA;
val w = 0w7;
val wHex = 0wxFF;
val r1 = 3.14;
val r2 = ~2.5e3;
val r3 = 1E~2;
val c1 = #"\n";
val c2 = #"\t";
val c3 = #"\\";
val c4 = #"\"";
val c5 = #"\065";
val s1 = "line one\nline two";
val s2 = "tab\there";
val s3 = "unicode-free \097\098\099";
val s4 = "multi\
         \line";
val wordSum = w + wHex;
val asInt = Word.toInt wHex;
