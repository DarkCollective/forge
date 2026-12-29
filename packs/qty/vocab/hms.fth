\ Copyright 2026 Darkcollective, LLC. Licensed under the Apache License, Version 2.0.
\ hms: hours, minutes and seconds, and degrees, minutes and seconds of an angle, which count the same way: 60 of each to one
\ of the next. A value is held as an exact number of hours or degrees, so 0:20 is 1/3 and sums do not drift. Texts are read
\ in any of these forms, with a sign in front and decimals in the last part only:
\
\   2:30:15.5  2:30 (hours and minutes)      2h 30m 15.5s  90 min  2 hours 5 minutes
\   12° 30' 15"  12 deg 30 min                2.5  5/2  1e-3 (hours or degrees)     9015[s]  12.5[deg]
\
\ The first part can be any size (90m), the later ones are below 60.
\
\   hms:from-decimal ( x:str style:choice places:int -- str )            2.5 as 2:30:00
\   hms:to-decimal   ( t:str as:choice -- str )                          2:30:00 as 2.5
\   hms:arith        ( a:str b:str op:choice style:choice places:int -- str )  a op b
IN: hms

\ ---- reading ----

: _trim ( t:str -- str )
  t [ space? ] trim-start [ space? ] trim-end ;

: _bad ( t:str -- )
  "not a time or an angle: " t len 40 > [ t 0 40 slice "..." cat ] [ t ] if cat
  ". Write 2:30:15, 2h 30m 15s, 12° 30' 15\" or a number of hours or degrees" cat fail-coerce ;

\ A typed slot coerces the text to the kind at the call, so this is the parser.
: _qty-in ( x:ext{qty} -- ext{qty} ) x ;

\ Digits with at most one point, exactly.
: _decimal ( d:str t:str -- any )
  d "." split :> parts
  parts "" join :> digits
  parts len 2 > digits len 0 = or digits [ dec-digit? ] all? not or [ t _bad ] when
  digits str>int 10 parts len 2 = [ parts second len ] [ 0 ] if pow rat:make ;

\ The power of ten after an e, with a sign: from -300 to 300.
: _exponent ( e:str t:str -- int )
  e "-" starts-with? :> minus
  e [ :> c c 43 = c 45 = or ] trim-start :> digits
  digits len 0 = digits len 3 > or digits [ dec-digit? ] all? not or e len digits len - 1 > or [ t _bad ] when
  digits str>int :> n
  n 300 > [ t _bad ] when
  minus [ n neg ] [ n ] if ;

\ A number without a sign, written as 5, 2.5, 5/2 or 1e-3, exactly.
: _plain ( n:str t:str -- any )
  n lower :> d
  d "/" split :> halves
  d "e" split :> powers
  {
    [ halves len 2 = ] [
      halves second t _decimal 0 = [ t _bad ] when
      halves first t _decimal halves second t _decimal rat:ratio
    ]
    [ powers len 2 = ] [
      powers first t _decimal
      powers second t _exponent dup 0 < [ neg 10 swap pow rat:ratio ] [ 10 swap pow * ] if
    ]
    [ d t _decimal ]
  } cond ;

\ One part of a time: digits with at most one point, and no sign.
: _part ( n:str t:str -- any )
  n _trim t _decimal ;

\ The parts, the largest first, as a number of the first: the first can be any size, only the last can have decimals.
\ sizes says how many of each part make one hour.
: _sum ( parts:list sizes:list t:str -- any )
  parts len 1 - :> last
  parts [
    :> i :> x
    x rat:den 1 <> i last < and [ "only the last part of a time can have decimals: " t cat fail-coerce ] when
    i 0 > x 60 >= and [ "minutes and seconds after the first part must be below 60: " t cat fail-range ] when
    x sizes i nth rat:ratio
  ] mapi 0 [ + ] reduce ;

: _colons ( body:str t:str -- any )
  body ":" split :> parts
  parts len 3 > [ t _bad ] when
  parts [ t _part ] map { 1 60 3600 } t _sum ;

: _swapped ( body:str from:list to:str -- str )
  from body [ :> word word split to join ] reduce ;

\ The names of the parts, longer ones first, as h m s. A second is written '' too.
: _lettered ( t:str -- str )
  t lower
  { "hours" "hour" "hrs" "hr" "degrees" "degree" "deg" "°" "º" } "h" _swapped
  { "seconds" "second" "secs" "sec" "\"" "″" "”" "''" "′′" "’’" } "s" _swapped
  { "minutes" "minute" "mins" "min" "'" "′" "’" } "m" _swapped ;

\ st is { rest parts sizes }: the text up to a letter is that part.
: _take ( st:list letter:str size:int t:str -- list )
  st first letter index-of :> at
  at 0 < [ st ] [
    st first :> rest
    {
      rest at 1 + rest len slice
      st second rest 0 at slice t _part append
      st 2 nth size append
    }
  ] if ;

: _letters ( body:str t:str -- any )
  { body { } { } } "h" 1 t _take "m" 60 t _take "s" 3600 t _take :> st
  st first _trim len 0 > st second len 0 = or [ t _bad ] when
  st second st 2 nth t _sum ;

\ The number of a quantity: a decimal one is read back from its text, so that 12.1[deg] is 121/10.
: _exact ( x:any t:str -- any )
  x type "num" <> [ x ] [
    x abs value:to-text t _plain x 0.0 < [ neg ] when
  ] if ;

\ 9015[s] or 12.5[deg]: a time in hours, an angle in degrees.
: _quantity ( t:str -- list )
  t _qty-in :> q
  q qty:dimension {
    "T" [ { q "h" qty:convert qty:value t _exact "colon" } ]
    "1" [ { [ q "deg" qty:convert qty:value ] [ drop t _bad 0 ] try t _exact "degrees" } ]
    [ "not a time or an angle: " t cat fail-coerce { } ]
  } case ;

: _unsign ( t:str -- bool str )
  t len 0 > [ t 0 1 slice ] [ "" ] if :> c
  {
    [ c "-" = c "−" = or ] [ true t 1 t len slice _trim ]
    [ c "+" = ] [ false t 1 t len slice _trim ]
    [ false t ]
  } cond ;

: _degrees? ( t:str -- bool )
  { "deg" "°" "º" } [ :> mark t lower mark index-of 0 >= ] any? ;

\ 5, 2.5 or 5/2: digits, points and strokes only.
: _digits? ( body:str -- bool )
  body [ :> c c dec-digit? c 46 = or c 47 = or ] all? ;

\ A number with an exponent has an e and none of the letters of a time.
: _power? ( body:str easy:str -- bool )
  body lower "e" index-of 0 >
  { "h" "m" "s" } [ :> letter easy letter index-of 0 < ] all? and ;

: _marked ( body:str t:str -- list )
  body _lettered :> easy
  {
    [ body ":" index-of 0 >= ] [ { body t _colons "colon" } ]
    [ body _digits? body easy _power? or ] [ { body t _plain "plain" } ]
    [ { easy t _letters body _degrees? [ "degrees" ] [ "letters" ] if } ]
  } cond ;

\ { value style }: an exact number of hours or degrees, and how it was written.
: _read ( text:str -- list )
  text _trim :> t
  t "[" index-of 0 >= [ t _quantity ] [
    t _unsign :> body :> minus
    body t _marked :> got
    minus [ { got first neg got second } ] [ got ] if
  ] if ;

\ ---- writing ----

\ The seconds with as many decimals as they need, at most places; the whole part has two digits where wide is set.
: _seconds ( n:int scale:int places:int wide:bool -- str )
  n scale div wide [ 2 zero-pad ] [ int>str ] if
  n scale mod places zero-pad [ 48 = ] trim-end :> tail
  places 0 = tail len 0 = or [ ] [ "." cat tail cat ] if ;

\ The value rounded to a whole number of units of the last place, half away from 0, so that 59.9999 seconds carry over.
: _write ( x:any style:str places:int -- str )
  10 places pow :> scale
  x abs 3600 * scale * 1 2 rat:make + :> up
  up rat:num up rat:den div :> n
  60 scale * :> minute
  n minute 60 * div int>str :> hours
  n minute 60 * mod minute div :> minutes
  n minute mod :> rest
  style {
    "colon" [ hours ":" cat minutes 2 zero-pad cat ":" cat rest scale places true _seconds cat ]
    "degrees" [ hours "° " cat minutes int>str cat "' " cat rest scale places false _seconds cat "\"" cat ]
    [ hours "h " cat minutes int>str cat "m " cat rest scale places false _seconds cat "s" cat ]
  } case :> done
  x 0 < n 0 > and [ "-" done cat ] [ done ] if ;

\ A number as text: whole, n/d, or the nearest decimal.
: _number ( x:any as:str -- str )
  {
    [ x rat:den 1 = ] [ x rat:num int>str ]
    [ as "exact" = ] [ x ext>text ]
    [ x math:>num value:to-text ]
  } cond ;

\ ---- the ops ----

: from-decimal ( x:str style:choice{colon|letters|degrees}=colon places:int[0..12]=6 -- str )
  "A number of hours or degrees in hours (or degrees), minutes and seconds: 2.5041 gives 2:30:14.76. The input can be a decimal, a fraction such as 5/2, or a time or angle with its unit, such as 9015[s] or 12.5[deg]. style is colon (2:30:15), letters (2h 30m 15s) or degrees (2° 30' 15\"). Seconds are rounded to at most places decimals, and zeros at the end are left out. The arithmetic is exact. A number that is no time or angle is E_COERCE." doc
  "Units" category
  x _read first style places _write ;

META: from-decimal
  use-when "You have decimal hours from a time sheet, or decimal degrees, and want hours or degrees, minutes and seconds." ;
  param style "colon 2:30:15, letters 2h 30m 15s, or degrees 2° 30' 15\"." ;
  param places "The most decimals of the seconds." ;
  expects "A number of hours or degrees, such as 2.5" ;
  see-also to-decimal arith ;
;

: to-decimal ( t:str as:choice{decimal|exact}=decimal -- str )
  "Hours, minutes and seconds as a number of hours, or an angle as a number of degrees: 2:30:15 gives 2.504166666666667. It reads 2:30:15, 2:30 (hours and minutes), 2h 30m 15s, 90 min, 12° 30' 15\" and a quantity such as 9015[s], with a sign in front and decimals in the last part. The first part can be any size; minutes and seconds after it must be below 60, else E_RANGE. as set to exact gives a fraction, 601/240. A text that is no time is E_COERCE." doc
  "Units" category
  t _read first as _number ;

META: to-decimal
  use-when "You have a time such as 7:45 and want 7.75 hours to multiply by a rate, or an angle in degrees, minutes and seconds to calculate with." ;
  param as "decimal is the nearest decimal number; exact prints a fraction n/d." ;
  expects "A time or an angle, such as 2:30:15 or 12° 30' 15\"" ;
  see-also from-decimal arith coords:convert ;
;

: arith ( a:str b:str op:choice{add|sub|mul|div}=add style:choice{same|colon|letters|degrees}=same places:int[0..12]=6 -- str )
  "Calculate a op b with hours, minutes and seconds (or degrees): add, sub, mul or div. 7:45 and 1:30 give 9:15:00. For mul, b is a plain number, how many times. For div, a plain number b gives a share, and a time b gives how many times it goes into a, as a plain number. style same writes the answer as a is written (a plain number as 2:30:15). The arithmetic is exact, and only the seconds of the answer are rounded, to at most places decimals. Division by zero is E_DIV_ZERO." doc
  "Units" category
  a _read :> x
  b _read :> y
  y second "plain" = :> count
  op "mul" = count not and [ "to multiply, b must be a plain number, not a time" fail-coerce ] when
  x first y first op {
    "add" [ + ]
    "sub" [ - ]
    "mul" [ * ]
    [ rat:ratio ]
  } case :> r
  {
    [ op "div" = count not and ] [ r "decimal" _number ]
    [ style "same" <> ] [ r style places _write ]
    [ r x second "plain" = [ "colon" ] [ x second ] if places _write ]
  } cond ;

META: arith
  use-when "You want to add or subtract times or angles, such as hours worked or bearings, or take a multiple or a share of one." ;
  param b "The second time, written in any of the same ways; for mul a plain number." ;
  param op "The operation: add, sub, mul or div (the data input is on the left)." ;
  param style "same as the data input, or colon 2:30:15, letters 2h 30m 15s, degrees 2° 30' 15\"." ;
  param places "The most decimals of the seconds." ;
  expects "A time or an angle, such as 7:45 or 12° 30' 15\"" ;
  see-also to-decimal from-decimal datetime:delta ;
;
