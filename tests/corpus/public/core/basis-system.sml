(* System services have the types provided by SML/NJ's Basis. *)
val successful = OS.Process.isSuccess OS.Process.success;
val environment = OS.Process.getEnv;
val quit = OS.Process.exit;
val pause = OS.Process.sleep;
val elapsed = Time.fromSeconds (IntInf.fromInt 3);
val seconds = Time.toSeconds elapsed;
val date = Date.fromTimeUniv elapsed;
val year = Date.year date;
val parts = OS.Path.fromString "a/b";
val directory = OS.FileSys.getDir;
val descriptor = OS.IO.pollDesc;
val args = CommandLine.arguments;
val fixed = FixedInt.fromInt 4;
val systemWord = SysWord.fromInt 5;
