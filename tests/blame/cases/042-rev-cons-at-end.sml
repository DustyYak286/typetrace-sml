(* @bug "rev xs :: x" @fix "rev xs @ [x]"
   @mistake "adds an element at the end with ::" *)
fun rev [] = []
  | rev (x :: xs) = rev xs :: x;
