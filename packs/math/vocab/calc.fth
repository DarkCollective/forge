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
\   calc:transpose   ( m:str -- str )                  the transpose
\   calc:trace       ( m:str -- str )                  the sum of the diagonal
\   calc:multiply    ( a:str b:ext{matrix} -- str )    the product of two matrices (or a vector and a matrix)
\   calc:solve       ( a:str b:ext{matrix} -- str )    x with a x = b
\   calc:show-matrix ( m:str -- ext{matrix} )          the matrix as a value, for the grid viewer
\   calc:matrix-text ( m:ext{matrix} -- str )          the text of a matrix value
IN: calc

\ ---- private: text in, text out ----

\ Pipeline text often ends with a line break, so the text is trimmed of white space before the kind reads it.
: _trim ( t:str -- str )
  t [ space? ] trim-start [ space? ] trim-end ;

\ A typed slot coerces the text to the kind at the call, so these three are the parsers.
: _rat-in ( x:ext{rat} -- ext{rat} ) x ;
: _cplx-in ( z:ext{cplx} -- ext{cplx} ) z ;
: _mat-in ( m:ext{matrix} -- ext{matrix} ) m ;
: _rat ( t:str -- ext{rat} ) t _trim _rat-in ;
: _cplx ( t:str -- ext{cplx} ) t _trim _cplx-in ;
: _mat ( t:str -- ext{matrix} ) t _trim _mat-in ;

\ A number, a complex number or a matrix from text: a matrix starts with a bracket, anything else is read as a complex
\ number (a plain real is one with a zero imaginary part) and demoted.
: _value ( t:str -- any )
  t _trim :> u
  u "[" starts-with? [ u _mat ] [ u _cplx cplx:norm ] if ;

\ The text of a result: an ext value prints itself (the text form of its kind), a plain int or num is written by value:to-text.
: _text ( x:any -- str )
  x type "ext" = [ x ext>text ] [ x value:to-text ] if ;

\ ---- fractions and approximation ----

: fraction ( x:str -- str )
  "Write a fraction in lowest terms, as its text: 6/4 gives 3/2, -2/6 gives -1/3, and 6/3 gives the integer 2. An integer is its own text. Text that is not a fraction, including a denominator of 0, is E_COERCE with the offset of the first wrong character." doc
  "Math" category
  x _rat rat:norm _text ;

META: fraction
  use-when "You have a fraction such as 6/4 and want it in lowest terms, or a sum of ratios written out and want the exact reduced value." ;
  expects "A fraction written n/d, or an integer" ;
  see-also approximate ;
;

: approximate ( x:str -- str )
  "Convert an exact value to decimals: a fraction or an integer gives a decimal number (1/3 gives 0.3333333333333333), a complex number gives both parts as decimals, and a matrix gives every cell as a decimal. The result is the nearest double. The option \"Exact or approximate\" (math.mode) does not matter here: this is the explicit way to leave exact arithmetic. A text that is not a number or a matrix is E_COERCE with the offset of the first wrong character." doc
  "Math" category
  x _value math:>num _text ;

META: approximate
  use-when "You have an exact result such as 1/3 or a matrix of fractions and want decimal numbers to read or to feed to a numeric step." ;
  expects "A fraction, a complex number (1/2+3i) or a matrix" ;
  see-also fraction ;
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
  cplx:norm _text ;

META: complex
  use-when "You want to add, subtract, multiply or divide two complex numbers written as text, such as 3+4i and 1-2i, and keep the result exact." ;
  param b "The second number, written the same way as the data input." ;
  param op "The operation: add, sub, mul or div (the data input is on the left)." ;
  expects "A complex number such as 3+4i, or a real such as 5" ;
  see-also polar rect ;
;

: polar ( z:str -- str )
  "The modulus and the argument of a complex number, one on each line. The modulus is exact where it is (3+4i gives 5); the argument is in radians, or in degrees when the option \"Angle unit\" (math.angle) is deg, where a point on an axis or a diagonal has an exact argument (-1 gives 180; in radians a negative integer gives the decimal pi). Where there is no exact modulus or argument the result is E_RANGE in exact mode and a decimal when the option \"Exact or approximate\" (math.mode) is approx. The argument of 0 is 0." doc
  "Math" category
  z _cplx cplx:norm :> w
  w abs _text "\n" cat w math:arg _text cat ;

META: polar
  use-when "You have a complex number such as 3+4i and want its distance from the origin and its angle, for example to read it as a vector or a phasor." ;
  expects "A complex number such as 3+4i, or a real such as -2" ;
  see-also rect complex ;
;

: rect ( r:str theta:ext{cplx} -- str )
  "The complex number of modulus r and argument theta, written as its real and imaginary parts. The argument is read in radians, or in degrees when the option \"Angle unit\" (math.angle) is deg. The result is exact only for an exact modulus and an argument of 0 or, in degrees, a multiple of 90 (r 0 gives r, 5 and 90 give 5i); any other exact pair is E_RANGE in exact mode and a decimal when the option \"Exact or approximate\" (math.mode) is approx. r and theta must be real; a complex one is E_TYPE." doc
  "Math" category
  r _cplx cplx:norm theta cplx:norm cplx:polar cplx:norm _text ;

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
  m _mat matrix:det _text ;

META: det
  use-when "You have a square matrix and want to know whether it can be inverted (a determinant of 0 means it cannot) or the factor by which it scales area." ;
  expects "A square matrix such as [[1, 2], [3, 4]]" ;
  see-also inverse solve ;
;

: inverse ( m:str -- str )
  "The inverse of a square matrix, exact for whole-number, fraction and complex cells: [[1, 2], [3, 4]] gives [[-2, 1], [3/2, -1/2]]. A singular matrix is E_RANGE with the reason singular; a matrix that is not square is E_RANGE; text that is not a matrix is E_COERCE with the offset of the first wrong character." doc
  "Math" category
  m _mat matrix:inv _text ;

META: inverse
  use-when "You have a square matrix and want the matrix that undoes it, as exact fractions." ;
  expects "A square matrix such as [[1, 2], [3, 4]]" ;
  see-also det solve multiply ;
;

: transpose ( m:str -- str )
  "The transpose of a matrix: rows become columns, so [[1, 2, 3], [4, 5, 6]] gives [[1, 4], [2, 5], [3, 6]]. A vector such as [1 2 3] is one row and gives the column [[1], [2], [3]]. Text that is not a matrix is E_COERCE with the offset of the first wrong character." doc
  "Math" category
  m _mat matrix:transpose _text ;

META: transpose
  use-when "You have a matrix or a vector and want its rows and columns swapped, for example to turn a row into a column." ;
  expects "A matrix [[1, 2], [3, 4]] or a vector [1 2 3]" ;
  see-also multiply ;
;

: trace ( m:str -- str )
  "The sum of the diagonal of a square matrix: [[1, 2], [3, 4]] gives 5, and a 1 by 1 matrix gives its one cell. A matrix that is not square, or a vector, is E_RANGE. Text that is not a matrix is E_COERCE with the offset of the first wrong character." doc
  "Math" category
  m _mat matrix:trace _text ;

META: trace
  use-when "You have a square matrix and want the sum of its diagonal." ;
  expects "A square matrix such as [[1, 2], [3, 4]]" ;
  see-also det ;
;

: multiply ( a:str b:ext{matrix} -- str )
  "The product of two matrices, a on the left: the columns of a must equal the rows of b, so [[1, 2], [3, 4]] times [[0, 1], [1, 0]] gives [[2, 1], [4, 3]]. A vector on the left is read as a row, and a vector on the right as a column, and the result is a vector. Two vectors are E_TYPE: take the dot product instead. A shape that does not fit is E_RANGE, and text that is not a matrix is E_COERCE with the offset of the first wrong character. The second matrix is at most 4,096 characters here; a longer matrix can come from a register." doc
  "Math" category
  a _mat b * _text ;

META: multiply
  use-when "You have two matrices, or a matrix and a vector, and want their product, for example to apply a transformation or to check an inverse." ;
  param b "The matrix on the right, written the same way as the data input." ;
  expects "A matrix [[1, 2], [3, 4]] or a vector [1 2]" ;
  see-also inverse solve ;
;

: solve ( a:str b:ext{matrix} -- str )
  "Solve a x = b for x. a is an m by n matrix with m at least n, and b is a vector of length m (x is a vector of length n) or an m by p matrix (x is n by p). The answer is exact for whole-number, fraction and complex cells. A system with no unique solution is E_RANGE with the reason singular, and one whose equations contradict each other is E_RANGE with the reason inconsistent. A shape that does not fit is E_RANGE, and text that is not a matrix is E_COERCE with the offset of the first wrong character. The right-hand side is at most 4,096 characters here; a longer matrix can come from a register." doc
  "Math" category
  a _mat b matrix:solve _text ;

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
  m _text ;

META: matrix-text
  use-when "You have a matrix shown as a grid and want its text again, to move it to the input or give it to a text operation." ;
  expects "A matrix value, as show-matrix gives it" ;
  see-also show-matrix ;
;
