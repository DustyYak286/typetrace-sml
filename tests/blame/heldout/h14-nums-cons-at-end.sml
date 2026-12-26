(* @bug "nums (n - 1) :: n" @fix "nums (n - 1) @ [n]"
   @mistake "adds an element at the end with ::" *)
fun nums n = if n = 0 then [] else nums (n - 1) :: n;
