(* The value restriction: which top-level values SML/NJ leaves ungeneralized. Written for TypeTrace. *)
val r = ref [];
val (a, b) = (fn x => x, []);
val a1 = if true then (fn x => x) else (fn x => x);
val a2 = let val y = 1 in fn x => x end;
val a3 = (fn x => x, ref []);
val (b1, b2) = (ref [], 1);
val _ = ref [];
val a4 = [];
val a5 = SOME [];
val a6 = [fn x => x];
val a7 = (fn x => x) : 'a -> 'a;
val a8 = let val r = ref [] in 1 end;
local val r2 = ref [] in val a9 = 1 end;
structure S = struct val r3 = ref [] end;
val a10 = #1 (fn x => x, 2);
val a11 = (1; fn x => x);
val a12 = {f = fn x => x, g = ref NONE};
val a13 = case 1 of _ => fn x => x;
val a14 = Fail "x";
val a16 = nil @ nil;
val a17 = ref;
val a18 = op ::;
val a19 = (fn x => x) 1;
val a20 = [] : int list;
val idid = (fn x => x) (fn y => y);
val q = (fn x => x) [];
val s = !r;
(* One warning for each name with type variables of its own (SML/NJ 110.99.3). *)
val (vr1, vr2) = (ref [], ref []);
val (vr3, vr4) = let val z = ref [] in (z, z) end;
val {a = vr5, b = vr6} = {a = ref [], b = ref []};
structure VR = struct val (r, s) = (ref [], ref []) end;
val (vr7, vr8) = let val z = ref [] in (z, (z, ref [])) end;
(* raise keeps its own type when what it raises is no exception. *)
val vr9 = raise 1;
