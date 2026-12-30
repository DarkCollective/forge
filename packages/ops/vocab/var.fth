\ Copyright 2026 Darkcollective, LLC. Licensed under the Apache License, Version 2.0.
\ var: the variables of the browser (UI.md section 5.6), which the console and the pipeline share. The primitives
\ (src/prims/var.ts) ask the host of the run (src/variable-host.ts); a runtime with no host has no variables.
\
\   var:sto    ( value:any name:str -- )    store a value; kept when the line or the pipeline succeeds
\   var:rcl    ( name:str -- any )          the value of a variable
\   var:purge  ( name:str -- )              delete a variable
\   var:vars   ( -- list )                  the names
\   var:recall ( any name:str -- any )      rcl as a step of a pipeline; the data above it is ignored
IN: var

: rcl ( name:str -- any )
  "Put a copy of a variable on the stack: \"A\" rcl. Capitals count." doc
  "Variables" category
  name var:_rcl ;

META: rcl helper ; ;

: recall ( any name:str -- any )
  "Read a variable that you stored in this browser, in the console or with a Variable block. It starts a pipeline or a lane and ignores the data above it. The name is matched exactly (capitals count). A variable that does not exist is E_PARAM_INVALID. To give a variable to a setting of an operation, choose Variable at the setting instead." doc
  "Input" category
  drop name var:_rcl ;

META: recall
  use-when "The pipeline starts from, or goes on with, a value that was stored under a name." ;
  param name "The exact name of the variable." ;
  expects "Any data, which is ignored" ;
;
