(* Mistake: structure sharing makes the types of the same name one type,
   even when the first structure does not have that type. *)
signature GRAPH =
sig
  structure Base : sig end
  structure Node : sig type key end
  structure Edge : sig type key val weight : key -> int end
  sharing Base = Node = Edge
end;

(* error *)
structure Bad : GRAPH =
struct
  structure Base = struct end
  structure Node = struct type key = int end
  structure Edge = struct type key = string fun weight (_ : string) = 1 end
end;

structure Good : GRAPH =
struct
  structure Base = struct end
  structure Node = struct type key = int end
  structure Edge = struct type key = int fun weight (k : int) = k end
end;
val w = Good.Edge.weight 3;
