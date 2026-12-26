(* Where a written type variable belongs. 'a is scoped at the fun or val
   it appears in; a binder like fun 'a g starts a new 'a, and a local
   exception may use the 'a of the function around it. *)

(* The inner 'a is a new one, so g is polymorphic and g 1 is fine. *)
fun 'a outer (x : 'a) =
  let
    fun 'a inner (y : 'a) = y
  in
    (inner 1, inner x)
  end;

fun firstOf (x : 'a) =
  let
    val 'a pick = fn (p : 'a, _ : 'a) => p
  in
    pick ("one", "two")
  end;

(* The exception carries a value of the function's own input type. *)
fun escape x =
  let
    exception Found of 'a
  in
    (raise Found x) handle Found y => y
  end;

fun search p xs =
  let
    exception Hit of 'elem
    fun go [] = NONE
      | go (y :: ys) = if p y then raise Hit y else go ys
  in
    go xs handle Hit y => SOME y
  end;

val firstEven = search (fn n => n mod 2 = 0) [1, 3, 4, 5];
