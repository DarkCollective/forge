\ Copyright 2026 Darkcollective, LLC. Licensed under the Apache License, Version 2.0.
\ ask: programs that ask for values while they run (UI.md section 5.7). The primitives (src/prims/ask.ts) ask the host of
\ the run (src/ask-host.ts), which only the console has; a step of a pipeline gives the answers beforehand with ask:as.
\
\   ask:ask      ( fields:str -- .. )        show a form and leave the values, the last on top
\   ask:message  ( text:str -- )             show a message and wait
\   ask:as       ( value:any name:str -- )   answer beforehand
IN: ask

: _push ( answers:list i:int -- .. )
  i answers len < [ answers i nth answers i 1 + recurse ] when ;

: ask ( fields:str -- .. )
  "Stop and ask for values with a form, and put them on the stack, the last on top. Each value is a name, a type and a default if it has one, as in the header of a word, and what stands before them is the heading: \"Tip on a bill bill:num rate:num=15\" ask. A name with a question mark, litres?:num, may be left blank, which gives null (see null?). Cancel ends the line and leaves the stack as it was. On a pipeline step the same values are fields, and nothing stops." doc
  "Programs" category
  fields ask:_ask 0 ask:_push ;

META: ask helper ; ;
META: message helper ; ;
META: as helper ; ;
