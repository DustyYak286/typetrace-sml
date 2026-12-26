(* A value that is both compared with = and used with + must have a type
   that supports both: int or word. Writing it as real fails, because reals
   cannot be compared with =. *)

(* error *)
fun same (x, y) = (x + y, x = y, x : real);

(* error *)
fun alsoSame (x, y) = (x = y, x < y, x : real);

(* With nothing else said, the type is int. *)
fun both (x, y) = (x = y, x + y);

(* char supports both = and <. *)
fun letters (a, b) = (a = b, a < b, a : char);

(* error: string supports =, but not +, so the error is at +. *)
fun words (a, b) = (a = b, a + b, a : string);
