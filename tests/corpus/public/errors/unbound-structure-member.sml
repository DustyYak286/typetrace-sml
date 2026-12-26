(* Mistake: asking a structure for something it does not contain (or that its signature hides). *)
structure Shapes =
struct
  fun area r = 3.14 * r * r
  fun perimeter r = 2.0 * 3.14 * r
end;
(* error *)
val v = Shapes.volume 2.0;
signature AREA = sig val area : real -> real end;
structure OnlyArea : AREA = Shapes;
(* error *)
val p = OnlyArea.perimeter 1.0;
(* error *)
val n = List.size [1, 2];
