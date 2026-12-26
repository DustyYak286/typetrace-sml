(* Imperative code with references: while loops, sequencing and before. *)
val counter = ref 0;
fun incr () = counter := !counter + 1;
fun sumTo n =
  let
    val total = ref 0
    val i = ref 1
  in
    while !i <= n do (total := !total + !i; i := !i + 1);
    !total
  end;
val fifty5 = sumTo 10;
fun swap (a, b) =
  let val t = !a in a := !b; b := t end;
val x = ref 1;
val y = ref 2;
val _ = swap (x, y);
val now = (!x, !y);
fun next () = !counter before incr ();
val first = next ();
val second = next ();
val _ = ignore (next ());
fun fill (r, []) = ()
  | fill (r, v :: vs) = (r := v :: !r; fill (r, vs));
val bag = ref [] : int list ref;
val _ = fill (bag, [1, 2, 3]);
val contents = !bag;
