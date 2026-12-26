(* Mistake: symbolic names for structures and signatures, and a fixity
   precedence above 9. Only values, constructors and types can have names
   like ++. *)
(* error *)
structure ++ = struct val x = 1 end;
(* error *)
signature ++ = sig val x : int end;
(* error *)
infix 10 ++;
structure Plus = struct val x = 1 end;
infix 9 ++;
