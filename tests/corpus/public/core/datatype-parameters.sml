(* Type parameters of datatypes and abbreviations. Whatever names are
   written, SML/NJ prints them as 'a, 'b, ... in order, and a parameter
   spelled ''a is an ordinary parameter: it does not ask for equality. *)

type ('key, 'value) table = ('key * 'value) list;

val ages : (string, int) table = [("ann", 20), ("bo", 31)];

datatype ('left, 'right) either = Left of 'left | Right of 'right;

val l = Left 3;
val r = Right "three";

datatype ('second, 'first) swapped = Swap of 'first * 'second;

val s = Swap (1, "one");

(* ''elem looks like an equality type variable, but here it is just a name. *)
datatype ''elem bag = Empty | Add of ''elem * ''elem bag;

val reals = Add (1.5, Add (2.5, Empty));

fun count Empty = 0
  | count (Add (_, rest)) = 1 + count rest;

val n = count reals;

type ''elem pairs = (''elem * ''elem) list;

val fns : (int -> int) pairs = [(fn x => x, fn x => x + 1)];
