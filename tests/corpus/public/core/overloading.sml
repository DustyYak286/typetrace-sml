(* Overloaded operators: +, *, <, abs default to int unless the context says otherwise. *)
fun add (x, y) = x + y;
fun addReal (x : real, y) = x + y;
fun addReal2 (x, y) = x + y + 0.0;
fun lessThan (a, b) = a < b;
fun lessString (a : string, b) = a < b;
fun negate x = ~x;
fun scale x = 2.0 * x;
fun absDiff (a, b) = abs (a - b);
fun absDiffReal (a : real, b) = abs (a - b);
fun sumList [] = 0
  | sumList (x :: xs) = x + sumList xs;
fun sumReals [] = 0.0
  | sumReals (x :: xs) = x + sumReals xs;
fun maxOf (a, b) = if a > b then a else b;
fun maxChar (a : char, b) = if a > b then a else b;
val w = 0w5 + 0w3;
fun addWord (a : word, b) = a + b;
