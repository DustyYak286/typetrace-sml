(* Records: construction, field selection, patterns with ... and field punning. *)
val alice = {name = "Alice", age = 30, email = "a@x.org"};
val n = #name alice;
fun getAge ({age, ...} : {name : string, age : int, email : string}) = age;
fun birthday {name, age, email} = {name = name, age = age + 1, email = email};
val older = birthday alice;
type person = {name : string, age : int};
fun greet ({name, ...} : person) = "hi " ^ name;
val g = greet {name = "Bob", age = 4};
fun nameOf (p : person) = #name p;
val point = {x = 1.0, y = 2.0};
fun norm {x, y} = Math.sqrt (x * x + y * y);
val len = norm point;
val sameRecord = {a = 1, b = 2} = {b = 2, a = 1};
fun swapXY {x, y} = {x = y, y = x};
val flipped = swapXY {x = 1, y = "one"};
val nested = {outer = {inner = 5}};
val five = #inner (#outer nested);
