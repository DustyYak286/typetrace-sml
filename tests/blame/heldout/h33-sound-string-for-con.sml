(* @bug "\"Dog\"" @fix "Dog"
   @mistake "passes a string where a constructor is meant" *)
datatype animal = Dog | Cat;
fun sound Dog = "woof"
  | sound Cat = "meow";
val s = sound "Dog";
