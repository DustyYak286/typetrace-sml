(* Mistake: an annotation says 'a, but the code compares values of that type with =,
   which needs an equality type variable ''a. *)
type ('k, 'v) table = ('k * 'v) list;
(* error *)
fun lookup (k, tbl : ('k, 'v) table) = List.find (fn (k', _) => k' = k) tbl;
fun lookup2 (k : ''k, tbl : (''k, 'v) table) = List.find (fn (k', _) => k' = k) tbl;
(* error *)
fun member (x : 'a, xs : 'a list) = List.exists (fn y => y = x) xs;
