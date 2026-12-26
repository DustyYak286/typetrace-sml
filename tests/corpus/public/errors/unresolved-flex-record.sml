(* Mistake: using #field or a ... pattern where the record's full type is not known. *)
(* error *)
fun getName r = #name r;
fun getNameFixed (r : {name : string, age : int}) = #name r;
(* error *)
fun getAge {age, ...} = age;
