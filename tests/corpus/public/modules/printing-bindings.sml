(* How SML/NJ prints structures: a replicated datatype keeps its own name,
   and every binding of one declaration is printed, even a repeated name. *)
structure Shape = struct datatype t = Circle of real | Square of real end;

structure Drawing = struct
  datatype shape = datatype Shape.t
  val unit = Circle 1.0
end;

structure Seen : sig datatype shape = Circle of real | Square of real end =
  struct datatype shape = datatype Shape.t end;

structure Hidden :> sig datatype shape = Circle of real | Square of real end =
  struct datatype shape = datatype Shape.t end;

functor Copy (X : sig end) = struct datatype shape = datatype Shape.t end;
structure Copied = Copy (struct end);

datatype 'a box = Empty | Full of 'a;
structure Boxes = struct datatype crate = datatype box val fill = Full end;

structure A = struct val x = 1 end and B = struct val y = 2 end and A = struct val z = 3 end;
val az = A.z;

signature ONE = sig val x : int end and ONE = sig val x : bool end;
structure One : ONE = struct val x = true end;

functor Make (X : sig end) = struct val x = 1 end
and Make (X : sig end) = struct val x = "one" end;
structure Made = Make (struct end);

local
in
  structure C = struct val c = 1 end
  structure C = struct val c = #"c" end
end;
val cc = C.c;
