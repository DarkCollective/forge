\ Copyright 2026 Darkcollective, LLC. Licensed under the Apache License, Version 2.0.
\ fl: FL code of the user's as a step of a pipeline (RECIPES.md section 4.5). The code is a parameter, so it is saved,
\ shared and shown as every parameter is, and "View as FL" gives a text that runs at the prompt. The primitives
\ (src/prims/fl.ts) ask the host of the run to compile it (src/code-host.ts).
\
\   fl:run ( any code:str takes -- any )   the data goes on the stack, the code runs, and one value has to be left
IN: fl

\ What the code finds on the stack.
CHOICE: takes
  option text "Text: data is read as UTF-8 text. A value that an operation made, such as a number, a list or a matrix, stays as it is." ;
  option number "A number: the text is read as at the prompt of the console, 5 as a whole number and 5.0 as a decimal." ;
  option as-is "The value as it comes, which is bytes at the start of a pipeline." ;
;

: run ( any code:str="" takes:choice<takes>="text" -- any )
  "Run a line of FL, as you would type it in the console. The data is on the stack when the code starts, and the code leaves one value, which goes on to the next step. Words of your own under My words work here too. The code cannot define words. Inside a Fork, a Repeat or a Subsection it has to leave text: end it with value:to-text if it leaves a number." doc
  "Programs" category
  code fl:_quot :> body
  dup type :> t
  takes "as-is" = not t "bytes" = and [ bytes>str ] when
  takes "number" = t "bytes" = t "str" = or and [ fl:_number ] when
  body call
  depth fl:_one ;

META: run
  use-when "No operation does quite what you need, or you have a line from the console that you want in a pipeline." ;
  param code "The FL code. The data is already on the stack." ;
  param takes "What the code finds on the stack." ;
  expects "Any data" ;
;
