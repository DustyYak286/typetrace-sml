(* Mistake: an int holds 63 bits in SML/NJ (Int.maxInt is
   4611686018427387903), a word 63 bits, and a real at most about 1.8E308. *)
val biggest = 4611686018427387903;
val smallest = ~4611686018427387904;
(* error *)
val tooBig = 4611686018427387904;
(* error *)
val tooSmall = ~4611686018427387905;
(* error *)
val huge = 999999999999999999999999999;
(* error *)
val hexTooBig = 0x4000000000000000;
val hexSmallest = ~0x4000000000000000;
val biggestWord = 0wx7FFFFFFFFFFFFFFF;
(* error *)
val wordTooBig = 0w9223372036854775808;
(* error *)
val hexWordTooBig = 0wxFFFFFFFFFFFFFFFFFFFFFFFFFFFF;
(* error *)
fun isBig 4611686018427387904 = true
  | isBig _ = false;
(* error *)
val pair = (4611686018427387904, 1 + 1);
val biggestReal = 1.7976931348623157E308;
(* error *)
val realTooBig = 1E309;
(* error *)
val negRealTooBig = ~1.8E308;
val tiny = 1E~400;
val subnormal = 1E~310;
val zero = 0E9999;
