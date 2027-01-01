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
\   sym:sides ( e:any -- any any )           the two sides of an equation; 0 on the right of anything else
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

: sides ( e:any -- any any )
  "The two sides of an equation, the right one on top. Anything else is its own left side, with 0 on the right." doc
  "Expressions" category
  e sym:>sym "?l=?r" symlib:match :> m
  m len 0 = [ e 0 ] [ m 0 nth :> r r "?l" get r "?r" get ] if ;

: both ( e:any f:quot -- any )
  "Apply the quotation f ( x:any -- any ) to the left side and to the right side of the equation e, and make an equation of the two results: the way to add or multiply both sides. A value that is not an equation is E_TYPE." doc
  "Expressions" category
  e sym:_lhs f call
  e sym:_rhs f call
  sym:eq ;

: eval ( x:any env:record -- any )
  "Evaluate the expression x in the environment env, a record of name to value. Each variable of env is replaced by its value (the values are evaluated on their own, so the replacement is simultaneous), each call of a function made by define is expanded (at most 100 deep, E_LIMIT_STEPS beyond), and so is a call of a function of the base library's fn section (sec, csc, cot, sech, csch, coth, asinh, acosh, atanh, log10) that env does not define (a definition in env wins; the result is then simplified with the base rules, so cot(pi/4) is 1), and each built-in function of a number is applied where the math kinds give an exact result: sqrt(4) is 2, sin(0) is 0, sin(pi/6) is 1/2, asin(1/2) is pi/6, abs(-3) is 3, and i^2 is -1. Where there is no exact result the call is kept: sqrt(2), ln(2), sin(1), and pi and e stay symbols. The result is the lowest kind that holds it: a number when nothing is left, else an expression. A float anywhere makes the numbers it meets floats. math.mode approx lets the math kinds return a float for an exact argument; math.angle deg makes a plain number argument of sin, cos, tan, asin, acos and atan degrees, as for the math kinds, while pi always names radians. A value of env that is not a number, a quantity or an expression is E_TYPE; an environment of more than 256 entries is E_LIMIT_VALUE; a work cap of 2,000,000 steps (E_LIMIT_STEPS) bounds a call." doc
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

: expand-calls ( x:any env:record -- any )
  "The expression x with each call of a function of env, made by define, replaced by its body with the arguments in it, also inside another such function, and nothing else done: no built-in function is applied, and a variable of env is ignored. Calls nested more than 100 deep are E_LIMIT_STEPS, and a wrong number of arguments is E_COERCE." doc
  "Expressions" category
  x env sym:_expand-calls ;

: calls ( x:any -- list )
  "The names of the functions that x calls and that are not built in, each once." doc
  "Expressions" category
  x sym:_calls ;

: definition ( x:any -- list )
  "The parts of an equation that defines a function: for F(x,y)=x+2*y the list of the name F, the list of the parameters x and y, and the body x+2*y. Anything else gives the empty list: no equation, a built-in function on the left, or arguments that are not distinct letters." doc
  "Expressions" category
  x sym:_definition ;

: layout ( e:any width:int -- list )
  "The expression e (a number or a quantity is lifted) drawn as lines of monospace text, a list of str, none longer than width (8 to 512, else E_RANGE): a fraction has a bar, an exponent is raised one line, a square root has a radical sign. A sum or equation wider than width wraps between terms; anything still wider is cut and ends in an ellipsis. At most 2000 lines; the same expression and width always give the same lines. The word of the symlayout vocabulary, here under the name of MATH.md section 6.3." doc
  "Expressions" category
  e width symlayout:layout ;

\ Part 3 (M4.5): the polynomial words. A polynomial in x is a sum of terms c*x^k with k a whole number, c free of x. The
\ coefficient list is dense and goes from the constant term up: [c0 c1 c2 ...] is c0 + c1*x + c2*x^2 + ...; the last
\ one is never zero, and the zero polynomial is [0]. The degree is at most 256 (E_LIMIT_VALUE beyond).
\   sym:coeffs      ( x:any v:str -- list )            the coefficients of x as a polynomial in the variable named v
\   sym:from-coeffs ( l:list v:str -- any )            the polynomial with those coefficients
\   sym:poly-divmod ( a:any b:any v:str -- any any )   quotient and remainder, exact over int and rat coefficients
\   sym:poly-gcd    ( a:any b:any v:str -- any )       the monic greatest common divisor, exact over int and rat
\   sym:free-of     ( x:any v:str -- bool )            true when x does not hold the variable named v

: coeffs ( x:any v:str -- list )
  "The coefficients of the expression x as a polynomial in the variable named v, constant term first, as a list that has no trailing zero (the zero polynomial is [0]). x is expanded as far as it takes: (x+1)^2 is [1 2 1] and 3*(x-1)*(x+1) is [-3 0 3]. A coefficient is a number or quantity, or an expression free of v (a*x^2+b is [b 0 a]); symbolic coefficients are combined by the canonical form only, so like terms of one are not collected, while numbers fold. x is E_TYPE when it is not a polynomial in v: a function of v (sin(x)), a negative or fractional power of it (x^-1, x^(1/2)), v in an exponent (2^x), or an equation. A degree over 256 or an expansion of more than 5000 products of terms is E_LIMIT_VALUE; the work cap of 2,000,000 steps is E_LIMIT_STEPS. A number or quantity is a polynomial of degree 0." doc
  "Expressions" category
  x v sym:_coeffs ;

: from-coeffs ( l:list v:str -- any )
  "The polynomial with the coefficients l (constant term first, each a number, a quantity or an expression free of v) in the variable named v, in canonical form: [1 2 1] is 1+2*x+x^2, an empty list or one of zeros is 0. The lowest kind that holds it, as for eval. An item that holds v or is not a number or an expression is E_TYPE; more than 257 items is E_LIMIT_VALUE. It inverts coeffs: coeffs of the result is l without its trailing zeros." doc
  "Expressions" category
  l v sym:_fromcoeffs ;

: poly-divmod ( a:any b:any v:str -- any any )
  "Divide the polynomial a by b in the variable named v: leave the quotient q and the remainder r (q first, r on top) with a = q*b + r exactly and the degree of r below the degree of b. Long division over the rationals, so the coefficients of both must be exact integers or fractions (a float, a quantity, a complex number or a symbol in a coefficient is E_TYPE); the quotient may have fractions. b equal to 0 is E_DIV_ZERO. Not a polynomial in v is E_TYPE, a degree over 256 is E_LIMIT_VALUE, and the work cap is E_LIMIT_STEPS." doc
  "Expressions" category
  a b v sym:_divmod ;

: poly-gcd ( a:any b:any v:str -- any )
  "The greatest common divisor of the polynomials a and b in the variable named v over the rationals, made monic (leading coefficient 1) so it is unique: poly-gcd of x^2-1 and x^2+2*x+1 is x+1, of coprime polynomials 1, of a and 0 the monic form of a, of 0 and 0 is 0. The coefficients must be exact integers or fractions (E_TYPE otherwise). The same limits as poly-divmod." doc
  "Expressions" category
  a b v sym:_gcd ;

: free-of ( x:any v:str -- bool )
  "True when the expression x (a number or a quantity is lifted; an equation counts both sides) does not hold the variable named v. A name that is not a variable name is E_COERCE; the constants pi, e and i are reserved, not variables." doc
  "Expressions" category
  x v sym:_freeof ;

\ Part 4 (M4.5): the rewrite words under their names of MATH.md section 6.3, one-line wrappers of the words of the
\ symlib vocabulary (a vocabulary is one file, so the engine's words live in symlib.fth).
\   sym:match        ( e:any pattern:any -- list )                     every way a pattern matches an expression
\   sym:rewrite-down ( e:any lib:ext{symlib} section:str -- any )      one top-down pass of a section
\   sym:rewrite-up   ( e:any lib:ext{symlib} section:str -- any )      one bottom-up pass of a section
\   sym:rewrite      ( e:any lib:ext{symlib} section:str -- any )      top-down passes until nothing changes

: match ( e:any pattern:any -- list )
  "Every way the pattern matches the expression e as a whole, as a list of records from pattern variable (with its ?) to the expression it stands for, in a fixed order that is the same on every host. The pattern is a text with ?x variables or an expression. A sum or a product matches in any order of its terms or factors, and a bare variable among them takes a share of the rest (x+?y against x+a+b gives ?y = a+b). A pattern sum or product with no bare variable may match some of the terms of e, and then the record has a key rest holding the others. More than 256 matches is E_LIMIT_VALUE. The same word as symlib:match." doc
  "Expressions" category
  e pattern symlib:match ;

: rewrite-down ( e:any lib:ext{symlib} section:str -- any )
  "One top-down pass of the rules of a section over e: each node, outermost first, takes the first rule that matches it (and whose condition holds), once, and the result is not looked into again in the same pass. A section the library lacks is E_RANGE. The same word as symlib:rewrite-down." doc
  "Expressions" category
  e lib section symlib:rewrite-down ;

: rewrite-up ( e:any lib:ext{symlib} section:str -- any )
  "One bottom-up pass of the rules of a section over e: the children first, then the node rebuilt from them takes the first rule that matches it, once. A section the library lacks is E_RANGE. The same word as symlib:rewrite-up." doc
  "Expressions" category
  e lib section symlib:rewrite-up ;

: rewrite ( e:any lib:ext{symlib} section:str -- any )
  "Top-down passes of the rules of a section until a pass leaves the expression unchanged. At most 1000 passes (E_LIMIT_STEPS); a form that comes round again within the last 64 is a cycle, E_RANGE with detail.cycle listing the expressions of the cycle. A section the library lacks is E_RANGE. The same word as symlib:rewrite." doc
  "Expressions" category
  e lib section symlib:rewrite ;

\ ---- Part 3 (M4.4): collect, expand, simplify, simplify-with, zero? (kernel/simplify.ts, kinds/sym/algprims.ts) ----

: collect ( x:any -- any )
  "Combine like terms and like factors, exactly: x+x is 2*x, 2*x+3*x is 5*x, x*x^2 is x^3, x*x^-1 is 1, x^a*x^b is x^(a+b). Terms that differ only in a numeric coefficient are combined (a coefficient that is a quantity too, unless the units do not match, then they stay apart). Nothing else is done: no function identity is applied. The result is the lowest kind that holds it. With math.angle deg an argument of sin, cos or tan is kept as written where collecting it would cancel or add its pi, which would change its unit. Deterministic and idempotent." doc
  "Algebra" category
  x sym:_collect ;

: expand ( x:any -- any )
  "Distribute products over sums and expand an integer power of a sum by the multinomial theorem: (x+1)*(x+2) is x^2+2*x+x+2: like terms are NOT combined (use collect), but the like factors of one term are (x*(x+1) is x^2+x). The number of terms is predicted first from the shape of the expression, and a prediction above 5000 is E_LIMIT_VALUE before any term is built; so is the k-th power of a sum for k above 64, so (x+1)^500 is refused at once. The rules of the base library section expand then apply (exp(a+b), the double angles of sin and cos, ln of a positive number times an expression). Function arguments and both sides of an equation are expanded too. With math.angle deg no rewrite may change whether an angle is written with pi, so the value stays the same." doc
  "Algebra" category
  x sym:_expand ;

: simplify ( x:any -- any )
  "Simplify with the base rule library: collect, then the rules of its section simplify bottom-up to a fixed point, then collect, repeated until nothing changes, so simplify of a result is the result. It is a fixed list of rules (MATH.md section 7.2), not a search: the result is not guaranteed minimal. With math.angle deg the rules that hold only in radians are not applied (asin(1) stays, and so does sin(x+pi)), so the value stays the same. A rule loop is E_RANGE with detail.cycle, more than 1000 passes E_LIMIT_STEPS." doc
  "Algebra" category
  x sym:_simplify ;

: simplify-with ( x:any lib:ext{symlib} -- any )
  "Simplify with the section simplify of the given library only: nothing is merged in, so pass symlib:base merged with the topic libraries to keep the base rules. A library without the section gives collect." doc
  "Algebra" category
  x lib sym:_simplify_with ;

: zero? ( x:any -- bool )
  "True when the expression simplifies to 0, after expanding if need be ((x+1)^2-x^2-2*x-1 is zero). True is a proof; false means not shown zero, which includes an expansion over the limits. An equation or a function is never zero." doc
  "Algebra" category
  x sym:_zero ;
