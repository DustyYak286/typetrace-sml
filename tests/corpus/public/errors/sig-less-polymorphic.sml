(* Mistake: a structure whose value is less polymorphic than its signature promises. *)
signature ID = sig val id : 'a -> 'a val pair : 'a -> 'a * 'a end;
structure Id : ID = struct fun id x = x fun pair x = (x, x) end;
val i1 = Id.id;
val i2 = Id.pair 3;
(* error *)
structure Mono : ID = struct fun id (x : int) = x fun pair x = (x, x) end;
signature MAPPER = sig type 'a box val box : 'a -> 'a box val map : ('a -> 'b) -> 'a box -> 'b box end;
structure Box :> MAPPER = struct datatype 'a box = B of 'a val box = B fun map f (B x) = B (f x) end;
val b1 = Box.map (fn x => x + 1) (Box.box 2);
val b2 = Box.map Int.toString b1;
structure Box2 : MAPPER = struct type 'a box = 'a list fun box x = [x] val map = List.map end;
val b3 = Box2.box 4;
val b4 = Box2.map (fn x => x * 2) b3;
