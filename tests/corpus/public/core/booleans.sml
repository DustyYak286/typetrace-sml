(* Booleans: comparisons, andalso, orelse, not and if. *)
val t = 3 < 4;
val f = not t;
val both = t andalso f;
val either = t orelse f;
fun between (lo, x, hi) = lo <= x andalso x <= hi;
fun isVowel c = c = #"a" orelse c = #"e" orelse c = #"i" orelse c = #"o" orelse c = #"u";
fun xor (a, b) = (a orelse b) andalso not (a andalso b);
fun max (a, b) = if a > b then a else b;
fun classify n = if n < 0 then "negative" else if n = 0 then "zero" else "positive";
val differs = 1 <> 2;
val realLess = 1.5 < 2.5;
val charOrder = #"a" < #"b";
fun implies (a, b) = not a orelse b;
