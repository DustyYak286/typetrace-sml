(* abstype: a datatype whose constructors are visible only between `with`
   and `end`. Outside, the type is abstract: code can only use the
   functions declared inside, and cannot compare values with =. *)

abstype 'a queue = Q of 'a list * 'a list
with
  val empty = Q ([], [])
  fun push (x, Q (front, back)) = Q (front, x :: back)
  fun pop (Q ([], [])) = NONE
    | pop (Q ([], back)) = pop (Q (rev back, []))
    | pop (Q (x :: front, back)) = SOME (x, Q (front, back))
  fun size (Q (front, back)) = length front + length back
end;

val q = push (2, push (1, empty));
val n = size q;
val first = pop q;

abstype counter = C of int
with
  val zero = C 0
  fun tick (C n) = C (n + 1)
  fun read (C n) = n
end;

val two = read (tick (tick zero));
