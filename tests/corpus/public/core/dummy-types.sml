(* Dummy types: SML/NJ fills the type variables the value restriction keeps
   at top level with ?.X1, ?.X2, ...; every ?.X1 is the same type. *)
val r = ref [];
val s = ref [];
val same = r := !s;
val f = (fn x => x) (fn y => y);
val g = fn () => f (hd (!s));
val u = (ref [], ref NONE);
val (p, q) = let val x = ref [] val y = ref NONE in ((x, y), (y, x)) end;
val t = (!r, ref []);
