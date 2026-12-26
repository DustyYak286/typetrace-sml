(* A dictionary signature with an equality key type, implemented by association lists. *)
signature TABLE =
sig
  eqtype key
  type 'a table
  val empty : 'a table
  val insert : 'a table * key * 'a -> 'a table
  val lookup : 'a table * key -> 'a option
end;
structure StringTable :> TABLE where type key = string =
struct
  type key = string
  type 'a table = (key * 'a) list
  val empty = []
  fun insert (d, k, v) = (k, v) :: d
  fun lookup ([], _) = NONE
    | lookup ((k', v) :: rest, k) = if k = k' then SOME v else lookup (rest, k)
end;
val d = StringTable.insert (StringTable.insert (StringTable.empty, "one", 1), "two", 2);
val two = StringTable.lookup (d, "two");
val missing = StringTable.lookup (d, "three");
