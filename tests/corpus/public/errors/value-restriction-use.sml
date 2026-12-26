(* Mistake: a partial application is not generalized (value restriction), so its
   type is a dummy type that later uses cannot match. *)
val idList = map (fn x => x);
(* error *)
val used = idList [1, 2, 3];
val idListFixed = fn xs => map (fn x => x) xs;
val ok = idListFixed [1, 2, 3];
val r = ref [];
(* error *)
val _ = r := [1];
