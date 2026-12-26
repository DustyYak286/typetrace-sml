(* Outside its abstype, a type is abstract: = cannot compare its values,
   and its constructors are hidden. *)

abstype color = Red | Blue
with
  val warm = Red
  val cool = Blue
  fun isWarm Red = true
    | isWarm Blue = false
end;

(* error *)
val same = warm = cool;

(* error *)
val other = Blue;

val ok = isWarm warm;
