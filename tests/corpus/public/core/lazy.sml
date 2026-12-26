(* Lazy evaluation by hand: suspensions that remember their value. *)
datatype 'a susp = Susp of (unit -> 'a) | Forced of 'a;
fun delay f = ref (Susp f);
fun force r =
  case !r of
    Forced v => v
  | Susp f => let val v = f () in r := Forced v; v end;
val calls = ref 0;
val s = delay (fn () => (calls := !calls + 1; 6 * 7));
val v1 = force s;
val v2 = force s;
val count = !calls;
datatype 'a lazyList = LNil | LCons of 'a * 'a lazyList susp ref;
fun lfrom n = LCons (n, delay (fn () => lfrom (n + 1)));
fun ltake (_, 0) = []
  | ltake (LNil, _) = []
  | ltake (LCons (x, rest), n) = x :: ltake (force rest, n - 1);
val firstThree = ltake (lfrom 10, 3);
