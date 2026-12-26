(* Datatypes with only constant constructors, and the built-in order type. *)
datatype color = Red | Green | Blue;
datatype day = Mon | Tue | Wed | Thu | Fri | Sat | Sun;
fun next Red = Green
  | next Green = Blue
  | next Blue = Red;
fun isWeekend Sat = true
  | isWeekend Sun = true
  | isWeekend _ = false;
fun toString Red = "red"
  | toString Green = "green"
  | toString Blue = "blue";
val c = next (next Red);
fun compareInts (a, b) =
  case Int.compare (a, b) of
    LESS => "less"
  | EQUAL => "equal"
  | GREATER => "greater";
fun flip LESS = GREATER
  | flip EQUAL = EQUAL
  | flip GREATER = LESS;
val o1 = String.compare ("a", "b");
val sameColor = Red = Red;
