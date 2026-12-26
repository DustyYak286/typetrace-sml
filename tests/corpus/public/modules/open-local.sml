(* Using structures: long names, open, and local open. *)
structure Geometry =
struct
  type point = real * real
  val origin = (0.0, 0.0)
  fun dist ((x1, y1) : point, (x2, y2) : point) = Math.sqrt ((x1 - x2) * (x1 - x2) + (y1 - y2) * (y1 - y2))
end;
val d1 = Geometry.dist (Geometry.origin, (3.0, 4.0));
local
  open Geometry
in
  fun fromOrigin p = dist (origin, p)
end;
val d2 = fromOrigin (6.0, 8.0);
fun total xs =
  let
    open List
  in
    foldl (op +) 0 (map (fn x => x * 2) xs)
  end;
val t = total [1, 2, 3];
structure G = Geometry;
val d3 = G.dist (G.origin, G.origin);
