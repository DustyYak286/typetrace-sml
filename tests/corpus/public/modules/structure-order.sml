(* The order SML/NJ prints a structure's contents in, with local and
   abstype inside it. *)
structure Counter =
struct
  local
    val start = 0
  in
    val first = start
    type count = int
    val next = fn (c : count) => c + 1
    datatype step = Up | Down
    exception Negative
  end
end;

(* An abstype's body comes first, then its own types, last first. *)
structure Bag =
struct
  val version = 1
  abstype 'a bag = Bag of 'a list and token = Token of int
  withtype size = int
  with
    val empty = Bag []
    fun insert (x, Bag xs) = Bag (x :: xs)
    type count = int
    exception Full
  end
  val made = version + 1
end;

val b = Bag.insert (1, Bag.empty);
