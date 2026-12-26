(* Words are unsigned integers. The arithmetic operators work on them as
   on int: + - * div mod, the comparisons, and ~ (which wraps around). *)

fun double (w : word) = w + w;
fun half (w : word) = w div 0w2;
fun flip (w : word) = ~ w;
val wrapped = ~ 0w1;
val small = 0w3 < 0w5;
fun mix (a, b) = (a * b, a mod b, ~ a, b : word);
