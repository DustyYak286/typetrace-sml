(* @bug "\"1\"" @fix "1"
   @mistake "adds a string to an int field" *)
val person = {name = "Ann", age = 20};
val older = #age person + "1";
