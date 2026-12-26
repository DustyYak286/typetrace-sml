(* Mistake: matching on a constructor outside the local that declares it.
   There it is a new variable, which matches everything, so the next case
   can never be reached. *)
local
  datatype size = Small | Big
in
  fun sizeOf n = if n < 10 then Small else Big
end;
(* error *)
fun label s = case s of Small => "small" | _ => "big";
