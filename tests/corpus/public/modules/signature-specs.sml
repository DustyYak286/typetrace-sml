(* The kinds of specifications a signature can contain. *)
signature SHAPES =
sig
  datatype shape = Circle of real | Square of real
  type name = string
  eqtype id
  exception BadShape of string
  val area : shape -> real
  val label : shape -> name
  val idOf : shape -> id
end;
signature MORE_SHAPES =
sig
  include SHAPES
  val perimeter : shape -> real
end;
structure Shapes :> MORE_SHAPES =
struct
  datatype shape = Circle of real | Square of real
  type name = string
  type id = int
  exception BadShape of string
  fun area (Circle r) = 3.14 * r * r
    | area (Square s) = s * s
  fun label (Circle _) = "circle"
    | label (Square _) = "square"
  fun idOf (Circle _) = 0
    | idOf (Square _) = 1
  fun perimeter (Circle r) = 2.0 * 3.14 * r
    | perimeter (Square s) = 4.0 * s
end;
val sq = Shapes.Square 2.0;
val a = Shapes.area sq;
val l = Shapes.label sq;
val same = Shapes.idOf sq = Shapes.idOf (Shapes.Square 3.0);
val p = Shapes.perimeter sq;
