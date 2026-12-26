(* Which constructor or exception a pattern names follows scope: structures,
   open, let. Two exceptions with the same name in two structures are two
   exceptions, and a datatype declared in a let is gone after it. *)
structure Stack = struct exception Empty end;
structure Queue = struct exception Empty end;
fun describe Stack.Empty = "stack"
  | describe Queue.Empty = "queue"
  | describe _ = "something else";
structure Color = struct datatype t = Red | Green | Blue end;
fun isRed c = let open Color in case c of Red => true end;
datatype shape = Circle | Square;
val area = (let datatype tmp = Circle | Triangle in () end; fn Circle => 3);
fun op <> (x, y) = false;
fun differ x y = x <> y;
