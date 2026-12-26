(* @bug "if x > valOf (maxOf rest) then x else valOf (maxOf rest)" @fix "SOME (if x > valOf (maxOf rest) then x else valOf (maxOf rest))"
   @mistake "forgets SOME in one arm of an option-returning case" *)
fun maxOf xs =
  case xs of
    [] => NONE
  | [x] => SOME x
  | x :: rest => if x > valOf (maxOf rest) then x else valOf (maxOf rest);
