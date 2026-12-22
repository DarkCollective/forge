\ Copyright 2026 Darkcollective, LLC. Licensed under the Apache License, Version 2.0.
\ sym: the words of the expression kind `sym` (M4.1 to M4.6): parse, print, eval, where, collect, expand, simplify, the
\ polynomial words and layout (MATH.md section 6.3). Internal: a pipeline reaches it through `algebra:*`. The kind, the
\ reader and the printer are TypeScript (src/kernel/, src/kinds/sym/, src/prims/sym.ts); the public words are FL over the
\ private ones. An expression is written x^2+3*x, 2[m]*x or sin(x)=1/2: no implicit multiplication, ^ binds tighter than
\ the unary minus, pi, e and i are the reserved constants (MATH.md section 6.3).
\
\ Part 1 (M4.1):
\   sym:parse ( s:str -- any )              the expression a text names, always a sym (a number text gives a sym holding it)
\   sym:>str  ( x:any -- str )              the text of an expression; it reads back to the same expression
\   sym:var   ( s:str -- any )              the unknown named s (pi, e and i are reserved; a ?name is refused)
\   sym:>sym  ( x:any -- any )              a number, a fraction, a quantity or a complex number as an expression
\   sym:eq    ( l:any r:any -- any )        the equation l = r
\   sym:both  ( e:any f:quot -- any )       the equation of f applied to each side of the equation e
IN: sym

: parse ( s:str -- any )
  "The expression the text s names, always a sym: a text that is a number gives a sym holding that number, with no demotion (parse of \"2\" holds the int 2). The grammar has no implicit multiplication (write 2*x), ^ binds tighter than the unary minus, and pi, e and i are the reserved constants. A quantity is written 2[m]. A pattern variable (?x) is refused. A bad text is E_COERCE with the UTF-16 offset of the first bad character; a text over 65536 code units, more than 20000 nodes (10000 in an untrusted run) or more than 500 levels is E_LIMIT_VALUE." doc
  "Expressions" category
  s sym:_parse ;

: >str ( x:any -- str )
  "The text of an expression, which parse reads back to the same expression: no spaces, * for every product, the fewest parentheses, a float written with its decimal point (4.0). A number or a quantity is lifted first." doc
  "Expressions" category
  x sym:_str ;

: var ( s:str -- any )
  "The unknown named s: a letter or underscore, then letters, digits and underscores, at most 64 code points. The names pi, e and i are the reserved constants and are refused (E_COERCE with reason reserved); so is a name that starts with ?, a pattern variable only a rule library may hold." doc
  "Expressions" category
  s sym:_var ;

: >sym ( x:any -- any )
  "An int, a num, a fraction or a quantity as an expression holding it; a complex number as re + im*i; an expression as it is. The explicit lift of MATH.md section 5.4: a fraction with a denominator of 1 becomes its int, so the text of the result reads back to it." doc
  "Expressions" category
  x sym:_lift ;

: eq ( l:any r:any -- any )
  "The equation l = r of two expressions (a number or a quantity is lifted). Neither side may be an equation, and the two sides keep their order." doc
  "Expressions" category
  l r sym:_eq ;

: both ( e:any f:quot -- any )
  "Apply the quotation f ( x:any -- any ) to the left side and to the right side of the equation e, and make an equation of the two results: the way to add or multiply both sides. A value that is not an equation is E_TYPE." doc
  "Expressions" category
  e sym:_lhs f call
  e sym:_rhs f call
  sym:eq ;
