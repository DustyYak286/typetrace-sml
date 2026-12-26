(* References and the value restriction. *)
val counter = ref 0;
fun tick () = (counter := !counter + 1; !counter);
val r = ref [];
val idList = map (fn x => x);
fun swapRefs (a, b) =
  let val t = !a in a := !b; b := t end;
val cell = ref "x";
val _ = cell := "y";
val nothing = NONE;
val pairOfIds = (fn x => x, fn y => y);
