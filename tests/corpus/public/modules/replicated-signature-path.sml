(* A datatype refined by an enclosing type uses the signature's local path. *)
signature Container = sig
  eqtype item
  structure Nested : sig datatype copy = Copy end where type copy = item
end;
signature Defined = sig
  datatype item = Item
  structure Nested : sig datatype copy = Copy end where type copy = item
end;
