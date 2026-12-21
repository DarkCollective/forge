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
