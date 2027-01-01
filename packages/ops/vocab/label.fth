\ Copyright 2026 Darkcollective, LLC. Licensed under the Apache License, Version 2.0.
\ label: a name on a value, for the reader of the stack (UI.md section 5.7). The primitives are in src/prims/label.ts.
\
\   label:label    ( value:any name:str -- any )   the value with a name
\   label:unlabel  ( value:any -- any )            the value without it
IN: label

META: label helper ; ;
META: unlabel helper ; ;
