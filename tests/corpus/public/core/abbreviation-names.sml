(* How SML/NJ names types that come from abbreviations. A type
   declaration shows its right-hand side as written; a value written with
   an abbreviation shows the abbreviation; a datatype shows its
   constructors' arguments in full. *)

type name = string;
type label = name;
type 'a pair = 'a * 'a;
type point = real pair;

val origin : point = (0.0, 0.0);
val title : label = "x";

datatype shape = Circle of point * real | Square of point * real;

val circle = Circle;

(* A withtype abbreviation may use the ones before it. *)
datatype entry = Entry of key * value
withtype key = string
     and value = key list;

val e = Entry ("fruit", ["apple", "pear"]);
val make = Entry;

(* Basis abbreviations keep their names too. *)
fun readInt r = Int.scan StringCvt.DEC r;
val scanner = Int.scan;
val parse = StringCvt.scanString readInt;
val zero : StringCvt.cs = 0;
