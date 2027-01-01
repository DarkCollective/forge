\ Copyright 2026 Darkcollective, LLC. Licensed under the Apache License, Version 2.0.
\ calc: the public text ops of the pack (M2.6): fractions, complex numbers and matrices for pipelines (MATH.md section 6.1).
\ The only vocabulary of the pack that is in the catalogue. Every op takes the text form of a value of the kinds `rat`, `cplx`
\ or `matrix` and gives the canonical text of the result, one result per line where there are several, as the text ops of
\ SYMBOLIC.md section 3.6 do. Everything is FL over the words of the internal vocabularies (rat, cplx, matrix, math); the
\ only conversion is the coercion of a `str` to the kind at a typed slot, so a text the kind refuses is E_COERCE with the
\ kind's message and offset. The options of the run (math.mode, math.angle, math.complex) are read by the kinds, never by a
\ parameter, so the same pipeline means the same in every session.
\
\   calc:fraction    ( x:str -- str )                  a fraction or an integer in lowest terms
\   calc:approximate ( x:str -- str )                  the decimal (num) form of a fraction, complex number or matrix
\   calc:complex     ( a:str b:ext{cplx} op:choice -- str )  a op b for two complex numbers (add, sub, mul, div)
\   calc:polar       ( z:str -- str )                  the modulus and the argument (per math.angle) on two lines
\   calc:rect        ( r:str theta:ext{cplx} -- str )   the complex number of modulus r and argument theta (per math.angle)
\   calc:det         ( m:str -- str )                  the determinant of a square matrix
\   calc:inverse     ( m:str -- str )                  the inverse of a square matrix
\   calc:round       ( x:str places:int by:choice direction:choice -- str )  a number rounded
\   calc:number-part ( x:str part:choice -- str )     the whole or fractional part, the sign, the first digits or the power of ten
\   calc:remainder   ( x:str divisor:str -- str )     what is left after a division
\   calc:root        ( x:str order:int -- str )       a real root
\   calc:percent     ( x:str percent:str what:choice -- str )     a percentage of a number, added to it or taken off it
\   calc:percent-share ( total:str part:str places:int -- str )   what percentage of the total a part is
\   calc:format-numbers ( text:str style:choice digits:int which:choice -- str )  the numbers of a text in one style
\   calc:pi-fraction ( x:str -- str )                  a decimal as a simple multiple of pi
\   calc:random      ( seed:str count:int what:choice from:str to:str -- str )  repeatable random numbers
\   calc:transpose   ( m:str -- str )                  the transpose
\   calc:trace       ( m:str -- str )                  the sum of the diagonal
\   calc:multiply    ( a:str b:ext{matrix} -- str )    the product of two matrices (or a vector and a matrix)
\   calc:solve       ( a:str b:ext{matrix} -- str )    x with a x = b
\   calc:show-matrix ( m:str -- ext{matrix} )          the matrix as a value, for the grid viewer
\   calc:matrix-text ( m:ext{matrix} -- str )          the text of a matrix value
IN: calc

\ ---- private: text in, text out ----

\ Pipeline text often ends with a line break, so the text is trimmed of white space before the kind reads it.
\ A typed slot coerces the text to the kind at the call, so these three are the parsers.
: _rat-in ( x:ext{rat} -- ext{rat} ) x ;
: _cplx-in ( z:ext{cplx} -- ext{cplx} ) z ;
: _mat-in ( m:ext{matrix} -- ext{matrix} ) m ;
: _rat ( t:str -- ext{rat} ) t util:trim-space _rat-in ;
: _cplx ( t:str -- ext{cplx} ) t util:trim-space _cplx-in ;
: _mat ( t:str -- ext{matrix} ) t util:trim-space _mat-in ;

\ A number, a complex number or a matrix from text: a matrix starts with a bracket, anything else is read as a complex
\ number (a plain real is one with a zero imaginary part) and demoted.
: _value ( t:str -- any )
  t util:trim-space :> u
  u "[" starts-with? [ u _mat ] [ u _cplx cplx:norm ] if ;

\ ---- fractions and approximation ----

: fraction ( x:str -- str )
  "Write a fraction in lowest terms, as its text: 6/4 gives 3/2, -2/6 gives -1/3, and 6/3 gives the integer 2. An integer is its own text. Text that is not a fraction, including a denominator of 0, is E_COERCE with the offset of the first wrong character." doc
  "Math" category
  x _rat rat:norm math:show ;

META: fraction
  use-when "You have a fraction such as 6/4 and want it in lowest terms, or a sum of ratios written out and want the exact reduced value." ;
  expects "A fraction written n/d, or an integer" ;
  see-also approximate ;
;

: approximate ( x:str -- str )
  "Convert an exact value to decimals: a fraction or an integer gives a decimal number (1/3 gives 0.3333333333333333), a complex number gives both parts as decimals, and a matrix gives every cell as a decimal. The result is the nearest double. The option \"Exact or approximate\" (math.mode) does not matter here: this is the explicit way to leave exact arithmetic. A text that is not a number or a matrix is E_COERCE with the offset of the first wrong character." doc
  "Math" category
  x _value math:>num math:show ;

META: approximate
  use-when "You have an exact result such as 1/3 or a matrix of fractions and want decimal numbers to read or to feed to a numeric step." ;
  expects "A fraction, a complex number (1/2+3i) or a matrix" ;
  see-also fraction ;
;

\ ---- everyday numbers ----

\ A real number from text, exactly: a whole number, a decimal or a fraction n/d of two of them.
: _real ( t:str -- any )
  t util:trim-space :> u
  u len 10000 > [ "a number may have at most 10000 characters" fail-range ] when
  u "/" split [ util:decimal-ratio ] map :> parts
  parts len 2 > parts [ len 0 = ] any? or [ u util:not-a-number ] when
  parts [ :> r r 0 nth r 1 nth rat:make ] map :> xs
  xs len 1 = [ xs 0 nth ] [
    xs 1 nth 0 = [ u util:not-a-number ] when
    xs 0 nth xs 1 nth rat:ratio
  ] if rat:norm ;

\ n / 10^p as a decimal with p digits after the point.
: _pointed ( n:int p:int -- str )
  n abs p 1 + zero-pad :> ds
  ds len p - :> cut
  ds 0 cut slice p 0 > [ "." cat ds cut ds len slice cat ] when
  n 0 < [ "-" swap cat ] when ;

\ A number as a decimal where it has a last digit, else as a fraction.
: _written ( x:any -- str )
  x rat:den 2 int>str-radix len :> p
  10 p pow :> unit
  unit x rat:den mod 0 <> [ x math:show exit ] when
  x unit * rat:num p _pointed [ 48 = ] trim-end [ 46 = ] trim-end ;

\ x as a whole number, a half going to the even one.
: _half-even ( x:any -- int )
  x floor :> low
  x low - 1 2 rat:make - :> past
  { [ past 0 < ] [ low ] [ past 0 > ] [ low 1 + ] [ low 2 mod low + ] } cond ;

\ x as a whole number, in a direction.
: _whole ( x:any direction:str -- int )
  direction {
    "down" [ x floor ]
    "up" [ x ceil ]
    "to-zero" [ x math:trunc ]
    "half-even" [ x _half-even ]
    [ x round ]
  } case ;

: round ( x:str places:int[-1000..1000]=2 by:choice{places|digits}=places direction:choice{nearest|half-even|down|up|to-zero}=nearest -- str )
  "Round a number, exactly: 2.675 to 2 places gives 2.68, which arithmetic in binary gets wrong. The input is a whole number, a decimal or a fraction. by set to places counts the digits after the point, all of them written (2.5 gives 2.50), and negative places round to tens, hundreds and so on; digits counts significant digits (1234.5 to 3 gives 1230) and needs at least 1. direction is nearest (a half goes away from zero), half-even (a half goes to the even digit, as banks and IEEE 754 do), down, up or to-zero, which cuts the digits off." doc
  "Math" category
  x _real :> r
  by "digits" = places 1 < and [ "at least 1 significant digit is needed" fail-range ] when
  by "digits" = [ places 1 - r math:exponent - ] [ places ] if :> p
  10 p abs pow :> unit
  p 0 < [ r unit rat:ratio direction _whole unit * ] [ r unit * direction _whole unit rat:ratio ] if :> v
  \ 9.99 to 2 digits is 10: a carry to a new digit leaves one place fewer
  by "digits" = v math:exponent r math:exponent > and [ p 1 - ] [ p ] if :> shown
  shown 0 < [ v math:show ] [ v 10 shown pow * rat:num shown _pointed ] if ;

META: round
  use-when "You want a number with a set number of decimal places or significant digits, such as an amount to 2 places, rounded the way it is done on paper." ;
  param places "How many digits: after the point, or significant ones. Negative places round to tens, hundreds and so on." ;
  param by "places counts the digits after the point; digits counts significant digits from the first." ;
  param direction "nearest sends a half away from zero; half-even sends it to the even digit; down, up and to-zero always go one way." ;
  expects "A number such as 2.675, 1234 or 22/7" ;
  see-also number-part approximate ;
;

\ The digits of a number with one before the point.
: _leading ( r:any -- any )
  r math:exponent :> e
  e 0 < [ r 10 e neg pow * ] [ r 10 e pow rat:ratio ] if ;

: number-part ( x:str part:choice{whole|fraction|sign|leading|exponent}=whole -- str )
  "One part of a number: whole is what stands before the point (-3.7 gives -3), fraction what stands after it (-0.7; the two add up to the number), sign is -1, 0 or 1, and leading and exponent take the number apart as in scientific notation (1234 is 1.234 times 10 to the power 3, so 1.234 and 3). Exact for whole numbers, decimals and fractions." doc
  "Math" category
  x _real :> r
  part {
    "whole" [ r math:trunc int>str ]
    "fraction" [ r math:frac _written ]
    "sign" [ r math:sign int>str ]
    "leading" [ r _leading _written ]
    [ r math:exponent int>str ]
  } case ;

META: number-part
  use-when "You want the whole part, the part after the point, the sign or the power of ten of a number." ;
  param part "whole, fraction, sign, leading (the digits with one before the point) or exponent (the power of ten)." ;
  expects "A number such as -3.7, 1234 or 22/7" ;
  see-also round remainder ;
;

: remainder ( x:str divisor:str="1" -- str )
  "What is left of a number after taking away the divisor a whole number of times, exactly: 7.5 and 2 give 1.5, and 0.3 and 0.1 give 0. The result has the sign of the divisor (-7 and 3 give 2). Both are whole numbers, decimals or fractions; a divisor of 0 is E_DIV_ZERO." doc
  "Math" category
  x _real divisor _real math:remainder _written ;

META: remainder
  use-when "You want the remainder of a division of decimals or fractions, such as how much of a 7.5 metre length is left after cutting 2 metre pieces." ;
  param divisor "The number to divide by." ;
  expects "A number such as 7.5 or 22/7" ;
  see-also number-part ;
;

: root ( x:str order:int[1..1000]=3 -- str )
  "The real root of a number: order 2 is the square root, 3 the cube root, and so on. -8 with order 3 gives -2, where a power of 1/3 would give a complex number. It is exact where it can be: 27/8 gives 3/2 and 0.001 gives 0.1. Any other root is E_RANGE in exact mode and a decimal when the option \"Exact or approximate\" (math.mode) is approx. An even root of a negative number is not real, so E_RANGE." doc
  "Math" category
  x _real order math:root :> r
  r type "num" = [ r math:show ] [ r _written ] if ;

META: root
  use-when "You want the cube root, fourth root or another root of a number, of a negative one too when the order is odd." ;
  param order "Which root: 2 for the square root, 3 for the cube root, and so on." ;
  expects "A number such as -8, 0.001 or 27/8" ;
;

: percent ( x:str percent:str="10" what:choice{of|add|take-off}=of -- str )
  "A percentage of a number, exactly: 15 percent of 80 is 12. add gives the number with it added, as for a tax or a tip (92), and take-off the number less it, as for a discount (68). The percentage is written with or without its % sign; both are whole numbers, decimals or fractions." doc
  "Math" category
  x _real :> r
  percent util:trim-space :> p
  r p "%" ends-with? [ p 0 p len 1 - slice ] [ p ] if _real 100 rat:ratio * :> part
  what { "of" [ part ] "add" [ r part + ] [ r part - ] } case _written ;

META: percent
  use-when "You want a percentage of an amount, or the amount with a tax added or a discount taken off." ;
  param percent "The percentage, such as 15 or 7.5%." ;
  param what "of gives the percentage alone, add the number with it added, take-off the number less it." ;
  expects "A number such as 80 or 19.99" ;
  see-also percent-share ;
;

: percent-share ( total:str part:str places:int[0..100]=2 -- str )
  "What percentage of the total another number is: 20 is 25% of 80. It is rounded to at most the given number of decimal places, a half away from zero, with no zeros at the end: 1 of 3 is 33.33%. A total of 0 is E_DIV_ZERO." doc
  "Math" category
  part _real 100 * total _real rat:ratio places math:round-to _written "%" cat ;

META: percent-share
  use-when "You want to know what percentage of a total a part of it is, such as how much of a budget has been spent." ;
  param part "The number whose share of the total you want." ;
  param places "The most digits after the point." ;
  expects "The total, such as 80 or 19.99" ;
  see-also percent ;
;

\ ---- multiples of pi ----

\ pi to 35 digits, far more than the text of a number has to be held against.
: _pi ( -- any ) 314159265358979323846264338327950288 10 35 pow rat:ratio ;

\ The fraction with the smallest denominator from lo to hi, both above 0.
: _simplest ( lo:any hi:any -- any )
  lo ceil :> up
  up hi <= [ up exit ] when
  lo floor :> low
  low 1 1 hi low - rat:ratio 1 lo low - rat:ratio recurse rat:ratio + ;

\ How far a decimal can be from the number it stands for: half a unit of its last digit, and the rounding of a double.
: _doubt ( t:str x:any -- any )
  x abs 10 15 pow rat:ratio :> rounding
  t lower "e" split :> parts
  parts first "." split :> digits
  digits len 2 < [ rounding exit ] when
  parts len 2 = [ parts second str>int ] [ 0 ] if digits second len - :> last
  last 0 < [ 1 10 last neg pow rat:ratio ] [ 10 last pow ] if 2 rat:ratio :> half
  half rounding > [ half ] [ rounding ] if ;

: _pi-text ( q:any -- str )
  q rat:num :> n
  n abs 1 = [ "pi" ] [ n abs int>str "*pi" cat ] if
  q rat:den 1 > [ "/" cat q rat:den int>str cat ] when
  n 0 < [ "-" swap cat ] when ;

: pi-fraction ( x:str -- str )
  "Write a decimal as a simple fraction of pi: 0.7853981633974483 gives pi/4, and -2.0943951 gives -2*pi/3. It takes the smallest denominator, up to 1000, that agrees with every digit written, so 3.14 gives pi and 3.15 does not. A number that is no such multiple, or that has too few digits to tell, is E_RANGE. 0 gives 0." doc
  "Math" category
  x util:trim-space :> t
  t _real :> value
  value 0 = [ "0" exit ] when
  t value _doubt :> doubt
  value abs doubt <= [ "too few digits to tell a multiple of pi" fail-range ] when
  value abs doubt - _pi rat:ratio value abs doubt + _pi rat:ratio _simplest :> q
  q rat:den :> d
  \ a chance match is likely once the width of the interval nears 1/d^2
  d 1000 > 20 doubt * d d * * _pi > or [
    "this is not a simple multiple of pi, or it has too few digits to tell" fail-range
  ] when
  value 0 < [ q neg ] [ q ] if _pi-text ;

META: pi-fraction
  use-when "You have an angle or another result as a decimal, such as 1.0471975511965976, and want it as a fraction of pi." ;
  expects "A decimal such as 0.7853981633974483" ;
  see-also fraction ;
;

\ ---- repeatable random numbers ----

: random ( seed:str count:int[1..1000]=1 what:choice{decimal|whole}=decimal from:str="0" to:str="1" -- str )
  "Random numbers that can be repeated: the data input is the seed, any text, and the same seed always gives the same numbers, one to a line. A longer list starts with the shorter one. decimal gives numbers from the lower limit up to, but not including, the upper one; whole gives whole numbers from the lower limit to the upper one, both included, so 1 and 6 throw a die. Anyone who knows the seed can work them out: do not use them for keys or passwords. A lower limit that is not below the upper one, or a range of more than 10^9 whole numbers, is E_RANGE." doc
  "Math" category
  from _real :> lo
  to _real :> hi
  what "whole" = [
    lo rat:den hi rat:den max 1 > [ "whole numbers need whole limits" fail-range ] when
    hi lo < [ "the lower limit is above the upper one" fail-range ] when
    hi lo - 1 + :> span
    span 10 9 pow > [ "at most 10^9 different whole numbers" fail-range ] when
    seed count math:seeded [ span * 2 53 pow div lo + int>str ] map "\n" join exit
  ] when
  hi lo <= [ "the lower limit must be below the upper one" fail-range ] when
  lo math:>num :> low
  hi lo - math:>num :> width
  seed count math:seeded [ int>num 9007199254740992.0 / width * low + value:to-text ] map "\n" join ;

META: random
  use-when "You want made-up numbers for a test or a simulation that come out the same each time." ;
  param count "How many numbers." ;
  param what "decimal, or whole for whole numbers with both limits included." ;
  param from "The lower limit." ;
  param to "The upper limit: not reached by decimals, included for whole numbers." ;
  expects "The seed: any text, such as 42" ;
  alias rand ;
;

: format-numbers ( text:str style:choice{significant|fixed|scientific|engineering}=significant digits:int[0..20]=6 which:choice{measured|all}=measured -- str )
  "The numbers of a text written in one style, and the rest of the text as it is. significant keeps that many digits and drops zeros at the end; fixed has that many digits after the point; scientific is 1.234e5; engineering is the same with a power that is a multiple of three, 123.4e3, and that many digits after the first. A half is rounded away from zero, by the decimal as it is written. In fixed, a number that would show as zero is written as in scientific. measured takes decimals and whole numbers with a unit, such as 1500[N*m]; all takes other whole numbers too. A number inside a name, a version, a date, a fraction or a power stays, as does a line that starts with #." doc
  "Math" category
  text style digits which "all" = _format ;

META: format-numbers
  use-when "A result has more digits than you want to read, or you want fixed, scientific or engineering notation." ;
  param digits "How many digits: all of them for significant, after the point for fixed and scientific, after the first digit for engineering." ;
  param which "measured leaves counts such as 7 alone; all writes them in the style as well." ;
  see-also round ;
;

\ ---- complex numbers ----

: complex ( a:str b:ext{cplx} op:choice{add|sub|mul|div}=add -- str )
  "Calculate a op b for two complex numbers: add, sub, mul or div. A number is written as a real part and an imaginary part, 3+4i, -i, 2i or 1/2-3/4i, or as a plain real such as 5 or 2/3. The result is exact where its parts are exact, and is a plain real when its imaginary part comes to 0. Division by 0 is E_DIV_ZERO. Text that is not a complex number is E_COERCE with the offset of the first wrong character." doc
  "Math" category
  a _cplx :> x
  op {
    "add" [ x b + ]
    "sub" [ x b - ]
    "mul" [ x b * ]
    [ x b / ]
  } case
  cplx:norm math:show ;

META: complex
  use-when "You want to add, subtract, multiply or divide two complex numbers written as text, such as 3+4i and 1-2i, and keep the result exact." ;
  param b "The second number, written the same way as the data input." ;
  param op "The operation: add, sub, mul or div (the data input is on the left)." ;
  expects "A complex number such as 3+4i, or a real such as 5" ;
  see-also polar rect ;
;

: polar ( z:str -- str )
  "The modulus and the argument of a complex number, one on each line. The modulus is exact where it is (3+4i gives 5); the argument is in radians, or in degrees or gradians when the option \"Angle unit\" (math.angle) is deg or grad, where a point on an axis or a diagonal has an exact argument (-1 gives 180 degrees; in radians a negative integer gives the decimal pi). Where there is no exact modulus or argument the result is E_RANGE in exact mode and a decimal when the option \"Exact or approximate\" (math.mode) is approx. The argument of 0 is 0." doc
  "Math" category
  z _cplx cplx:norm :> w
  w abs math:show "\n" cat w math:arg math:show cat ;

META: polar
  use-when "You have a complex number such as 3+4i and want its distance from the origin and its angle, for example to read it as a vector or a phasor." ;
  expects "A complex number such as 3+4i, or a real such as -2" ;
  see-also rect complex ;
;

: rect ( r:str theta:ext{cplx} -- str )
  "The complex number of modulus r and argument theta, written as its real and imaginary parts. The argument is read in radians, or in degrees or gradians when the option \"Angle unit\" (math.angle) is deg or grad. The result is exact only for an exact modulus and an argument of 0 or, in degrees, a multiple of 90, in gradians of 100 (r 0 gives r, 5 and 90 give 5i); any other exact pair is E_RANGE in exact mode and a decimal when the option \"Exact or approximate\" (math.mode) is approx. r and theta must be real; a complex one is E_TYPE." doc
  "Math" category
  r _cplx cplx:norm theta cplx:norm cplx:polar cplx:norm math:show ;

META: rect
  use-when "You have a length and an angle, such as 5 at 90 degrees, and want the real and imaginary parts of the complex number." ;
  param theta "The argument, a real number, in the unit of math.angle." ;
  expects "The modulus: a real number such as 5 or 3/2" ;
  see-also polar complex ;
;

\ ---- matrices ----

: det ( m:str -- str )
  "The determinant of a square matrix. It is exact for whole-number, fraction and complex cells, and the whole number when the cells are whole numbers: [[1, 2], [3, 4]] gives -2. A singular matrix has the determinant 0. A matrix that is not square, or a vector, is E_RANGE; text that is not a matrix is E_COERCE with the offset of the first wrong character." doc
  "Math" category
  m _mat matrix:det math:show ;

META: det
  use-when "You have a square matrix and want to know whether it can be inverted (a determinant of 0 means it cannot) or the factor by which it scales area." ;
  expects "A square matrix such as [[1, 2], [3, 4]]" ;
  see-also inverse solve ;
;

: inverse ( m:str -- str )
  "The inverse of a square matrix, exact for whole-number, fraction and complex cells: [[1, 2], [3, 4]] gives [[-2, 1], [3/2, -1/2]]. A singular matrix is E_RANGE with the reason singular; a matrix that is not square is E_RANGE; text that is not a matrix is E_COERCE with the offset of the first wrong character." doc
  "Math" category
  m _mat matrix:inv math:show ;

META: inverse
  use-when "You have a square matrix and want the matrix that undoes it, as exact fractions." ;
  expects "A square matrix such as [[1, 2], [3, 4]]" ;
  see-also det solve multiply ;
;

: transpose ( m:str -- str )
  "The transpose of a matrix: rows become columns, so [[1, 2, 3], [4, 5, 6]] gives [[1, 4], [2, 5], [3, 6]]. A vector such as [1 2 3] is one row and gives the column [[1], [2], [3]]. Text that is not a matrix is E_COERCE with the offset of the first wrong character." doc
  "Math" category
  m _mat matrix:transpose math:show ;

META: transpose
  use-when "You have a matrix or a vector and want its rows and columns swapped, for example to turn a row into a column." ;
  expects "A matrix [[1, 2], [3, 4]] or a vector [1 2 3]" ;
  see-also multiply ;
;

: trace ( m:str -- str )
  "The sum of the diagonal of a square matrix: [[1, 2], [3, 4]] gives 5, and a 1 by 1 matrix gives its one cell. A matrix that is not square, or a vector, is E_RANGE. Text that is not a matrix is E_COERCE with the offset of the first wrong character." doc
  "Math" category
  m _mat matrix:trace math:show ;

META: trace
  use-when "You have a square matrix and want the sum of its diagonal." ;
  expects "A square matrix such as [[1, 2], [3, 4]]" ;
  see-also det ;
;

: multiply ( a:str b:ext{matrix} -- str )
  "The product of two matrices, a on the left: the columns of a must equal the rows of b, so [[1, 2], [3, 4]] times [[0, 1], [1, 0]] gives [[2, 1], [4, 3]]. A vector on the left is read as a row, and a vector on the right as a column, and the result is a vector. Two vectors are E_TYPE: take the dot product instead. A shape that does not fit is E_RANGE, and text that is not a matrix is E_COERCE with the offset of the first wrong character. The second matrix is at most 4,096 characters here; a longer matrix can come from a register." doc
  "Math" category
  a _mat b * math:show ;

META: multiply
  use-when "You have two matrices, or a matrix and a vector, and want their product, for example to apply a transformation or to check an inverse." ;
  param b "The matrix on the right, written the same way as the data input." ;
  expects "A matrix [[1, 2], [3, 4]] or a vector [1 2]" ;
  see-also inverse solve ;
;

: solve ( a:str b:ext{matrix} -- str )
  "Solve a x = b for x. a is an m by n matrix with m at least n, and b is a vector of length m (x is a vector of length n) or an m by p matrix (x is n by p). The answer is exact for whole-number, fraction and complex cells. A system with no unique solution is E_RANGE with the reason singular, and one whose equations contradict each other is E_RANGE with the reason inconsistent. A shape that does not fit is E_RANGE, and text that is not a matrix is E_COERCE with the offset of the first wrong character. The right-hand side is at most 4,096 characters here; a longer matrix can come from a register." doc
  "Math" category
  a _mat b matrix:solve math:show ;

META: solve
  use-when "You have a system of linear equations, as a matrix of coefficients and a vector of right-hand sides, and want the exact solution." ;
  param b "The right-hand side: a vector such as [5 6], or a matrix with one column for each system." ;
  expects "The matrix of coefficients, [[1, 2], [3, 4]]" ;
  see-also inverse det multiply ;
;

\ ---- the grid viewer ----

: show-matrix ( m:str -- ext{matrix} )
  "Show a matrix or a vector as a grid with numbered rows and columns: the text is read and the output is a matrix value, which the output pane draws as a table. It only displays: it calculates nothing and leaves every cell as written (a fraction is shown in lowest terms). Put other operations before it; a calc operation placed after it reads the matrix as its text again. Text that is not a matrix is E_COERCE with the offset of the first wrong character." doc
  "Math" category
  m _mat ;

META: show-matrix
  use-when "You have a matrix or vector as text and want to read it as a grid. It only displays, so put other operations before it." ;
  expects "A matrix [[1, 2], [3, 4]] or a vector [1 2 3]" ;
  see-also matrix-text ;
;

: matrix-text ( m:ext{matrix} -- str )
  "The text of a matrix value, [[1, 2], [3, 4]], or [1 2 3] for a vector: the form that every calc operation reads. The pipeline calls this operation by itself where an operation that takes text follows show-matrix. Data that is not a matrix value or its text is an error." doc
  "Math" category
  m math:show ;

META: matrix-text
  use-when "You have a matrix shown as a grid and want its text again, to move it to the input or give it to a text operation." ;
  expects "A matrix value, as show-matrix gives it" ;
  see-also show-matrix ;
;
