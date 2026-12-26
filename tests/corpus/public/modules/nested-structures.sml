(* Structures inside structures, reached with paths A.B.x. *)
structure Shapes =
struct
  datatype shape = Circle of real | Rect of real * real
  structure Area =
  struct
    fun of_ (Circle r) = 3.14 * r * r
      | of_ (Rect (w, h)) = w * h
  end
  structure Names =
  struct
    fun of_ (Circle _) = "circle"
      | of_ (Rect _) = "rectangle"
  end
end;
val c = Shapes.Circle 1.0;
val a = Shapes.Area.of_ c;
val n = Shapes.Names.of_ (Shapes.Rect (2.0, 3.0));
fun describe s = Shapes.Names.of_ s ^ " of area " ^ Real.toString (Shapes.Area.of_ s);
val all = map describe [c, Shapes.Rect (1.0, 1.0)];
