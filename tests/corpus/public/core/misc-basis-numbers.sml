(* The Basis's other integer and word types: literals and arithmetic take
   them on, and SML/NJ prints their hidden names (?.intinf) where no
   abbreviation shows. *)
val byte : Word8.word = 0w1;
val big : IntInf.int = 5;
val huge : IntInf.int = 99999999999999999999999999999999;
val w32 : Word32.word = 0wxFFFFFFFF;
val i32 : Int32.int = ~2147483648;
val large : LargeInt.int = 5;
val position : Position.int = 5;
val largeWord : LargeWord.word = 0w5;
val sum = IntInf.fromInt 3 + 4;
val bytes = Word8.fromInt 3 + 0w4;
val widened = Int.toLarge 5 + 1;
val i32sum = Int32.fromInt 3 + 4;
val bigs = [1, 2, IntInf.fromInt 3];
fun mixed (x, y) = (x + 1, IntInf.toString y, x = y);
fun addBig (x : IntInf.int) = x + 9999999999999999999999;
val toLarge = Int.toLarge;
val fromLarge = Int.fromLarge;
val pow = IntInf.pow;
val shift = Word8.<<;
val roundDown = Real.toLargeInt IEEEReal.TO_NEGINF;
val back = Real.fromLargeInt;
val mode = IEEEReal.TO_NEAREST;
val sorted = ListMergeSort.sort (fn (a, b) => a > b) [3, 1, 2];
val unique = ListMergeSort.uniqueSort Int.compare;
val load = use;
val span = Span;
