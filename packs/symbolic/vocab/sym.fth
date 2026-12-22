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
\
\ Part 2 (M4.2): evaluation. An environment is a record of name to value; a value is a number, a quantity, a complex
\ number or an expression, and a function made by sym:define is the function of its name.
\   sym:eval   ( x:any env:record -- any )                         exact evaluation: variables, lambdas, exact functions
\   sym:where  ( x:any env:record -- any )                         substitution of the variables only
\   sym:define ( env:record name:str params:list body:any -- record )  the environment with a function added
\   sym:layout ( e:any width:int -- list )                          the 2-D text lines of an expression (M4.6)
\ The verbs math:>num, math:exact?, math:re, math:im, math:conj and math:arg answer for a sym through the kind.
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

: eval ( x:any env:record -- any )
  "Evaluate the expression x in the environment env, a record of name to value. Each variable of env is replaced by its value (the values are evaluated on their own, so the replacement is simultaneous), each call of a function made by define is expanded (at most 100 deep, E_LIMIT_STEPS beyond), and each built-in function of a number is applied where the math kinds give an exact result: sqrt(4) is 2, sin(0) is 0, sin(pi/6) is 1/2, asin(1/2) is pi/6, abs(-3) is 3, and i^2 is -1. Where there is no exact result the call is kept: sqrt(2), ln(2), sin(1), and pi and e stay symbols. The result is the lowest kind that holds it: a number when nothing is left, else an expression. A float anywhere makes the numbers it meets floats. math.mode approx lets the math kinds return a float for an exact argument; math.angle deg makes a plain number argument of sin, cos, tan, asin, acos and atan degrees, as for the math kinds, while pi always names radians. A value of env that is not a number, a quantity or an expression is E_TYPE; an environment of more than 256 entries is E_LIMIT_VALUE; a work cap of 2,000,000 steps (E_LIMIT_STEPS) bounds a call." doc
  "Expressions" category
  x env sym:_eval ;

: where ( x:any env:record -- any )
  "Substitute: x with each variable named in env replaced by its value, and nothing else done: no function is applied, no function of env is expanded, and the result is only put in canonical form (numbers and quantities fold, as in any expression). A function made by define is ignored. The result is the lowest kind that holds it, as for eval." doc
  "Expressions" category
  x env sym:_where ;

: define ( env:record name:str params:list body:any -- record )
  "The environment env with the function name(params) = body added: params is a list of distinct variable names (at most 16) and body an expression or a number that may use them, and any other variable or function of the environment when it is called (the parameters hide the variables of the environment). A function of the same name is replaced. The name cannot be a built-in function (sin, cos, tan, asin, acos, atan, sinh, cosh, tanh, exp, ln, sqrt, abs, atan2, d, int, sum) or a constant: E_COERCE with reason reserved." doc
  "Expressions" category
  env name params body sym:_define ;

: layout ( e:any width:int -- list )
  "The expression e (a number or a quantity is lifted) drawn as lines of monospace text, a list of str, none longer than width (8 to 512, else E_RANGE): a fraction has a bar, an exponent is raised one line, a square root has a radical sign. A sum or equation wider than width wraps between terms; anything still wider is cut and ends in an ellipsis. At most 2000 lines; the same expression and width always give the same lines. The word of the symlayout vocabulary, here under the name of MATH.md section 6.3." doc
  "Expressions" category
  e width symlayout:layout ;
