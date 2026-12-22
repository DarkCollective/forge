\ Copyright 2026 Darkcollective, LLC. Licensed under the Apache License, Version 2.0.
\ symlayout: the 2-D text layout of an expression (M4.6, MATH.md sections 6.3 and 9). Internal. A vocabulary file is named
\ for the vocabulary it defines, so the word lives here as symlayout:layout; sym.fth (M4.2) may re-export it as sym:layout.
\   symlayout:layout ( e:any width:int -- list )   the lines of the layout of e, none longer than width
IN: symlayout

: layout ( e:any width:int -- list )
  "The expression e (a number or a quantity is lifted) drawn as lines of monospace text, a list of str, none longer than width (8 to 512, else E_RANGE). A product with negative powers is a fraction with a bar, an exponent is raised one line, a square root has a radical sign, parentheses grow with their content. A sum or equation wider than width is wrapped between terms, each continuation line starting with its operator; anything still wider is cut and ends in an ellipsis. At most 2000 lines. The same expression and width always give the same lines." doc
  "Expressions" category
  e width symlayout:_layout ;
