\ Copyright 2026 Darkcollective, LLC. Licensed under the Apache License, Version 2.0.
\ algebra: the public text ops of the pack (M4.7): simplify, collect, expand, eval, where, fill-in, approximate, rewrite and pretty on
\ expressions written as text (MATH.md section 6.3). The only vocabulary of the pack that is in the catalogue. Every op but
\ `show` and `to-text` takes an expression in the text grammar of `sym:parse` (x^2+3*x, 2[m]*x, sin(x)=1/2; no implicit
\ multiplication) and gives the canonical text of the result, as `sym:>str` writes it. `show` gives the expression as a
\ value of the kind `sym`, so that the output is drawn by the viewer, and `to-text` writes such a value as text again
\ (M6.1); the manifest declares it as the conversion the pipeline inserts before a step that takes text. Everything is FL
\ over the words of `sym` and `symlib`; there is no TypeScript of its own, so a text the grammar refuses is E_COERCE with
\ the offset of the first bad character, and the limits and errors of the engine (E_LIMIT_VALUE, E_LIMIT_STEPS, E_RANGE for
\ a rule cycle, E_UNITS) come through unchanged. The options of the run (math.mode, math.angle) are read by the engine,
\ never by a parameter, so the same pipeline means the same in every session.
\
\ A binding list is text: `x=1, y=1/2` (also one binding to a line, or separated by semicolons). A comma that does not
\ follow a complete `name=value` continues the value before it, so `x=atan2(1,2)` is one binding. The names are variable
\ names (pi, e and i are reserved), the values expressions or numbers; a later binding of a name replaces an earlier one.
\
\   algebra:simplify    ( x:str -- str )                                           simplify with the base rule library
\   algebra:collect     ( x:str -- str )                                           combine like terms and like factors
\   algebra:expand      ( x:str -- str )                                           distribute products and integer powers
\   algebra:eval        ( x:str bindings:str -- str )                              exact evaluation under the bindings
\   algebra:where       ( x:str bindings:str -- str )                              substitution of the variables only
\   algebra:fill-in     ( x:any -- str )                                           substitution of the browser's variables
\   algebra:define      ( definition:any -- )                                      a function of your own, stored under its name
\   algebra:reveal      ( x:any names:str others:choice -- str )                  the variables that lead to some letters, put in
\   algebra:side        ( x:str side:choice -- str )                               the left or the right side of an equation
\   algebra:linear?     ( x:str variable:str -- bool )                             whether a variable stands only to the first power
\   algebra:apply       ( x:str function:str -- str )                              a function written around its arguments
\   algebra:approximate ( x:str bindings:str -- str )                              evaluation, then the decimal value
\   algebra:rewrite     ( x:str rules:str section mode with-base -- str )          rewrite with a rule library written as text
\   algebra:pretty      ( x:str width:int -- str )                                 the 2-D layout, the lines joined by line breaks
\   algebra:show        ( x:str -- ext{sym} )                                      the expression as a value, for the viewer
\   algebra:to-text     ( x:ext{sym} -- str )                                      the text of such a value
IN: algebra

\ ---- private: text in, text out ----

\ Pipeline text often ends with a line break, so the text is trimmed of white space before it is read.
: _in ( t:str -- any )
  t util:trim-space sym:parse ;

\ ---- bindings ----

\ Where the = of a binding is, or -1: the = of a comparison (==, <= or >=) is not one.
: _equals ( p:str -- int )
  { "==" "<=" ">=" } p [ :> op :> t t op split "  " join ] reduce "=" index-of ;

\ Whether a bracket of p is still open, as in the first piece of F(x,y)=x+y.
: _open? ( p:str -- bool )
  p "(" split len p ")" split len > ;

\ The pieces of a binding list: one binding to a line or one after a comma or a semicolon. A piece with no = continues the
\ one before it (a comma inside a call), a blank piece is dropped, and a first piece with no = is not a binding.
: _add-piece ( acc:list p:str -- list )
  acc len 1 - :> last
  {
    [ acc len 0 > [ acc last nth _open? ] [ false ] if ] [ acc last acc last nth "," cat p cat set-nth ]
    [ p util:trim-space len 0 = ] [ acc ]
    [ p _open? p _equals 0 < and ] [ acc { p } cat ]
    [ p _equals 0 < acc len 0 = and ] [ "a binding is written name=value" fail-range ]
    [ p _equals 0 < ] [ acc last acc last nth "," cat p cat set-nth ]
    [ acc { p } cat ]
  } cond ;

: _pieces ( b:str -- list )
  b "\n" split "," join ";" split "," join "," split { } [ _add-piece ] reduce ;

\ A function put into the environment, from a definition such as F(x)=x^2+1.
: _put-function ( env:record p:str -- record )
  p _in sym:definition :> d
  d len 0 = [ "a function is defined as F(x)=x^2+1, with different letters between the brackets and a name of its own" fail-range ] when
  env d 0 nth d 1 nth d 2 nth sym:define ;

\ One binding put into the environment: the name must be a variable name, the value an expression that is not an equation.
: _put-binding ( env:record p:str -- record )
  p _equals :> at
  at 0 < [ "a binding is written name=value" fail-range ] when
  p 0 at slice "(" index-of 0 >= [ env p _put-function exit ] when
  p 0 at slice util:trim-space sym:var sym:>str :> name
  p at 1 + p len slice util:trim-space :> text
  text _equals 0 < [ ] [ "the value of a binding cannot be an equation" fail-range ] if
  env name text sym:parse put ;

: _env ( b:str -- record )
  b _pieces { } >record [ _put-binding ] reduce ;

\ ---- the ops ----

: simplify ( x:str -- str )
  "Simplify an expression with the base rule library: like terms and factors are combined, then the rules of the base section simplify are applied until nothing changes. It is a fixed list of rules, not a search, so the result is not guaranteed to be the shortest form: sin(x)^2+cos(x)^2 is 1 and x+x is 2*x, but a sum that needs a clever factoring stays. Simplifying a result gives the result. A text that is not an expression is E_COERCE with the offset of the first wrong character; a rule loop is E_RANGE and a pass count over 1000 is E_LIMIT_STEPS." doc
  "Algebra" category
  x _in sym:simplify sym:>str ;

META: simplify
  use-when "You have an expression such as x+x+0 or sin(x)^2+cos(x)^2 and want it in a shorter form, exactly." ;
  expects "An expression such as x^2+2*x+1 (use * for products)" ;
  see-also collect expand ;
;

: collect ( x:str -- str )
  "Combine like terms and like factors exactly: x+x is 2*x, 2*x+3*x is 5*x, x*x^2 is x^3. Terms that differ only in a numeric coefficient are combined. Nothing else is done: no product is expanded and no identity of a function is applied. Collecting a result gives the result." doc
  "Algebra" category
  x _in sym:collect sym:>str ;

META: collect
  use-when "You have a sum such as 2*x+3*x+y-x and want like terms and like factors combined, with nothing expanded or rewritten." ;
  expects "An expression such as 2*x+3*x (use * for products)" ;
  see-also expand ;
;

: expand ( x:str -- str )
  "Distribute products over sums and expand an integer power of a sum: (x+1)*(x+2) gives x^2+2*x+x+2, with the like terms not yet combined (follow it with collect or simplify). The like factors of one term are combined. A result of more than 5000 terms is refused before it is built (E_LIMIT_VALUE), so is the power of a sum above 64." doc
  "Algebra" category
  x _in sym:expand sym:>str ;

META: expand
  use-when "You have a product of sums such as (x+1)*(x+2) or a power such as (a+b)^3 and want it written out term by term." ;
  expects "An expression such as (x+1)^3 (use * for products)" ;
;

: eval ( x:str bindings:str="" -- str )
  "Evaluate an expression exactly, replacing each variable of the bindings by its value, written x=1, y=1/2 (or one to a line). A binding can also define a function, F(x)=x^2+1, which the expression may call as F(3). Variables stored in the browser are not read: use fill-in first for those. Where the math kinds give an exact result the function is applied: sqrt(4) is 2, sin(pi/6) is 1/2, abs(-3) is 3; where there is none the call stays (sqrt(2), ln(2)), and pi and e stay symbols. What is left unbound stays an unknown, so the result may still be an expression. When the option \"Exact or approximate\" (math.mode) is set to approx, a function of an exact number may give a decimal. With the option \"Angle unit\" (math.angle) set to deg, a number argument of sin, cos and tan is read as degrees, exact or decimal, and asin, acos, atan and atan2 give degrees (and with grad, gradians); an argument written with pi stays in radians. A text that is not an expression, or a name or value of the bindings the reader refuses, is E_COERCE; a binding that is not written name=value is E_RANGE; more than 256 bindings is E_LIMIT_VALUE; the work cap is E_LIMIT_STEPS." doc
  "Algebra" category
  x _in bindings _env sym:eval sym:>str ;

META: eval
  use-when "You have a formula such as x^2+y and values for its unknowns, such as x=3, y=1/2, and want the exact value, or the formula with them put in." ;
  param bindings "Values for the unknowns, written name=value, and functions, written F(x)=x^2+1, separated by commas or line breaks." ;
  expects "An expression such as x^2+y (use * for products)" ;
  see-also where approximate ;
;

: where ( x:str bindings:str -- str )
  "Substitute only: each variable named in the bindings (x=1, y=a+1) is replaced by its value and the result is put in canonical form, so numbers fold, but no function is applied and nothing is simplified: where of sin(x) with x=0 is sin(0), and of x*y with x=2 is 2*y. A function defined in the bindings, F(x)=x^2+1, is written out. Use eval to apply the functions. A text that is not an expression, or a name or value the reader refuses, is E_COERCE; a binding that is not written name=value is E_RANGE." doc
  "Algebra" category
  bindings _env :> env
  x _in env sym:expand-calls env sym:where sym:>str ;

META: where
  use-when "You want to put an expression, such as a+1, in place of a variable of a formula, without any function being evaluated or simplified." ;
  param bindings "The variables to replace, written name=value and separated by commas or line breaks." ;
  expects "An expression such as x^2+y (use * for products)" ;
  see-also eval ;
;

\ A value as an expression: a number, a quantity or an expression as it is, a text as it is read.
: _as-expression ( v:any -- any )
  v type "bytes" = [ v bytes>str ] [ v ] if :> w
  w type "str" = [ w _in ] [ w sym:>sym ] if ;

: _function ( name:str -- list )
  var:vars name contains? [ [ name var:rcl _as-expression sym:definition ] [ drop { } ] try ] [ { } ] if ;

\ env with the stored functions that e calls, and those that they call in turn.
: _add-functions ( env:record e:any path:list -- record )
  e sym:calls env [
    :> name :> acc
    path name contains? [ "the functions go round in a circle: " path { name } cat " -> " join cat fail-range ] when
    name _function :> d
    d len 0 = [ acc ] [ acc name d 1 nth d 2 nth sym:define d 2 nth path { name } cat recurse ] if
  ] reduce ;

\ e with the calls of stored functions written out.
: _with-functions ( e:any -- any )
  { } >record e { } _add-functions :> env
  env keys len 0 = [ e ] [ e env sym:expand-calls ] if ;

: _stored ( name:str -- any )
  name var:rcl :> v
  name _function len 0 > [ name " is a function: write it with its argument, as in " cat name cat "(2)" cat fail-range ] when
  [ v _as-expression ]
  [ drop "the variable " name cat " holds neither a number nor an expression, so it cannot go into this one" cat fail-range ] try ;

\ The names of the variables that stand in e. A name that no expression can hold, such as a-b, is not one of them.
: _letters ( e:any -- list )
  var:vars [ :> name [ e name sym:free-of not ] [ drop false ] try ] filter ;

: fill-in ( x:any -- str )
  "Put the variables that you stored in this browser in place of the letters of the same name: with 2 stored as A, A*x^2 gives 2*x^2. The names are matched exactly (capitals count), and a letter that names no variable stays. Every letter is replaced once, at the same time, so a letter inside a stored expression stays too. A function that you stored, as a variable F that holds F(x)=x^2+1, is written out wherever the formula calls it, also through other such functions: F(3) gives 10. As with where, no function is applied: follow it with eval or approximate for the value. A variable whose value is not a number, a quantity or an expression is E_RANGE when its name stands in the text. It takes a text or an expression value; a text that is not an expression is E_COERCE." doc
  "Algebra" category
  x _as-expression :> e
  e e _letters { } >record [ :> name name name _stored put ] reduce sym:where _with-functions sym:>str ;

: define ( definition:any -- )
  "Store a function of your own under its name: after \"F(x)=x^2+1\" algebra:define, fill-in writes F(3) out as 10 and F(a) as a^2+1. It may have several letters, F(x,y)=x+y, and call other functions of yours, but not itself. With a letter on the left, as in A=3+4, the value of the right side is stored: letters that name a variable are put in and the result is evaluated exactly. Anything else is E_RANGE. A Variable block that stores the text F(x)=x^2+1 as F does the same in a pipeline." doc
  "Algebra" category
  definition _as-expression :> e
  e sym:definition :> d
  d len 0 > [
    d 2 nth sym:calls d first contains? [ d first " calls itself" cat fail-range ] when
    e d first var:sto exit
  ] when
  e sym:sides :> r :> l
  [ l sym:>str sym:var sym:>str ] [ drop "a definition is written F(x)=x^2+1 or A=3+4" fail-range "" ] try :> name
  r r _letters { } >record [ :> n n n _stored put ] reduce sym:where _with-functions { } >record sym:eval name var:sto ;

META: fill-in
  use-when "You have a formula such as A*x^2 and stored values for its letters, in the console or with a Variable block, and want them put in." ;
  expects "An expression such as A*x^2 (use * for products)" ;
  see-also where eval ;
;

: _names-in ( names:str -- list )
  { "," ";" "\n" } names [ :> sep :> t t sep split " " join ] reduce util:words [ sym:var sym:>str ] map ;

\ The stored variables that stand in e and may be put in: not the ones asked for.
: _open-letters ( e:any wanted:list -- list )
  e _letters [ wanted swap contains? not ] filter ;

\ Whether the stored variable name leads to one of the wanted letters, itself or through other stored variables.
: _leads? ( name:str wanted:list path:list -- bool )
  path name contains? [ "the variables go round in a circle: " path { name } cat " -> " join cat fail-range ] when
  name _stored _with-functions :> v
  {
    [ wanted [ v swap sym:free-of not ] any? ] [ true ]
    [ v wanted _open-letters [ wanted path { name } cat recurse ] any? ]
  } cond ;

: _next-letters ( e:any wanted:list others:str -- list )
  e wanted _open-letters others "fill-in" = [ [ :> name name wanted { } _leads? drop true ] filter ] [ [ wanted { } _leads? ] filter ] if ;

: reveal ( x:any names:str others:choice{keep|fill-in}=keep -- str )
  "Show a letter that is hidden in stored variables. With X^2 stored as B, the names X turn A+B into A+X^2. Every stored variable that leads to one of the names, by itself or through other variables, is replaced by what it holds, until the names stand in the formula; the names themselves are never replaced. others says what happens to the stored variables that do not lead there: keep leaves their letters, fill-in puts their values in too. No function is applied: follow it with eval or simplify. Variables that refer to each other in a circle are E_RANGE, and so is a value that is no number, quantity or expression." doc
  "Algebra" category
  names _names-in :> wanted
  wanted len 0 = [ "give the letters to show, such as X or X, Y" fail-range ] when
  x _as-expression _with-functions :> start
  { start 0 } [ dup 0 nth wanted others _next-letters len 0 > ] [
    dup 1 nth :> rounds
    rounds 100 >= [ "the variables go round in a circle" fail-range ] when
    0 nth :> e
    e wanted others _next-letters { } >record [ :> name name name _stored _with-functions put ] reduce :> env
    { e env sym:where rounds 1 + }
  ] while 0 nth sym:>str ;

META: reveal
  use-when "You have a formula whose letters are stored variables, and want to see how it depends on a letter inside them." ;
  param names "The letters to show, separated by commas or spaces." ;
  param others "What to do with stored variables that do not lead to those letters." ;
  expects "An expression such as A+B" ;
  see-also fill-in ;
;

: side ( x:str side:choice{left|right}=left -- str )
  "The left or the right side of an equation: x+1=2*y gives x+1, and 2*y for right. An expression that is not an equation is its own left side, and its right side is 0." doc
  "Algebra" category
  x _in sym:sides :> r :> l
  side "left" = [ l ] [ r ] if sym:>str ;

META: side
  use-when "You have an equation and need one of its sides for the next step." ;
  param side "Which side to take." ;
  expects "An equation such as x+1=2*y" ;
  see-also where ;
;

: linear? ( x:str variable:str="x" -- bool )
  "Whether an expression or an equation is linear in a variable: after simplifying and multiplying out, the variable stands to the first power at most, and in no function, exponent or denominator. 3*(x+a)=b is linear in x, and so is x*y; x^2 and sin(x) are not. The other letters may stand in any way. One without the variable counts as linear." doc
  "Algebra" category
  x _in sym:sides :> r :> l
  variable util:trim-space sym:var sym:>str :> v
  [ l r - sym:simplify v sym:coeffs :> c 2 c len range [ :> k c k nth sym:zero? ] all? ] [ drop false ] try ;

META: linear?
  use-when "You want to know whether an equation can be solved for a variable by simple rearranging, or fits a linear method." ;
  param variable "The variable to look at." ;
  expects "An equation such as 3*(x+a)=b" ;
  see-also side ;
;

: apply ( x:str function:str -- str )
  "Write a function around its arguments: the data a, b+1 with the function f gives f(a,b+1). Each argument is read as an expression; they are separated by commas or line breaks. Nothing is evaluated: follow it with eval for the value of a known function such as sqrt." doc
  "Algebra" category
  function util:trim-space sym:var sym:>str "(" cat x util:trim-space "\n" split "," join cat ")" cat _in sym:>str ;

META: apply
  use-when "You have the arguments of a function as text and want the expression that calls it." ;
  param function "The name of the function, such as f or sqrt." ;
  expects "Arguments such as a, b+1" ;
  see-also eval ;
;

: approximate ( x:str bindings:str="" -- str )
  "Evaluate an expression and write its value as a decimal: sqrt(2) gives 1.4142135623730951, and with x=2, sin(x) gives the value of the sine of 2. The bindings are written x=2, y=1/2. An unknown left unbound stays, with the numbers around it made decimals (x+1 gives 1.0+x). With the option \"Angle unit\" (math.angle) set to deg, a number argument of sin, cos and tan is read as degrees, exact or decimal, and asin, acos, atan and atan2 give degrees (and with grad, gradians); an argument written with pi stays in radians, and keeps the symbol pi while it has an unknown. A text that is not an expression is E_COERCE, a binding that is not written name=value is E_RANGE." doc
  "Algebra" category
  x _in bindings _env sym:eval math:>num sym:>str ;

META: approximate
  use-when "You have an exact expression such as sqrt(2)+pi, or a formula with values for its unknowns, and want the number as a decimal." ;
  param bindings "Values for the unknowns, written name=value and separated by commas or line breaks." ;
  expects "An expression such as sqrt(2)+pi (use * for products)" ;
  see-also eval ;
;

: rewrite ( x:str rules:str section:str="simplify" mode:choice{fixed|down|up}=fixed with-base:bool=false -- str )
  "Rewrite an expression with rules written as text: sections in brackets, then rules lhs -> rhs or lhs -> rhs if condition, with ?x for a pattern variable, as in [simplify] then ?a+0 -> ?a. The named section is applied until nothing changes (fixed), or once top-down (down) or bottom-up (up). With with-base the rules go in front of the base library, so they win and its rules still apply. The same text and expression always give the same result; a rule loop is E_RANGE with the cycle in the detail, a section the rules lack is E_RANGE, a bad rule text is E_COERCE with its offset and line, and a pass count over 1000 is E_LIMIT_STEPS." doc
  "Algebra" category
  rules util:trim-space symlib:parse :> lib
  with-base [ symlib:base lib symlib:merge ] [ lib ] if :> all
  x _in :> e
  mode {
    "down" [ e all section symlib:rewrite-down ]
    "up" [ e all section symlib:rewrite-up ]
    [ e all section symlib:rewrite ]
  } case
  sym:>str ;

META: rewrite
  use-when "You have an expression and your own rewrite rules, such as ?a+0 -> ?a, and want the rules applied for you, one pass or until nothing changes." ;
  param rules "The rule text: a section header such as [simplify], then one rule per line, lhs -> rhs." ;
  param section "The section of the rules to apply." ;
  param mode "fixed repeats top-down passes until nothing changes; down and up make one pass." ;
  param with-base "Put the rules in front of the base library instead of using them alone." ;
  expects "An expression such as x+0 (use * for products)" ;
  see-also simplify ;
;

: pretty ( x:str width:int[8..512]=80 -- str )
  "Draw an expression in two dimensions as monospace text, the lines joined by line breaks: a fraction has a bar, an exponent is raised one line, a square root has a radical sign, and parentheses grow with their content. A sum or equation wider than the width wraps between terms; anything still wider is cut and ends in an ellipsis. At most 2000 lines; the same expression and width always give the same text. A text that is not an expression is E_COERCE with the offset of the first wrong character." doc
  "Algebra" category
  x _in width sym:layout "\n" join ;

META: pretty
  use-when "You have an expression such as (x+1)/(x-1) or sqrt(a^2+b^2) and want it laid out in two dimensions to read." ;
  param width "The widest line, in characters." ;
  expects "An expression such as (x+1)/(x-1) (use * for products)" ;
  see-also simplify ;
;

: show ( x:str -- ext{sym} )
  "Show an expression in two dimensions in the output: the text is read as an expression and nothing is simplified, only put in canonical form, so numbers fold (1+2 is 3) and like terms stay (x+x). This operation only displays, so put the operations that change the expression before it. An operation after it gets the text of the expression. A text that is not an expression is E_COERCE with the offset of the first wrong character." doc
  "Algebra" category
  x _in ;

META: show
  use-when "You have an expression, such as the result of simplify, and want to see it drawn with fraction bars, raised exponents and radical signs." ;
  expects "An expression such as (x^2+1)/sqrt(y) (use * for products)" ;
  see-also pretty simplify to-text ;
;

: to-text ( x:ext{sym} -- str )
  "Write an expression value, as show leaves it, back as its canonical text, which reads back to the same expression. It also takes the text an earlier operation gave, which is read as an expression (E_COERCE if it is not one). The pipeline input itself is bytes and is refused (E_TYPE), so put it after show or another operation." doc
  "Algebra" category
  x sym:>str ;

META: to-text
  use-when "You have an expression value, for example after show, and want it as plain text for another operation, the input or a file." ;
  expects "An expression value, as algebra:show leaves it" ;
  see-also show ;
;
