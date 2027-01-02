\ Copyright 2026 Darkcollective, LLC. Licensed under the Apache License, Version 2.0.
\ matrix: the matrix kind `matrix` (M2.3 and M2.4): construction, accessors and the linear algebra words (MATH.md section 6.1). Internal: a pipeline reaches it through `calc:*`.
\ The kind and its private words are TypeScript (src/kinds/matrix/, src/prims/matrix.ts); the public words are FL. A matrix holds scalars
\ (int, num, fraction, complex number) and is written [[1, 2], [3, 4]]; a vector is a flat sequence, [1 2 3], stored as one row. Indexes are
\ 0-based, as in core. `len`, `nth`, `cat`, `slice`, `rev` and the arithmetic words work on a matrix directly (on rows; on elements for a vector).
\
\   matrix:from-list ( rows:list -- any )      a matrix from a list of rows, or a vector from a flat list
\   matrix:identity  ( n:int -- any )          the n by n identity, int cells
\   matrix:rows      ( m:any -- int )          the number of rows (1 for a vector)
\   matrix:cols      ( m:any -- int )          the number of columns (the length of a vector)
\   matrix:at        ( m:any i:int j:int -- any )  the cell at row i, column j
\   matrix:to-list   ( m:any -- list )         a list of row lists (a flat list for a vector)
\   matrix:transpose ( m:any -- any )          rows become columns (a vector gives an n by 1 matrix)
\   matrix:trace     ( m:any -- any )          the sum of the diagonal
\   matrix:det       ( m:any -- any )          the determinant (exact for exact cells)
\   matrix:inv       ( m:any -- any )          the inverse (E_RANGE singular)
\   matrix:solve     ( a:any b:any -- any )    x with a x = b
\   matrix:dot       ( a:any b:any -- any )    the dot product of two vectors
\   matrix:cross     ( a:any b:any -- any )    the cross product of two 3-vectors
\   matrix:vnorm     ( m:any -- any )          the Euclidean norm
\   matrix:null-space ( m:any -- list )        the whole-number vectors x with m x = 0, a basis of them
\   matrix:map       ( m:any f:quot -- any )   apply f to every cell
IN: matrix

: from-list ( rows:list -- any )
  "A matrix from a list of rows, each a list of scalars (int, num, fraction or complex number), or a vector from a flat list of scalars. Every row must have the same length; an empty list or an empty row is E_RANGE, a cell that is not a scalar (a matrix, a string, a list) is E_TYPE, and a shape over 256 rows or columns or over the cell cap (4096; 1024 in an untrusted run) is E_LIMIT_VALUE. The result is never demoted: a 1 by 1 list is a matrix." doc
  "Matrices" category
  rows matrix:_from-list ;

: identity ( n:int[1..256] -- any )
  "The n by n identity matrix: int 1 on the diagonal, int 0 elsewhere. n is from 1 to 256 (a larger identity is also over the cell cap)." doc
  "Matrices" category
  0 n range [ :> i 0 n range [ i = [ 1 ] [ 0 ] if ] map ] map matrix:_from-list ;

: rows ( m:any -- int )
  "The number of rows of a matrix; a vector has 1." doc
  "Matrices" category
  m matrix:_rows ;

: cols ( m:any -- int )
  "The number of columns of a matrix, or the length of a vector." doc
  "Matrices" category
  m matrix:_cols ;

: at ( m:any i:int j:int -- any )
  "The cell at row i and column j, counted from 0 as nth is. A vector has only row 0, so its elements are at 0 j. An index outside the shape is E_RANGE." doc
  "Matrices" category
  m i j matrix:_at ;

: to-list ( m:any -- list )
  "The cells as a list of row lists, each a list of scalars; a vector gives one flat list. It is the inverse of from-list." doc
  "Matrices" category
  m matrix:_vector? [ m matrix:_cells ] [ 0 m len range [ m swap nth matrix:_cells ] map ] if ;

\ ---- M2.4 (det, inv, solve, transpose, trace, dot, cross, vnorm, map) is appended below this line ----

: transpose ( m:any -- any )
  "The transpose: rows become columns. A vector is one row, so its transpose is the n by 1 matrix; an n by 1 matrix transposes to a 1 by n matrix (not a vector). A matrix is never demoted." doc
  "Matrices" category
  m matrix:_transpose ;

: trace ( m:any -- any )
  "The sum of the diagonal of a square matrix (the cell itself for 1 by 1). A matrix that is not square, or a vector, is E_RANGE." doc
  "Matrices" category
  m matrix:_trace ;

: det ( m:any -- any )
  "The determinant of a square matrix, by fraction-free (Bareiss) elimination in the arithmetic of the cells: exact for int, fraction and complex cells, and an int for int cells. A singular matrix has determinant 0; a matrix with any float cell is computed in floats with partial pivoting. A non-square matrix or a vector is E_RANGE." doc
  "Matrices" category
  m matrix:_det ;

: inv ( m:any -- any )
  "The inverse of a square matrix, exact for int, fraction and complex cells (fractions where needed). A singular matrix is E_RANGE with detail.reason singular (exactly: a column with no non-zero pivot; for float cells, a pivot that is exactly 0.0). A non-square matrix or a vector is E_RANGE." doc
  "Matrices" category
  m matrix:_inv ;

: solve ( a:any b:any -- any )
  "Solve a x = b for x, with a an m by n matrix, m at least n. b is a vector of length m (x is a vector of length n) or an m by p matrix (x is n by p). Exact for exact cells. E_RANGE with detail.reason singular when a has no unique solution, and inconsistent when the equations contradict each other; a shape that does not fit is E_RANGE." doc
  "Matrices" category
  a b matrix:_solve ;

: dot ( a:any b:any -- any )
  "The dot product of two vectors of equal length: the sum of the products of the cells, in the arithmetic of the cells. Complex cells are not conjugated (the plain bilinear sum). A matrix operand is E_TYPE; unequal lengths are E_RANGE." doc
  "Matrices" category
  a b matrix:_dot ;

: cross ( a:any b:any -- any )
  "The cross product of two vectors of length 3, a vector. Any other length is E_RANGE." doc
  "Matrices" category
  a b matrix:_cross ;

: vnorm ( m:any -- any )
  "The Euclidean norm of a vector: the square root of the sum of the squared moduli of its cells (a matrix gives the Frobenius norm). An int sum that is a perfect square gives an int; a fraction sum follows the fraction square root and math.mode; float cells give a float." doc
  "Matrices" category
  m matrix:_vnorm ;

\ ---- the null space, in whole numbers (before map, which would hide the core word) ----

\ A row divided by the greatest common divisor of its cells.
: _reduced ( row:list -- list )
  row 0 [ gcd ] reduce :> g
  g 1 > [ row [ g div ] map ] [ row ] if ;

\ A row of whole numbers and fractions scaled to whole numbers.
: _whole-row ( row:list -- list )
  row [ rat:number? not ] any? [ "the null space needs whole numbers or fractions" fail-range ] when
  row 1 [ rat:den :> d :> m m d * m d gcd div ] reduce :> m
  row [ m * ] map matrix:_reduced ;

\ The row with the cell of column c cleared by the pivot row p.
: _cleared ( row:list p:list c:int -- list )
  row c nth :> a
  a 0 = [ row exit ] when
  p c nth :> b
  row p zip [ :> x x first b * x second a * - ] map matrix:_reduced ;

\ One column of the elimination: { rows pivots }, the rows that hold a pivot first.
: _eliminate ( st:list c:int -- list )
  st first :> rows
  st second :> pivots
  pivots len :> r
  rows r rows len slice [ c nth 0 <> ] find :> at
  at 0 < [ st exit ] when
  rows r at + nth :> p
  rows r at + rows r nth set-nth r p set-nth
  [ :> i :> row i r = [ row ] [ row p c matrix:_cleared ] if ] mapi
  :> done
  { done pivots c append } ;

: null-space ( m:any -- list )
  "Every x with m x = 0, as a basis: a list of vectors (lists), each of whole numbers with no common factor, so { { -2 1 } } for [[1, 2], [2, 4]] and the empty list when only x = 0 solves it. There is one vector for each column without a pivot, in column order; its cell there is positive, and it is 0 at the other such columns. The cells of m are whole numbers and fractions; a decimal or complex cell is E_RANGE. linalg:null-space reads those too." doc
  "Matrices" category
  m matrix:to-list :> cells
  cells first type "list" = [ cells ] [ { cells } ] if [ matrix:_whole-row ] map :> rows
  rows first len :> n
  0 n range { rows { } } [ matrix:_eliminate ] reduce :> st
  st first :> done
  st second :> pivots
  0 n range [ pivots swap contains? not ] filter [
    :> free
    0 n range [
      :> j
      pivots [ j = ] find :> r
      {
        [ j free = ] [ 1 ]
        [ r 0 < ] [ 0 ]
        [ done r nth free nth neg done r nth j nth rat:ratio ]
      } cond
    ] map matrix:_whole-row
  ] map ;

: map ( m:any f:quot -- any )
  "Apply the quotation f to every cell, keeping the shape and the vector flag. f takes one scalar and must give a scalar (int, float, fraction or complex number)." doc
  "Matrices" category
  m matrix:_vector?
  [ m matrix:_cells f map ]
  [ m matrix:to-list [ f map ] map ] if
  matrix:_from-list ;
