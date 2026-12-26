(* open and local with structures; names printed as SML/NJ does. *)
structure Color =
struct
  datatype color = Red | Green | Blue
  fun next Red = Green
    | next Green = Blue
    | next Blue = Red
end;

val c1 = Color.next Color.Red;

local
  open Color
in
  val c2 = next Blue
end;

structure Palette =
struct
  open Color
  val all = [Red, Green, Blue]
end;

val p = Palette.all;
val c3 = Palette.next Palette.Green;

local
  structure Helper = struct fun double x = x * 2 end
in
  val eight = Helper.double 4
end;

open Color;
val c4 = next c1;
