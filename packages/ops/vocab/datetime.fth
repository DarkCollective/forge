\ Copyright 2026 Darkcollective, LLC. Licensed under the Apache License, Version 2.0.
\ datetime: dates and times as text. No date library: the calendar maths, the moment.js-style format tokens (the
\ formatter and the forgiving parser) are FL over exact integers; the only host help is the time zone rules
\ (src/prims/datetime.ts: _zone-offset, _zone-abbr and _zones, over Intl).
\
\ An instant is an integer count of nanoseconds since 1970-01-01T00:00:00Z (FL integers are exact and any size).
\ A zone is "UTC" (also "Z"), a fixed offset such as "+09:00", "+0530" or "-05", or an IANA name such as
\ "Asia/Tokyo" (the host's Intl rules; an unknown name is E_RANGE). The wall clock of a zone is the instant plus
\ the zone's offset. Everything is proleptic Gregorian.
\
\ Format tokens (English, as in moment.js): YYYY YY Y YYYYY YYYYYY, Q Qo, M Mo MM MMM MMMM, D Do DD DDD DDDo DDDD,
\ d do dd ddd dddd, E e, W Wo WW (ISO week), w wo ww (week of the year, Sunday first, the week with 1 January is
\ week 1), GGGG GG GGGGG (ISO week-year), gggg gg ggggg (week-year), H HH h hh k kk, m mm, s ss, S to SSSSSSSSS
\ (fraction of the second, truncated, nine digits are exact), a A, Z ZZ (offset), z zz (zone abbreviation, from the
\ host), X x (Unix seconds, milliseconds), [text] (literal), and the long dates LT LTS L LL LLL LLLL l ll lll llll.
\ Any other character is copied.
IN: datetime

\ ---- choices ----

\ The formats the date operations read and write: a preset, or Custom for the format string of the next parameter.
CHOICE: _date-preset
  option "Standard date and time" ;
  option "American-style date and time" ;
  option "International date and time" ;
  option "ISO 8601 date and time" ;
  option "Verbose date and time" ;
  option "Standard date" ;
  option "American-style date" ;
  option "International date" ;
  option "Verbose date" ;
  option "Time" ;
  option "Time (12-hour)" ;
  option "UNIX timestamp" ;
  option "UNIX timestamp (milliseconds)" ;
  option Custom ;
;

\ How a Windows file time is written as text.
CHOICE: _file-time-form
  option decimal "Decimal digits." ;
  option hex-be "Hex digits, most significant first." ;
  option hex-le "Hex bytes in little-endian order, as the 8 bytes sit in memory." ;
;

\ What datetime:difference gives.
CHOICE: _difference-form
  option days "Calendar days from the first date to the second, whatever the times." ;
  option calendar "Years, months, days, hours, minutes and seconds in words." ;
  option iso "The same as an ISO 8601 duration, such as P1Y2M3DT4H." ;
  option clock "Elapsed hours, minutes and seconds, such as 26:30:00." ;
  option seconds "Elapsed seconds." ;
;

\ The timestamps of datetime:from-timestamp and datetime:to-timestamp.
CHOICE: _stamp
  option julian-day "Days since noon on 24 November 4714 BC (astronomy)." ;
  option modified-julian-day "Days since 17 November 1858, the Julian day less 2400000.5." ;
  option excel "Days in a spreadsheet, where 1 is 1 January 1900." ;
  option gps "Seconds since 6 January 1980, with the leap seconds counted." ;
  option ntp "Seconds since 1 January 1900 (Network Time Protocol)." ;
  option cocoa "Seconds since 1 January 2001 (Apple)." ;
  option webkit "Microseconds since 1 January 1601 (Chrome and WebKit)." ;
  option dotnet "Ticks of 100 nanoseconds since 1 January of year 1 (.NET)." ;
  option dos "The 32 bits of a date and time in a ZIP file or on a FAT disk." ;
;

\ The days of the week that are not worked.
CHOICE: _weekend
  option "Saturday and Sunday" ;
  option "Friday and Saturday" ;
  option "Thursday and Friday" ;
  option "Sunday" ;
  option "Friday" ;
  option "None" ;
;

\ ---- calendar maths (days since 1970-01-01, proleptic Gregorian) ----

\ { year month day } of a day count (days since 1970-01-01).
: _ymd-list ( y:int m:int d:int -- list )
  { y m d } ;

: _civil ( z:int -- list )
  z util:civil-from-days _ymd-list ;

: _leap? ( y:int -- bool )
  y 4 mod 0 = y 100 mod 0 <> y 400 mod 0 = or and ;

: _diy ( y:int -- int )
  y _leap? [ 366 ] [ 365 ] if ;

MEMO: _month-lengths ( -- list )
  { 31 28 31 30 31 30 31 31 30 31 30 31 } ;

: _dim ( y:int m:int -- int )
  {
    [ m 2 = y _leap? and ] [ 29 ]
    [ m 2 = ] [ 28 ]
    [ _month-lengths m 1 - nth ]
  } cond ;

\ Day of the week of a day count: 0 is Sunday (1970-01-01 was a Thursday).
: _dow-days ( z:int -- int )
  z 4 + 7 mod ;

\ ---- weeks (moment.js rules: a week starts on day fdow, and week 1 holds day fdoy of January) ----

: _fwo2 ( fwd:int year:int fdow:int -- int )
  7 year 1 fwd util:days-from-civil _dow-days + fdow - 7 mod
  neg fwd + 1 - ;

\ The offset of the first day of week 1 from 1 January.
: _fwo ( year:int fdow:int fdoy:int -- int )
  7 fdow + fdoy - year fdow _fwo2 ;

: _wiy ( y:int fdow:int fdoy:int -- int )
  y _diy y fdow fdoy _fwo - y 1 + fdow fdoy _fwo + 7 div ;

: _week-fix ( week:int y:int fdow:int fdoy:int -- list )
  {
    [ week 1 < ] [ { week y 1 - fdow fdoy _wiy + y 1 - } ]
    [ week y fdow fdoy _wiy > ] [ { week y fdow fdoy _wiy - y 1 + } ]
    [ { week y } ]
  } cond ;

\ { week week-year } of day-of-year doy in year y.
: _week-of ( y:int doy:int fdow:int fdoy:int -- list )
  doy y fdow fdoy _fwo - 1 - 7 div 1 + y fdow fdoy _week-fix ;

: _fix-doy ( raw:int year:int -- list )
  {
    [ raw 0 <= ] [ { year 1 - year 1 - _diy raw + } ]
    [ raw year _diy > ] [ { year 1 + raw year _diy - } ]
    [ { year raw } ]
  } cond ;

\ { year day-of-year } of week `week` of week-year `year`, day `weekday` (0 Sunday to 6, 7 is Sunday too).
: _from-weeks ( year:int week:int weekday:int fdow:int fdoy:int -- list )
  1 week 1 - 7 * +
  7 weekday + fdow - 7 mod +
  year fdow fdoy _fwo +
  year _fix-doy ;

\ ---- time zones ----

: _utc? ( zone:str -- bool )
  zone "UTC" = zone "Z" = or zone "utc" = or ;

: _fixed? ( zone:str -- bool )
  zone "^[+-]\\d\\d(?::?\\d\\d)?$" "" regex:test ;

\ Seconds east of UTC of a fixed-offset zone name (+HH, +HHMM or +HH:MM; up to 23:59).
: _fixed-offset ( zone:str -- int )
  zone ":" "" "" regex:replace
  dup 1 3 slice str>int dup 23 > [ "a fixed offset is at most 23:59" fail-range ] when 3600 *
  over len 3 > [ over 3 5 slice str>int dup 59 > [ "a fixed offset is at most 23:59" fail-range ] when 60 * + ] when
  swap 0 nth "-" = [ neg ] when ;

: _fixed-abbr ( zone:str -- str )
  zone ":" "" "" regex:replace
  dup len 3 > [ dup 3 5 slice "00" = [ 0 3 slice ] when ] when ;

\ Seconds east of UTC of a zone at the instant ms (Unix milliseconds).
: _offset ( zone:str ms:int -- int )
  {
    [ zone _utc? ] [ 0 ]
    [ zone _fixed? ] [ zone _fixed-offset ]
    [ zone ms _zone-offset ]
  } cond ;

: _abbr ( zone:str ms:int -- str )
  {
    [ zone _utc? ] [ "UTC" ]
    [ zone _fixed? ] [ zone _fixed-abbr ]
    [ zone ms _zone-abbr ]
  } cond ;

\ A candidate instant is right when the zone's offset at that instant is the offset it was computed with.
: _valid? ( cand:int zone:str off:int -- bool )
  zone cand 1000000 div _offset off = ;

: _pick3 ( ca:int cb:int va:bool vb:bool -- int )
  {
    [ va vb and ] [ ca cb min ]
    [ vb ] [ cb ]
    [ ca ]
  } cond ;

: _pick2 ( ca:int cb:int zone:str a:int b:int -- int )
  ca cb ca zone a _valid? cb zone b _valid? _pick3 ;

: _l2i ( local:int zone:str a:int b:int -- int )
  a b =
  [ local a 1000000000 * - ]
  [ local a 1000000000 * - local b 1000000000 * - zone a b _pick2 ] if ;

\ The instant (ns) of a wall-clock reading (local, ns as if UTC) in a zone. A time that occurs twice (the clocks
\ go back) is the first of the two; a time that does not exist (the clocks go forward) is moved forward by the gap.
: _local>instant ( local:int zone:str -- int )
  local zone
  zone local 1000000 div 86400000 - _offset
  zone local 1000000 div 86400000 + _offset
  _l2i ;

\ ---- the fields of an instant ----

: _fields-ymd ( ns:int zone:str off:int loc:int ymd:list -- record )
  { { "ns" ns }
    { "zone" zone }
    { "off" off }
    { "y" ymd 0 nth }
    { "mo" ymd 1 nth }
    { "d" ymd 2 nth }
    { "h" loc 86400000000000 mod 3600000000000 div }
    { "mi" loc 3600000000000 mod 60000000000 div }
    { "s" loc 60000000000 mod 1000000000 div }
    { "frac" loc 1000000000 mod }
    { "dow" loc 86400000000000 div _dow-days }
    { "doy" loc 86400000000000 div ymd 0 nth 1 1 util:days-from-civil - 1 + } }
  >record ;

: _fields-local ( ns:int zone:str off:int loc:int -- record )
  ns zone off loc loc 86400000000000 div _civil _fields-ymd ;

\ The record of the calendar and clock fields of the instant ns (nanoseconds since the epoch) as seen in a zone.
: _fields ( ns:int zone:str -- record )
  ns zone zone ns 1000000 div _offset dup 1000000000 * ns + _fields-local ;

\ ---- names ----

MEMO: _months ( -- list )
  { "January" "February" "March" "April" "May" "June" "July" "August" "September" "October" "November" "December" } ;

MEMO: _weekdays ( -- list )
  { "Sunday" "Monday" "Tuesday" "Wednesday" "Thursday" "Friday" "Saturday" } ;

\ ---- formatting ----

: _ord ( n:int -- str )
  n int>str n util:ordinal-suffix cat ;

\ A year with a minus sign when negative and at least w digits.
: _year ( y:int w:int -- str )
  y 0 < [ "-" ] [ "" ] if y abs w util:zero-pad cat ;

\ "+" or "-" and the digits of the offset (seconds east of UTC), with or without a colon.
: _off-str ( off:int colon:bool -- str )
  off 0 < [ "-" ] [ "+" ] if
  off abs 3600 div 2 util:zero-pad cat
  colon [ ":" ] [ "" ] if cat
  off abs 60 div 60 mod 2 util:zero-pad cat ;

: _hour12 ( h:int -- int )
  h 12 mod dup 0 = [ drop 12 ] when ;

: _quarter ( f:record -- int )
  f "mo" get 1 - 3 div 1 + ;

: _iso-dow ( f:record -- int )
  f "dow" get dup 0 = [ drop 7 ] when ;

\ { week week-year } of the record's date: the ISO week (fdow 1, fdoy 4) or the locale week (0 and 6).
: _fweek ( f:record fdow:int fdoy:int -- list )
  f "y" get f "doy" get fdow fdoy _week-of ;

\ True for an ordinal token (Mo, Do, DDDo, do, Qo, Wo, wo).
: _tok-ordinal? ( tok:str -- bool )
  tok len 1 > tok tok len 1 - nth "o" = and ;

: _fmt-y ( tok:str f:record -- str )
  f "y" get :> y
  {
    [ tok len 2 = ] [ y 100 mod 2 util:zero-pad ]
    [ tok len 4 <= y 9999 > and ] [ "+" y int>str cat ]
    [ tok len 1 = ] [ y int>str ]
    [ tok len 4 <= ] [ y 4 _year ]
    [ y 0 < [ "-" ] [ "+" ] if y abs tok len util:zero-pad cat ]
  } cond ;

: _fmt-m ( tok:str f:record -- str )
  tok {
    "M" [ f "mo" get int>str ]
    "MM" [ f "mo" get 2 util:zero-pad ]
    "Mo" [ f "mo" get _ord ]
    "MMM" [ _months f "mo" get 1 - nth 0 3 slice ]
    [ _months f "mo" get 1 - nth ]
  } case ;

: _fmt-d ( tok:str f:record -- str )
  tok {
    "D" [ f "d" get int>str ]
    "DD" [ f "d" get 2 util:zero-pad ]
    "Do" [ f "d" get _ord ]
    "DDD" [ f "doy" get int>str ]
    "DDDo" [ f "doy" get _ord ]
    [ f "doy" get 3 util:zero-pad ]
  } case ;

: _fmt-wd ( tok:str f:record -- str )
  tok {
    "d" [ f "dow" get int>str ]
    "do" [ f "dow" get _ord ]
    "dd" [ _weekdays f "dow" get nth 0 2 slice ]
    "ddd" [ _weekdays f "dow" get nth 0 3 slice ]
    [ _weekdays f "dow" get nth ]
  } case ;

\ ISO week (W) or locale week (w) of the year.
: _fmt-week ( tok:str f:record fdow:int fdoy:int -- str )
  f fdow fdoy _fweek 0 nth
  {
    [ tok _tok-ordinal? ] [ _ord ]
    [ tok len 2 = ] [ 2 util:zero-pad ]
    [ int>str ]
  } cond ;

\ Week-year: GG gg (two digits), GGGG gggg (four), GGGGG ggggg (five, with a sign).
: _fmt-wyear ( tok:str f:record fdow:int fdoy:int -- str )
  f fdow fdoy _fweek 1 nth
  {
    [ tok len 2 = ] [ 100 mod 2 util:zero-pad ]
    [ tok len 4 = ] [ 4 _year ]
    [ dup 0 < [ "-" ] [ "+" ] if swap abs 5 util:zero-pad cat ]
  } cond ;

: _fmt-h ( tok:str f:record -- str )
  tok {
    "H" [ f "h" get int>str ]
    "HH" [ f "h" get 2 util:zero-pad ]
    "h" [ f "h" get _hour12 int>str ]
    "hh" [ f "h" get _hour12 2 util:zero-pad ]
    "k" [ f "h" get dup 0 = [ drop 24 ] when int>str ]
    [ f "h" get dup 0 = [ drop 24 ] when 2 util:zero-pad ]
  } case ;

: _fmt-z ( tok:str f:record -- str )
  tok {
    "Z" [ f "off" get true _off-str ]
    "ZZ" [ f "off" get false _off-str ]
    [ f "zone" get f "ns" get 1000000 div _abbr ]
  } case ;

: _fmt-by ( c:str tok:str f:record -- str )
  {
    [ c "Y" = ] [ tok f _fmt-y ]
    [ c "M" = ] [ tok f _fmt-m ]
    [ c "D" = ] [ tok f _fmt-d ]
    [ c "H" = c "h" = or c "k" = or ] [ tok f _fmt-h ]
    [ c "m" = ] [ tok "m" = [ f "mi" get int>str ] [ f "mi" get 2 util:zero-pad ] if ]
    [ c "s" = ] [ tok "s" = [ f "s" get int>str ] [ f "s" get 2 util:zero-pad ] if ]
    [ c "S" = ] [ f "frac" get 9 util:zero-pad 0 tok len 9 min slice ]
    [ c "a" = ] [ f "h" get 12 < [ "am" ] [ "pm" ] if ]
    [ c "A" = ] [ f "h" get 12 < [ "AM" ] [ "PM" ] if ]
    [ c "Z" = c "z" = or ] [ tok f _fmt-z ]
    [ c "d" = ] [ tok f _fmt-wd ]
    [ c "E" = ] [ f _iso-dow int>str ]
    [ c "e" = ] [ f "dow" get int>str ]
    [ c "Q" = ] [ tok "Q" = [ f _quarter int>str ] [ f _quarter _ord ] if ]
    [ c "W" = ] [ tok f 1 4 _fmt-week ]
    [ c "w" = ] [ tok f 0 6 _fmt-week ]
    [ c "G" = ] [ tok f 1 4 _fmt-wyear ]
    [ c "g" = ] [ tok f 0 6 _fmt-wyear ]
    [ c "X" = ] [ f "ns" get 1000000000 div int>str ]
    [ c "x" = ] [ f "ns" get 1000000 div int>str ]
    [ tok ]
  } cond ;

: _bracket? ( tok:str -- bool )
  tok len 1 > tok 0 nth "[" = and ;

: _fmt-token ( tok:str f:record -- str )
  tok _bracket?
  [ tok 1 tok len 1 - slice ]
  [ tok 0 nth tok f _fmt-by ] if ;

\ The tokens of a format: [literals], the format tokens and every other character on its own.
: _tokens ( fmt:str -- list )
  fmt "\\[[^\\]]*\\]|YYYYYY|YYYYY|YYYY|YY|Y|Qo|Q|MMMM|MMM|MM|Mo|M|DDDD|DDDo|DDD|DD|Do|D|dddd|ddd|dd|do|d|E|e|WW|Wo|W|ww|wo|w|GGGGG|GGGG|GG|ggggg|gggg|gg|HH|H|hh|h|kk|k|mm|m|ss|s|S+|a|A|ZZ|Z|zz|z|X|x|LTS|LT|LLLL|LLL|LL|L|llll|lll|ll|l|[\\s\\S]"
  "" util:match-texts ;

: _expand-token ( tok:str -- str )
  tok {
    "LT" [ "h:mm A" ]
    "LTS" [ "h:mm:ss A" ]
    "L" [ "MM/DD/YYYY" ]
    "LL" [ "MMMM D, YYYY" ]
    "LLL" [ "MMMM D, YYYY h:mm A" ]
    "LLLL" [ "dddd, MMMM D, YYYY h:mm A" ]
    "l" [ "M/D/YYYY" ]
    "ll" [ "MMM D, YYYY" ]
    "lll" [ "MMM D, YYYY h:mm A" ]
    "llll" [ "ddd, MMM D, YYYY h:mm A" ]
    [ tok ]
  } case ;

\ The format with its long-date tokens (LT, L, LL, ...) written out.
: _expand ( fmt:str -- str )
  fmt _tokens [ _expand-token ] map "" join ;

: _format-with ( fmt:str f:record -- str )
  fmt _expand _tokens [ f _fmt-token ] map "" join ;

\ The instant ns written in the format, as seen in the zone.
: _format ( fmt:str ns:int zone:str -- str )
  fmt ns zone _fields _format-with ;

\ ---- parsing ----
\ A forgiving parse, in the manner of moment.js without strict mode: the format is cut into tokens; for each token
\ the first match of its pattern is looked for in the rest of the text and the text up to the end of the match is
\ used up. A token with no match is skipped. A literal of the format (a character that is not a token, or [text])
\ is used up only when it is the next text; otherwise it is ignored (moment.js would skip ahead to its next
\ occurrence, which can swallow the fields after it). A text where no token matched at all is E_COERCE. Fields the format does not name are 1970, January, the 1st and midnight (moment.js
\ would use today; FL has no clock unless asked, and a conversion must not depend on the day it runs).

MEMO: _months-abbr ( -- list )
  { "jan" "feb" "mar" "apr" "may" "jun" "jul" "aug" "sep" "oct" "nov" "dec" } ;

: _month-no ( txt:str -- int )
  0 12 range [ _months-abbr swap nth txt lower 0 3 slice = ] filter 0 nth 1 + ;

\ The digits of a text as an integer, with a minus sign if the text starts with one.
: _sint ( txt:str -- int )
  txt "\\d+" "" regex:find-all 0 nth "text" get str>int
  txt "-" starts-with? [ neg ] when ;

\ A two-digit year: 69 to 99 are 1969 to 1999, 00 to 68 are 2000 to 2068.
: _year2 ( v:int -- int )
  v 68 > [ v 1900 + ] [ v 2000 + ] if ;

: _pattern-by ( c:str tok:str -- str )
  {
    [ c "Y" = tok len 2 = and ] [ "\\d{1,2}" ]
    [ c "Y" = tok len 4 = and ] [ "\\d{1,4}" ]
    [ c "Y" = tok len 1 = and ] [ "[+-]?\\d+" ]
    [ c "Y" = ] [ "[+-]?\\d{1,6}" ]
    [ c "M" = tok len 3 < and ] [ "\\d{1,2}" ]
    [ c "M" = ] [ "january|february|march|april|may|june|july|august|september|october|november|december|jan|feb|mar|apr|jun|jul|aug|sep|oct|nov|dec" ]
    [ c "D" = tok len 3 < and ] [ "\\d{1,2}" ]
    [ c "D" = ] [ "\\d{1,3}" ]
    [ c "H" = c "h" = or c "k" = or c "m" = or c "s" = or c "W" = or c "w" = or ] [ "\\d{1,2}" ]
    [ c "S" = ] [ "\\d+" ]
    [ c "a" = c "A" = or ] [ "[ap]\\.?m?\\.?" ]
    [ c "Z" = ] [ "Z|[+-]\\d\\d(?::?\\d\\d)?" ]
    [ c "z" = ] [ "[A-Za-z]{1,6}(?:[+-]\\d{1,2}(?::?\\d\\d)?)?|[+-]\\d{1,2}(?::?\\d\\d)?" ]
    [ c "d" = tok len 1 = and ] [ "\\d" ]
    [ c "d" = ] [ "sunday|monday|tuesday|wednesday|thursday|friday|saturday|sun|mon|tue|wed|thu|fri|sat|su|mo|tu|we|th|fr|sa" ]
    [ c "E" = c "e" = or c "Q" = or ] [ "\\d" ]
    [ c "G" = c "g" = or tok len 2 = and ] [ "\\d{1,2}" ]
    [ c "G" = c "g" = or tok len 4 = and ] [ "\\d{1,4}" ]
    [ c "G" = c "g" = or ] [ "[+-]?\\d{1,6}" ]
    [ c "X" = ] [ "[+-]?\\d+(?:\\.\\d+)?" ]
    [ c "x" = ] [ "[+-]?\\d+" ]
    [ "" ]
  } cond ;

\ The pattern that finds the value of a format token, or "" for a token that is only text.
: _tok-pattern ( tok:str -- str )
  {
    [ tok _tok-ordinal? not ] [ tok 0 nth tok _pattern-by ]
    [ tok "DDDo" = ] [ "\\d{1,3}(?:st|nd|rd|th)" ]
    [ "\\d{1,2}(?:st|nd|rd|th)" ]
  } cond ;

\ The sign, integer part and fraction of a decimal amount (g, from _amount-ns) as nanoseconds, scale per unit.
: _amount-groups ( g:list scale:int -- int )
  g 1 nth str>int scale *
  scale 1 = [ 0 ] [ g 2 nth "000000000" cat 0 scale int>str len 1 - slice str>int ] if +
  g 0 nth "-" = [ neg ] when ;

\ A decimal amount of some unit as an integer count of nanoseconds, scale = nanoseconds per unit. The fraction is
\ cut (towards zero) at the nanosecond.
: _amount-ns ( txt:str scale:int -- int )
  txt "^\\s*([+-]?)(\\d+)(?:\\.(\\d+))?\\s*$" "" regex:find-all dup len 0 =
  [ "not a number" fail-coerce ]
  [ 0 nth "groups" get scale _amount-groups ] if ;

: _two-year ( txt:str -- int )
  txt len 2 = [ txt _sint _year2 ] [ txt _sint ] if ;

: _put-off ( acc:record txt:str -- record )
  acc "off" txt upper "Z" =
  [ 0 ]
  [ txt "\\D" "" "" regex:replace
    dup 0 2 slice str>int 3600 *
    over len 2 > [ over 2 4 slice str>int 60 * + ] when nip
    txt 0 nth "-" = [ neg ] when ] if
  put ;

: _store-by ( acc:record c:str tok:str txt:str -- record )
  {
    [ c "Y" = ] [ acc "Y" tok len 2 = tok len 4 = or [ txt _two-year ] [ txt _sint ] if put ]
    [ c "M" = ] [ acc "M" tok len 3 < [ txt _sint ] [ txt _month-no ] if put ]
    [ c "D" = ] [ acc tok len 3 < [ "D" ] [ "doy" ] if txt _sint put ]
    [ c "H" = c "h" = or ] [ acc "H" txt _sint put ]
    [ c "k" = ] [ acc "H" txt _sint dup 24 = [ drop 0 ] when put ]
    [ c "m" = ] [ acc "m" txt _sint put ]
    [ c "s" = ] [ acc "s" txt _sint put ]
    [ c "S" = ] [ acc "frac" txt "000000000" cat 0 9 slice str>int put ]
    [ c "a" = c "A" = or ] [ acc "mer" txt lower 0 nth "p" = [ "pm" ] [ "am" ] if put ]
    [ c "Z" = ] [ acc txt _put-off ]
    [ c "X" = ] [ acc "X" txt 1000000000 _amount-ns put ]
    [ c "x" = ] [ acc "X" txt 1000000 _amount-ns put ]
    [ c "Q" = ] [ acc "Q" txt _sint put ]
    [ c "W" = ] [ acc "W" txt _sint put ]
    [ c "w" = ] [ acc "w" txt _sint put ]
    [ c "E" = ] [ acc "E" txt _sint put ]
    [ c "e" = ] [ acc "e" txt _sint put ]
    [ c "G" = ] [ acc "G" txt _two-year put ]
    [ c "g" = ] [ acc "g" txt _two-year put ]
    [ c "d" = tok len 1 = and ] [ acc "d" txt _sint put ]
    [ acc ]
  } cond ;

\ Record the value of a token (acc is the state of the parse).
: _store ( acc:record tok:str txt:str -- record )
  acc "hits" acc "hits" get 1 + put tok 0 nth tok txt _store-by ;

: _new-acc ( rest:str -- record )
  { { "rest" rest } { "hits" 0 } { "Y" false } { "Q" false } { "M" false } { "D" false } { "doy" false }
    { "H" false } { "m" false } { "s" false } { "frac" false } { "mer" false } { "off" false } { "X" false }
    { "W" false } { "w" false } { "G" false } { "g" false } { "E" false } { "e" false } { "d" false } }
  >record ;

: _set-rest ( acc:record rest:str -- record )
  acc "rest" rest put ;

: _skip-rest ( acc:record rest:str lit:str -- record )
  rest lit starts-with?
  [ acc rest lit len rest len slice _set-rest ]
  [ acc ] if ;

: _skip ( acc:record lit:str -- record )
  lit len 0 = [ acc ] [ acc acc "rest" get lit _skip-rest ] if ;

: _match2 ( m:record acc:record tok:str -- record )
  acc "rest" acc "rest" get m "end" get acc "rest" get len slice put
  tok m "groups" get 0 nth _store ;

\ The first match of the token's pattern anywhere in the rest of the text. The search is anchored and skips lazily
\ (^[\s\S]*?(pattern)), so at most one match is built, however many the text holds.
: _match ( acc:record tok:str pat:str -- record )
  acc "rest" get "^[\\s\\S]*?(" pat cat ")" cat "i" regex:find-all dup len 0 =
  [ drop acc ]
  [ 0 nth acc tok _match2 ] if ;

: _parse-pat ( acc:record tok:str pat:str -- record )
  pat len 0 = [ acc tok _skip ] [ acc tok pat _match ] if ;

: _parse-step ( acc:record tok:str -- record )
  tok _bracket?
  [ acc tok 1 tok len 1 - slice _skip ]
  [ acc tok tok _tok-pattern _parse-pat ] if ;

\ ---- from fields to an instant ----

: _get-or ( acc:record key:str dflt:any -- any )
  acc key get dup false = [ drop dflt ] when ;

: _set? ( acc:record key:str -- bool )
  acc key get false = not ;

: _ymd ( y:int m:int d:int -- int )
  m 1 12 between? not [ "the month is not between 1 and 12" fail-coerce ] when
  d 1 y m _dim between? not [ "the day does not exist in that month" fail-coerce ] when
  y m d util:days-from-civil ;

: _days-doy ( y:int doy:int -- int )
  doy 1 y _diy between? not [ "the day of the year does not exist in that year" fail-coerce ] when
  y 1 1 util:days-from-civil doy + 1 - ;

: _month-of ( acc:record -- int )
  {
    [ acc "M" _set? ] [ acc "M" get ]
    [ acc "Q" _set? ] [ acc "Q" get 1 - 3 * 1 + ]
    [ 1 ]
  } cond ;

: _days-calendar ( acc:record -- int )
  acc "Y" 1970 _get-or
  acc "doy" _set?
  [ acc "doy" get _days-doy ]
  [ acc _month-of acc "D" 1 _get-or _ymd ] if ;

\ The day count of a week date; yk, wk are the keys of the week-year and the week.
: _weekdate ( acc:record yk:str wk:str fdow:int fdoy:int weekday:int -- int )
  acc yk acc "Y" 1970 _get-or _get-or
  acc wk 1 _get-or
  weekday fdow fdoy _from-weeks
  dup 0 nth 1 1 util:days-from-civil swap 1 nth + 1 - ;

: _days-of ( acc:record -- int )
  acc "M" _set? not acc "D" _set? not and acc "doy" _set? not and :> bare
  {
    [ bare acc "W" _set? acc "G" _set? or acc "E" _set? or and ] [ acc "G" "W" 1 4 acc "E" 1 _get-or _weekdate ]
    [ bare acc "w" _set? acc "g" _set? or acc "e" _set? or acc "d" _set? or and ]
    [ acc "g" "w" 0 6 acc "d" _set? [ acc "d" get ] [ acc "e" 0 _get-or ] if _weekdate ]
    [ acc _days-calendar ]
  } cond ;

: _mer ( h:int mer:any -- int )
  {
    [ mer "pm" = h 12 < and ] [ h 12 + ]
    [ mer "am" = h 12 = and ] [ 0 ]
    [ h ]
  } cond ;

: _tod2 ( h:int m:int s:int frac:int -- int )
  h 0 24 between? not [ "the hour is not between 0 and 24" fail-coerce ] when
  m 0 59 between? not [ "the minute is not between 0 and 59" fail-coerce ] when
  s 0 59 between? not [ "the second is not between 0 and 59" fail-coerce ] when
  h 24 = m s + frac + 0 > and [ "an hour of 24 must be exactly 24:00:00" fail-coerce ] when
  h 3600000000000 * m 60000000000 * + s 1000000000 * + frac + ;

: _tod ( acc:record -- int )
  acc "H" 0 _get-or acc "mer" get _mer
  acc "m" 0 _get-or acc "s" 0 _get-or acc "frac" 0 _get-or _tod2 ;

: _resolve ( acc:record zone:str -- int )
  acc "X" _set? [ acc "X" get exit ] when
  acc _days-of 86400000000000 * acc _tod +
  acc "off" _set? [ acc "off" get 1000000000 * - ] [ zone _local>instant ] if ;

\ The instant (ns) of a text read with a format, in a zone (an offset in the text wins over the zone).
: _parse ( text:str fmt:str zone:str -- int )
  fmt _expand _tokens text _new-acc [ _parse-step ] reduce
  dup "hits" get 0 = [ "the text does not match the format" fail-coerce ] when
  zone _resolve ;

\ ---- format presets ----

MEMO: _preset-formats ( -- record )
  { { "Standard date and time" "DD/MM/YYYY HH:mm:ss" }
    { "American-style date and time" "MM/DD/YYYY HH:mm:ss" }
    { "International date and time" "YYYY-MM-DD HH:mm:ss" }
    { "ISO 8601 date and time" "YYYY-MM-DD[T]HH:mm:ssZ" }
    { "Verbose date and time" "dddd Do MMMM YYYY HH:mm:ss Z z" }
    { "Standard date" "DD/MM/YYYY" }
    { "American-style date" "MM/DD/YYYY" }
    { "International date" "YYYY-MM-DD" }
    { "Verbose date" "dddd Do MMMM YYYY" }
    { "Time" "HH:mm:ss" }
    { "Time (12-hour)" "hh:mm:ss A" }
    { "UNIX timestamp" "X" }
    { "UNIX timestamp (milliseconds)" "x" } }
  >record ;

: _preset-format ( preset:str -- str )
  _preset-formats preset get ;

\ The format a preset names, or the custom format for the preset Custom (which must not be empty).
: _preset ( preset:str custom:str -- str )
  preset "Custom" =
  [ custom len 0 = [ "the custom format is empty" fail-range ] when custom ]
  [ preset _preset-format ] if ;

\ ---- reports and units ----

: _dst? ( f:record -- bool )
  f "off" get
  f "y" get 1 1 util:days-from-civil 86400000000000 * f "zone" get _local>instant 1000000 div f "zone" get swap _offset
  f "y" get 6 1 util:days-from-civil 86400000000000 * f "zone" get _local>instant 1000000 div f "zone" get swap _offset
  min > ;

: _tf ( b:bool -- str )
  b [ "true" ] [ "false" ] if ;

: _fmtf ( fmt:str f:record -- str )
  fmt f _format-with ;

: _report ( f:record -- str )
  { "Date: " "dddd Do MMMM YYYY" f _fmtf cat
    "Time: " "HH:mm:ss" f _fmtf cat
    "Period: " "A" f _fmtf cat
    "Timezone: " "z" f _fmtf cat
    "UTC offset: " "ZZ" f _fmtf cat
    ""
    "Daylight Saving Time: " f _dst? _tf cat
    "Leap year: " f "y" get _leap? _tf cat
    "Days in this month: " f "y" get f "mo" get _dim int>str cat
    ""
    "Day of year: " f "doy" get int>str cat
    "Week number: " "W" f _fmtf cat
    "Quarter: " f _quarter int>str cat }
  "\n" join ;

\ Nanoseconds in one of the Unix time units.
: _unit-scale ( unit:str -- int )
  unit { "seconds" [ 1000000000 ] "milliseconds" [ 1000000 ] "microseconds" [ 1000 ] [ 1 ] } case ;

\ The Unix timestamp text of an instant: whole units, rounded down, and with show the instant in UTC after it.
: _unix-text ( ns:int unit:str show:bool -- str )
  ns unit _unit-scale div int>str
  show [ " (" cat "ddd D MMMM YYYY HH:mm:ss" ns "UTC" _format cat " UTC)" cat ] when ;

\ 100-nanosecond ticks between 1601-01-01 (the Windows file time epoch) and 1970-01-01.
116444736000000000 CONSTANT _filetime-epoch

\ The number a file time text holds: decimal digits, hex digits (most significant first) or hex bytes in
\ little-endian order.
: _filetime-read ( txt:str input:str -- int )
  input "decimal" = [
    txt "^\\s*(\\d+)\\s*$" "" regex:find-all dup len 0 = [ "not a decimal number" fail-coerce ] when
    0 nth "groups" get 0 nth str>int exit
  ] when
  txt "^\\s*(?:0x)?([0-9a-fA-F]+)\\s*$" "" regex:find-all dup len 0 = [ "not a hexadecimal number" fail-coerce ] when
  0 nth "groups" get 0 nth
  input "hex-le" =
  [ hex>bytes dup len 0 swap le-bytes>int ]
  [ 16 str>int-radix ] if ;

\ A file time (ticks since 1601) written as decimal, as 16 hex digits, or as the 8 bytes in little-endian order.
: _filetime-write ( ft:int output:str -- str )
  ft 0 < ft 18446744073709551615 > or
  [ "the file time is outside 1601-01-01 to 30828-09-14 (a 64-bit value)" fail-range ] when
  output {
    "decimal" [ ft int>str ]
    "hex-be" [ ft 16 int>str-radix ]
    [ ft 8 int>le-bytes bytes>hex ]
  } case ;

\ ---- the operations ----

: zones ( -- list )
  "The time zone names this host knows (IANA names such as Asia/Tokyo, with UTC always present), sorted. Any of them can be written in the zone parameters of the datetime operations, besides UTC and fixed offsets such as +09:00, -0530 or +05." doc
  _zones ;

: parse ( data:str preset:choice<_date-preset>="Standard date and time" format:str="DD/MM/YYYY HH:mm:ss" zone:str="UTC" -- str )
  "Read a date and time in a known format and describe it: the date, the time, AM or PM, the time zone and its offset from UTC, whether daylight saving time is in force, leap year, the length of the month, the day of the year, the ISO week and the quarter. The format is one of the presets or, with the preset Custom, the format string, written with moment.js-style tokens (YYYY MM DD HH mm ss Z and so on; see the datetime vocabulary). The reading is forgiving: text between the fields is skipped, and a field the format names that the text lacks is left out. A date the format does not name is 1 January 1970. The zone says where the time was read (an offset written in the text, with Z, wins); it is UTC, a fixed offset like +09:00, or an IANA name like Asia/Tokyo. Text that does not fit the format, or a date that does not exist, is E_COERCE; an unknown zone is E_RANGE." doc
  "Date/Time" category
  data preset format _preset zone _parse zone _fields _report ;

META: parse
  use-when "You have a date and time as text in a known layout, such as a log stamp, and want it broken down into weekday, zone offset, ISO week and similar facts." ;
  link "https://en.wikipedia.org/wiki/ISO_8601" "ISO 8601 on Wikipedia" ;
  param preset "A known format to read the date and time with, or Custom to use the format string." ;
  param format "The format string for the preset Custom, in moment.js-style tokens (YYYY MM DD HH mm ss SSS Z A and so on; [text] is copied as it is)." ;
  param zone "Where the time was read: UTC, a fixed offset like +09:00, or an IANA time zone like Asia/Tokyo." ;
  see-also datetime:translate datetime:to-unix ;
;

: translate ( data:str in-preset:choice<_date-preset>="Standard date and time" in-format:str="DD/MM/YYYY HH:mm:ss" in-zone:str="UTC" out-preset:choice<_date-preset>="Verbose date and time" out-format:str="dddd Do MMMM YYYY HH:mm:ss Z z" out-zone:str="UTC" -- str )
  "Read a date and time in one format and time zone and write it in another. Each format is one of the presets or, with the preset Custom, a format string written with moment.js-style tokens (YYYY MM DD HH mm ss Z z and so on; see the datetime vocabulary). The reading is forgiving, as in datetime:parse. A zone is UTC, a fixed offset like +09:00, or an IANA name like Asia/Tokyo; the instant is the same, only its wall clock changes. Text that does not fit the input format is E_COERCE; an unknown zone is E_RANGE." doc
  "Date/Time" category
  out-preset out-format _preset
  data in-preset in-format _preset in-zone _parse
  out-zone _format ;

META: translate
  use-when "You have a date and time in one format or time zone, such as a log stamp in UTC, and want it written in another format or zone, such as Tokyo time in ISO form." ;
  link "https://en.wikipedia.org/wiki/ISO_8601" "ISO 8601 on Wikipedia" ;
  link "https://en.wikipedia.org/wiki/Tz_database" "Tz database on Wikipedia" ;
  param in-preset "A known format to read the date and time with, or Custom to use the input format string." ;
  param in-format "The input format string for the preset Custom, in moment.js-style tokens." ;
  param in-zone "Where the time was read: UTC, a fixed offset like +09:00, or an IANA time zone like Asia/Tokyo." ;
  param out-preset "A known format to write the date and time in, or Custom to use the output format string." ;
  param out-format "The output format string for the preset Custom, in moment.js-style tokens." ;
  param out-zone "The time zone to write the time in: UTC, a fixed offset like +09:00, or an IANA time zone." ;
  see-also datetime:parse datetime:delta ;
;

: from-unix ( data:str unit:choice<util:time-unit>="seconds" zone:str="UTC" format:str="" -- str )
  "Write a Unix timestamp (the time since 1970-01-01T00:00:00Z in the chosen unit, a whole or decimal number, negative for earlier times) as a date and time. The default (an empty format) gives text like Wed 11 November 2026 12:34:56 UTC for seconds and like Wed 11 November 2026 12:34:56.789 UTC for the other units (milliseconds are shown, finer digits are not); the zone and the moment.js-style format string are yours to change (see the datetime vocabulary for the tokens). A fraction finer than a nanosecond is cut. Text that is not a number is E_COERCE; an unknown zone is E_RANGE." doc
  "Date/Time" category
  {
    [ format "" = unit "seconds" = and ] [ "ddd D MMMM YYYY HH:mm:ss z" ]
    [ format "" = ] [ "ddd D MMMM YYYY HH:mm:ss.SSS z" ]
    [ format ]
  } cond
  data unit _unit-scale _amount-ns zone _format ;

META: from-unix
  use-when "You have a Unix timestamp, such as a number from a log or an API, and want it written as a readable date and time, in UTC or another zone." ;
  link "https://en.wikipedia.org/wiki/Unix_time" "Unix time on Wikipedia" ;
  param unit "What the number counts: seconds, milliseconds, microseconds or nanoseconds since 1970-01-01T00:00:00Z." ;
  param zone "The time zone to write the time in: UTC, a fixed offset like +09:00, or an IANA time zone." ;
  param format "The output format string, in moment.js-style tokens. Empty (the default) gives ddd D MMMM YYYY HH:mm:ss z for seconds and ddd D MMMM YYYY HH:mm:ss.SSS z for the finer units." ;
  see-also datetime:to-unix datetime:unix-to-filetime ;
;

: to-unix ( data:str unit:choice<util:time-unit>="seconds" preset:choice<_date-preset>="International date and time" format:str="YYYY-MM-DD HH:mm:ss" zone:str="UTC" show-parsed:bool=true -- str )
  "Read a date and time and give its Unix timestamp: the time since 1970-01-01T00:00:00Z in the chosen unit, rounded down to a whole number. The date is read with a preset or a custom moment.js-style format (forgiving, as in datetime:parse, so an ISO 8601 text such as 2026-11-11T12:34:56Z is read by the default) in the given zone (an offset in the text wins). With show-parsed the instant is also written out in UTC after the number, like 1794400496 (Wed 11 November 2026 12:34:56 UTC); turn it off to chain the number into other operations. Text that does not fit the format is E_COERCE; an unknown zone is E_RANGE." doc
  "Date/Time" category
  data preset format _preset zone _parse unit show-parsed _unix-text ;

META: to-unix
  use-when "You have a date and time as text, such as 2026-11-11 12:34:56, and want its Unix timestamp, the whole seconds since 1970, to store or compare." ;
  link "https://en.wikipedia.org/wiki/Unix_time" "Unix time on Wikipedia" ;
  param unit "What to count since 1970-01-01T00:00:00Z: seconds, milliseconds, microseconds or nanoseconds." ;
  param preset "A known format to read the date and time with, or Custom to use the format string." ;
  param format "The format string for the preset Custom, in moment.js-style tokens." ;
  param zone "Where the time was read: UTC, a fixed offset like +09:00, or an IANA time zone like Asia/Tokyo." ;
  param show-parsed "Add the time as it was read, in UTC, after the number." ;
  see-also datetime:from-unix datetime:parse ;
;

: _frac-text ( f:int digits:int -- str )
  f digits util:zero-pad [ 48 = ] trim-end ;

\ v divided by 10^digits, exact, as decimal text with no trailing zeros.
: _fixed ( v:int digits:int -- str )
  v abs 10 digits pow div int>str
  v abs 10 digits pow mod digits _frac-text
  dup len 0 = [ drop ] [ "." swap cat cat ] if
  v 0 < [ "-" swap cat ] when ;

: filetime-to-unix ( data:str input:choice<_file-time-form>="decimal" unit:choice<util:time-unit>="seconds" -- str )
  "Convert a Windows file time (100-nanosecond intervals since 1601-01-01T00:00:00Z) to a Unix timestamp in the chosen unit. The input is decimal digits, hex digits most significant first (hex-be, an optional 0x in front), or hex bytes in little-endian order (hex-le, as the 8 bytes sit in memory). The result is exact: seconds have up to seven decimals (a tick is 100 ns), milliseconds up to four, microseconds up to one, and the trailing zeros are left off; nanoseconds are a whole number. Text that is not a number of that kind is E_COERCE." doc
  "Date/Time" category
  data input _filetime-read _filetime-epoch -
  unit {
    "nanoseconds" [ 100 * int>str ]
    "microseconds" [ 1 _fixed ]
    "milliseconds" [ 4 _fixed ]
    [ 7 _fixed ]
  } case ;

META: filetime-to-unix
  use-when "You have a Windows file time, as decimal digits or hex from a file or registry record, and want the Unix timestamp it stands for." ;
  inverse unix-to-filetime ;
  link "https://en.wikipedia.org/wiki/Unix_time" "Unix time on Wikipedia" ;
  param input "How the file time is written: decimal digits, hex digits (hex-be), or hex bytes in little-endian order (hex-le)." ;
  param unit "The unit of the Unix timestamp to give." ;
  see-also datetime:unix-to-filetime datetime:from-unix ;
;

: unix-to-filetime ( data:str unit:choice<util:time-unit>="seconds" output:choice<_file-time-form>="decimal" -- str )
  "Convert a Unix timestamp (a whole or decimal number in the chosen unit) to a Windows file time, the number of 100-nanosecond intervals since 1601-01-01T00:00:00Z. The output is decimal digits, hex digits most significant first without leading zeros (hex-be) or the 8 bytes in little-endian order as 16 hex digits (hex-le). A fraction finer than 100 nanoseconds is cut towards zero. Text that is not a number is E_COERCE; a time before 1601 or past the 64-bit range is E_RANGE." doc
  "Date/Time" category
  data unit _unit-scale _amount-ns 100 util:tdiv _filetime-epoch + output _filetime-write ;

META: unix-to-filetime
  use-when "You have a Unix timestamp and need it as a Windows file time, in decimal or hex, to match a value in a Windows file or registry record." ;
  inverse filetime-to-unix ;
  link "https://en.wikipedia.org/wiki/Unix_time" "Unix time on Wikipedia" ;
  param unit "The unit of the Unix timestamp that is given." ;
  param output "How to write the file time: decimal digits, 16 hex digits (hex-be), or the 8 bytes in little-endian order (hex-le)." ;
  see-also datetime:filetime-to-unix datetime:to-unix ;
;

: _shift ( ns:int zone:str sign:int days:int elapsed:int -- int )
  days 0 =
  [ ns ]
  [ ns zone ns 1000000 div _offset 1000000000 * + sign days * 86400000000000 * + zone _local>instant ] if
  sign elapsed * + ;

: delta ( data:str preset:choice<_date-preset>="Standard date and time" format:str="DD/MM/YYYY HH:mm:ss" zone:str="UTC" operation:choice{add|subtract}="add" days:int=0 hours:int=0 minutes:int=0 seconds:int=0 milliseconds:int=0 -- str )
  "Add a length of time to a date and time, or subtract it, and write the result in the same format. The date is read with a preset or a custom moment.js-style format (forgiving, as in datetime:parse) in the given zone, and written back in that zone. Days are calendar days (the wall clock keeps its time across a daylight saving change); hours, minutes, seconds and milliseconds are elapsed time. Each amount may be negative. Text that does not fit the format is E_COERCE; an unknown zone is E_RANGE." doc
  "Date/Time" category
  preset format _preset
  data preset format _preset zone _parse
  zone operation "add" = [ 1 ] [ -1 ] if days
  hours 3600000000000 * minutes 60000000000 * + seconds 1000000000 * + milliseconds 1000000 * +
  _shift zone _format ;

META: delta
  use-when "You have a date and time and want to move it forward or back by days, hours, minutes or seconds, for example to find a deadline a set time later." ;
  param preset "A known format to read and write the date and time with, or Custom to use the format string." ;
  param format "The format string for the preset Custom, in moment.js-style tokens." ;
  param zone "The time zone of the date and time: UTC, a fixed offset like +09:00, or an IANA time zone." ;
  param operation "Add the time, or subtract it." ;
  param days "Calendar days." ;
  param hours "Hours of elapsed time." ;
  param minutes "Minutes of elapsed time." ;
  param seconds "Seconds of elapsed time." ;
  param milliseconds "Milliseconds of elapsed time." ;
  see-also datetime:add-months datetime:difference datetime:add-workdays datetime:translate ;
;

\ ---- the difference of two dates ----

86400000000000 CONSTANT _day-ns

\ The wall clock of an instant in a zone, in ns as if it were UTC.
: _local ( ns:int zone:str -- int )
  ns zone ns 1000000 div _offset 1000000000 * + ;

\ A wall clock moved by whole months; a day that the month does not have becomes its last day.
: _add-months ( local:int months:int -- int )
  local _day-ns div _civil :> ymd
  ymd 0 nth 12 * ymd 1 nth 1 - + months + :> index
  index 12 div :> y
  index 12 mod 1 + :> m
  y m ymd 2 nth y m _dim min util:days-from-civil _day-ns * local _day-ns mod + ;

: _month-index ( local:int -- int )
  local _day-ns div _civil :> ymd
  ymd 0 nth 12 * ymd 1 nth + ;

\ { months ns } from the wall clock a to b, not before a: the most whole months that do not pass b, and the rest.
: _apart ( a:int b:int -- list )
  b _month-index a _month-index - :> guess
  a guess _add-months b > [ guess 1 - ] [ guess ] if :> months
  { months b a months _add-months - } ;

\ { years months days hours minutes ns } of a pair from _apart.
: _parts ( apart:list -- list )
  apart 0 nth :> months
  apart 1 nth :> ns
  { months 12 div months 12 mod ns _day-ns div ns _day-ns mod 3600000000000 div ns 3600000000000 mod 60000000000 div ns 60000000000 mod } ;

\ The same for two wall clocks. The later instant can have the earlier wall clock, when the clocks went back between them.
: _wall-parts ( a:int b:int -- list )
  a b min a b max _apart _parts ;

: _worded ( parts:list -- str )
  parts [
    :> i :> v
    i 5 = [ v 9 _fixed ] [ v int>str ] if :> n
    { "year" "month" "day" "hour" "minute" "second" } i nth :> unit
    v 0 = [ "" ] [ n " " cat unit cat n "1" = [ "" ] [ "s" ] if cat ] if
  ] mapi [ "" <> ] filter :> said
  said len 0 = [ "0 days" ] [ said ", " join ] if ;

\ The parts from i to j that are not 0, each with its letter.
: _iso-run ( parts:list i:int j:int -- str )
  i j range [
    :> k
    parts k nth :> v
    v 0 = [ "" ] [ k 5 = [ v 9 _fixed ] [ v int>str ] if { "Y" "M" "D" "H" "M" "S" } k nth cat ] if
  ] map "" join ;

: _iso-duration ( parts:list -- str )
  parts 0 3 _iso-run :> date
  parts 3 6 _iso-run :> time
  {
    [ date "" = time "" = and ] [ "P0D" ]
    [ time "" = ] [ "P" date cat ]
    [ { "P" date "T" time } "" join ]
  } cond ;

: _clock-text ( ns:int -- str )
  ns 3600000000000 div int>str ":" cat
  ns 3600000000000 mod 60000000000 div 2 util:zero-pad cat ":" cat
  ns 60000000000 mod :> rest
  rest 10000000000 < [ "0" cat ] when rest 9 _fixed cat ;

: difference ( data:str b:str as:choice<_difference-form>="days" preset:choice<_date-preset>="International date and time" format:str="YYYY-MM-DD HH:mm:ss" zone:str="UTC" -- str )
  "The time from one date to another: from the data input to b, with a minus sign when b is the earlier one. as says how to give it. days counts the calendar days, so from Friday to Monday is 3 at any hour, and both days are not counted as one more. calendar gives years, months, days, hours, minutes and seconds in words, and iso the same as an ISO 8601 duration such as P1Y2M3DT4H: these are what datetime:add-months and datetime:delta would add to the earlier wall clock to reach the later one. clock (26:30:00) and seconds are elapsed time, so a day on which the clocks change has 23 or 25 hours. Both dates are read with one preset or custom moment.js-style format (forgiving, as in datetime:parse, so 2026-12-29 alone is midnight) in the given zone. Text that does not fit the format is E_COERCE; an unknown zone is E_RANGE." doc
  "Date/Time" category
  preset format _preset :> fmt
  data fmt zone _parse :> from
  b fmt zone _parse :> to
  from to min :> first-ns
  from to max :> last-ns
  as {
    "days" [ to zone _local _day-ns div from zone _local _day-ns div - abs int>str ]
    "seconds" [ last-ns first-ns - 9 _fixed ]
    "clock" [ last-ns first-ns - _clock-text ]
    "iso" [ first-ns zone _local last-ns zone _local _wall-parts _iso-duration ]
    [ first-ns zone _local last-ns zone _local _wall-parts _worded ]
  } case :> size
  to from < size "0" <> and [ "-" size cat ] [ size ] if ;

META: difference
  use-when "You want the number of days between two dates, someone's age, how long is left to a deadline, or how long something took." ;
  link "https://en.wikipedia.org/wiki/ISO_8601#Durations" "ISO 8601 durations on Wikipedia" ;
  param b "The second date, in the same format as the data input." ;
  param as "How to give the difference: days, calendar, iso, clock or seconds." ;
  param preset "A known format to read both dates with, or Custom to use the format string." ;
  param format "The format string for the preset Custom, in moment.js-style tokens." ;
  param zone "The time zone of both dates: UTC, a fixed offset like +09:00, or an IANA time zone." ;
  see-also datetime:add-months datetime:delta datetime:workdays ;
  alias days-between ddays age ;
;

: add-months ( data:str months:int=1 years:int=0 preset:choice<_date-preset>="International date and time" format:str="YYYY-MM-DD HH:mm:ss" zone:str="UTC" -- str )
  "Move a date and time by calendar months and years, forward or, with a negative number, back, and write the result in the same format. The day of the month and the time stay the same; where the month is too short the day becomes its last one, so 31 January and one month is 28 February, or the 29th in a leap year. For days, hours and shorter times use datetime:delta. The date is read with a preset or a custom moment.js-style format (forgiving, as in datetime:parse) in the given zone, and written back in that zone. Text that does not fit the format is E_COERCE; an unknown zone is E_RANGE." doc
  "Date/Time" category
  preset format _preset :> fmt
  fmt data fmt zone _parse zone _local years 12 * months + _add-months zone _local>instant zone _format ;

META: add-months
  use-when "You want the same day some months or years later or earlier, such as a renewal, an instalment or an anniversary." ;
  param months "Months to add; negative goes back." ;
  param years "Years to add; negative goes back." ;
  param preset "A known format to read and write the date with, or Custom to use the format string." ;
  param format "The format string for the preset Custom, in moment.js-style tokens." ;
  param zone "The time zone of the date and time: UTC, a fixed offset like +09:00, or an IANA time zone." ;
  see-also datetime:delta datetime:difference ;
;

\ ---- the start and end of a period ----

\ The first day of the period of a day count, moved on by n periods.
: _period-day ( z:int unit:str sunday:bool n:int -- int )
  z _civil :> ymd
  ymd 0 nth 12 * ymd 1 nth 1 - + :> index
  unit {
    "day" [ z n + ]
    "week" [ z z sunday [ 4 ] [ 3 ] if + 7 mod - n 7 * + ]
    "month" [ index n + ]
    "quarter" [ index index 3 mod - n 3 * + ]
    [ index index 12 mod - n 12 * + ]
  } case :> r
  unit "day" = unit "week" = or [ r ] [ r 12 div r 12 mod 1 + 1 util:days-from-civil ] if ;

: _period-start ( ns:int zone:str unit:str sunday:bool n:int -- int )
  ns zone _local _day-ns div unit sunday n _period-day _day-ns * zone _local>instant ;

\ Hours and minutes are cut from the instant, so that the hour that comes twice when the clocks go back stays itself.
: _short-start ( ns:int zone:str size:int -- int )
  ns ns zone _local size mod - ;

: start-of ( data:str unit:choice{minute|hour|day|week|month|quarter|year}="month" edge:choice{start|end}="start" week-from:choice{Monday|Sunday}="Monday" preset:choice<_date-preset>="International date and time" format:str="YYYY-MM-DD HH:mm:ss" zone:str="UTC" -- str )
  "The start or the end of the minute, hour, day, week, month, quarter or year that a date and time falls in, written in the same format: the month of 2026-12-29 14:05:00 starts at 2026-12-01 00:00:00 and ends at 2026-12-31 23:59:59. The end is the last moment before the next period starts. Days and longer periods follow the wall clock of the zone. The date is read with a preset or a custom moment.js-style format (forgiving, as in datetime:parse). Text that does not fit the format is E_COERCE; an unknown zone is E_RANGE." doc
  "Date/Time" category
  preset format _preset :> fmt
  data fmt zone _parse :> ns
  week-from "Sunday" = :> sunday
  edge "end" = [ 1 ] [ 0 ] if :> n
  unit {
    "minute" [ ns zone 60000000000 _short-start n 60000000000 * + ]
    "hour" [ ns zone 3600000000000 _short-start n 3600000000000 * + ]
    [ ns zone unit sunday n _period-start ]
  } case n - :> at
  fmt at zone _format ;

META: start-of
  use-when "You want the first or last day of a month, quarter or week, or to round a time down to its hour or day, for example to group log entries." ;
  param unit "The period: minute, hour, day, week, month, quarter or year." ;
  param edge "start, or end for the last moment of the period." ;
  param week-from "The day a week starts on." ;
  param preset "A known format to read and write the date with, or Custom to use the format string." ;
  param format "The format string for the preset Custom, in moment.js-style tokens." ;
  param zone "The time zone whose clock the period follows: UTC, a fixed offset like +09:00, or an IANA time zone." ;
  see-also datetime:add-months datetime:delta datetime:parse ;
;

\ ---- working days ----

\ Without the white space at its ends.
: _trimmed ( t:str -- str )
  t "^\\s+|\\s+$" "" "" regex:replace ;

\ The numbers of the days of a weekend, 0 for Sunday.
: _weekend-days ( weekend:str -- list )
  weekend {
    "Saturday and Sunday" [ { 0 6 } ]
    "Friday and Saturday" [ { 5 6 } ]
    "Thursday and Friday" [ { 4 5 } ]
    "Sunday" [ { 0 } ]
    "Friday" [ { 5 } ]
    [ { } ]
  } case ;

: _day-of ( text:str fmt:str zone:str -- int )
  text fmt zone _parse zone _local _day-ns div ;

: _worked? ( z:int off:list -- bool )
  off z _dow-days contains? not ;

\ The holidays that would be working days, each once, as day counts.
: _holidays ( text:str fmt:str zone:str off:list -- list )
  text "\r\n" "\n" "" regex:replace "\n" split [ _trimmed ] map [ "" <> ] filter
  [ fmt zone _day-of ] map [ off _worked? ] filter
  { } [ :> z :> all all z contains? [ all ] [ all z append ] if ] reduce ;

\ The working days of the weeks alone from day a to day b, both counted.
: _worked-days ( a:int b:int off:list -- int )
  b a - 1 + :> n
  n 7 div 7 off len - *
  0 n 7 mod range [ a + off _worked? ] filter len + ;

: _workdays ( a:int b:int off:list holidays:list -- int )
  a b off _worked-days
  holidays [ :> h h a >= h b <= and ] filter len - ;

: workdays ( data:str b:str holidays:str="" weekend:choice<_weekend>="Saturday and Sunday" preset:choice<_date-preset>="International date" format:str="YYYY-MM-DD" zone:str="UTC" -- str )
  "The number of working days from one date to another, both counted: the days that are not in the weekend and not among the holidays. From Monday to Friday of one week is 5. When b is the earlier date the number has a minus sign. holidays is a list of dates, one to a line, in the same format as the other two; one that falls in a weekend changes nothing. The time of day is not looked at. The dates are read with a preset or a custom moment.js-style format (forgiving, as in datetime:parse). Text that does not fit the format is E_COERCE." doc
  "Date/Time" category
  preset format _preset :> fmt
  weekend _weekend-days :> off
  data fmt zone _day-of :> from
  b fmt zone _day-of :> to
  from to min from to max off holidays fmt zone off _holidays _workdays :> n
  to from < [ n neg ] [ n ] if int>str ;

META: workdays
  use-when "You want to know how many days of work lie between two dates, without weekends and holidays." ;
  param b "The second date, in the same format as the data input." ;
  param holidays "Days off besides the weekend, one date to a line, in the same format." ;
  param weekend "The days of the week that are not worked." ;
  param preset "A known format to read the dates with, or Custom to use the format string." ;
  param format "The format string for the preset Custom, in moment.js-style tokens." ;
  param zone "The time zone of the dates; it matters only for dates written with an offset or as a timestamp." ;
  see-also datetime:add-workdays datetime:difference ;
  alias networkdays ;
;

\ The day n working days after day z (before it for a negative n). Whole weeks are taken in one step; each holiday that this
\ passes adds a day, and so on until no more are passed.
: _after-weeks ( z:int n:int off:list -- int )
  7 off len - :> per
  n abs 1 - per div 7 * :> jump
  n 0 < [ -1 ] [ 1 ] if :> dir
  { z jump dir * + n abs 1 - per mod 1 + } [ dup 1 nth 0 > ] [
    :> st
    st 0 nth dir + :> next
    { next st 1 nth next off _worked? [ 1 - ] when }
  ] while 0 nth ;

: _passed ( z:int to:int holidays:list -- int )
  holidays [ :> h z to < [ h z > h to <= and ] [ h z < h to >= and ] if ] filter len ;

: _add-workdays ( z:int n:int off:list holidays:list -- int )
  n 0 < [ -1 ] [ 1 ] if :> dir
  { z n off _after-weeks -1 0 } [ dup 1 nth over 2 nth <> ] [
    :> st
    z st 0 nth holidays _passed :> passed
    { z n passed dir * + off _after-weeks st 2 nth passed }
  ] while 0 nth ;

: add-workdays ( data:str days:int=1 holidays:str="" weekend:choice<_weekend>="Saturday and Sunday" preset:choice<_date-preset>="International date" format:str="YYYY-MM-DD" zone:str="UTC" -- str )
  "The date a number of working days after a date, or before it with a negative number, written in the same format. The first date is not counted: one working day after a Friday is the Monday. Weekends and the holidays are passed over; holidays is a list of dates, one to a line, in the same format. 0 days gives the date itself. A time of day is kept when the format has one. The date is read with a preset or a custom moment.js-style format (forgiving, as in datetime:parse). Text that does not fit the format is E_COERCE; an unknown zone is E_RANGE." doc
  "Date/Time" category
  preset format _preset :> fmt
  weekend _weekend-days :> off
  data fmt zone _parse zone _local :> local
  local _day-ns div :> z
  days 0 = [ z ] [ z days off holidays fmt zone off _holidays _add-workdays ] if :> to
  fmt to _day-ns * local _day-ns mod + zone _local>instant zone _format ;

META: add-workdays
  use-when "You have a date and a number of working days, such as a delivery or notice period, and want the day it ends." ;
  param days "Working days to add; negative goes back." ;
  param holidays "Days off besides the weekend, one date to a line, in the same format." ;
  param weekend "The days of the week that are not worked." ;
  param preset "A known format to read and write the date with, or Custom to use the format string." ;
  param format "The format string for the preset Custom, in moment.js-style tokens." ;
  param zone "The time zone of the date and time: UTC, a fixed offset like +09:00, or an IANA time zone." ;
  see-also datetime:workdays datetime:delta ;
;

\ ---- other timestamps ----

\ UTC days (since 1970-01-01) that start just after a leap second, from the start of GPS time on (IERS Bulletin C).
MEMO: _leap-days ( -- list )
  { { 1981 7 } { 1982 7 } { 1983 7 } { 1985 7 } { 1988 1 } { 1990 1 } { 1991 1 } { 1992 7 } { 1993 7 }
    { 1994 7 } { 1996 1 } { 1997 7 } { 1999 1 } { 2006 1 } { 2009 1 } { 2012 7 } { 2015 7 } { 2017 1 } }
  [ :> ym ym 0 nth ym 1 nth 1 util:days-from-civil ] map ;

\ 1980-01-06.
3657 CONSTANT _gps-day

: _gps-write ( ns:int -- int )
  ns _gps-day _day-ns * - _leap-days [ _day-ns * ns <= ] filter len 1000000000 * + ;

\ The k-th leap second (from 0) is over when GPS time has passed the UTC day after it by k + 1 seconds.
: _gps-read ( gps:int -- int )
  _leap-days [ :> k :> day day _gps-day - _day-ns * k 1 + 1000000000 * + gps <= ] mapi [ ] filter len :> leaps
  gps _gps-day _day-ns * + leaps 1000000000 * - ;

\ { epoch digits } of a stamp that counts units of 10^digits ns from a day.
: _counted ( kind:str -- list )
  kind {
    "ntp" [ { -25567 9 } ]
    "cocoa" [ { 11323 9 } ]
    "webkit" [ { -134774 3 } ]
    [ { -719162 2 } ]
  } case ;

: _counted-read ( data:str c:list -- int )
  data 10 c 1 nth pow _amount-ns c 0 nth _day-ns * + ;

: _counted-write ( ns:int c:list -- str )
  ns c 0 nth _day-ns * - c 1 nth _fixed ;

\ Twice the days from the start of a count of days to 1970-01-01 (the Julian day starts at noon).
: _twice-days ( kind:str -- int )
  kind { "julian-day" [ 4881175 ] "modified-julian-day" [ 81174 ] [ 51138 ] } case ;

\ A decimal number of days as ns, to the nearest millisecond: nine decimals of a day are finer than that.
: _days-ns ( txt:str -- int )
  txt "^\\s*([+-]?)(\\d+)(?:\\.(\\d+))?\\s*$" "" regex:find-all dup len 0 = [ "not a number" fail-coerce ] when
  0 nth "groups" get :> g
  g 2 nth :> frac
  g 1 nth frac cat str>int g 0 nth "-" = [ neg ] when 86400000 * 10 frac len pow util:round-div 1000000 * ;

: _excel-read ( ns:int -- int )
  ns 0 < [ "a spreadsheet date starts at 0" fail-range ] when
  ns _day-ns div 60 = [ "day 60 is 29 February 1900 in a spreadsheet, a day that did not exist" fail-range ] when
  ns _day-ns 60 * < [ ns _day-ns + ] [ ns ] if ;

: _excel-write ( ns:int -- int )
  ns _day-ns < [ "a spreadsheet has no dates before 31 December 1899" fail-range ] when
  ns _day-ns 61 * < [ ns _day-ns - ] [ ns ] if ;

: _dos-read ( txt:str -- int )
  txt _trimmed lower :> t
  t "^(?:0x[0-9a-f]{1,8}|\\d{1,10})$" "" regex:test not [ "not a 32-bit number in decimal, or in hex after 0x" fail-coerce ] when
  t "0x" starts-with? [ t 2 t len slice 16 str>int-radix ] [ t str>int ] if :> v
  v 4294967295 > [ "a DOS date and time has 32 bits" fail-range ] when
  v 65536 div :> date
  v 65536 mod :> time
  date 512 div 1980 + date 32 div 16 mod date 32 mod _ymd _day-ns *
  time 2048 div time 32 div 64 mod time 32 mod 2 * 0 _tod2 + ;

: _dos-write ( local:int -- str )
  local _day-ns div _civil :> ymd
  ymd 0 nth 1980 - :> y
  y 0 127 between? not [ "a DOS date is from 1980 to 2107" fail-range ] when
  local _day-ns mod 1000000000 div :> s
  y 512 * ymd 1 nth 32 * + ymd 2 nth + 65536 *
  s 3600 div 2048 * + s 3600 mod 60 div 32 * + s 60 mod 2 div +
  8 pad-hex "0x" swap cat ;

: from-timestamp ( data:str kind:choice<_stamp>="julian-day" zone:str="UTC" format:str="YYYY-MM-DD HH:mm:ss" -- str )
  "Write a timestamp of astronomy, a spreadsheet, GPS, NTP, Apple, Chrome, .NET or a ZIP file as a date and time. kind says what the number counts and from when. The numbers can have decimals; a number of days (julian-day, modified-julian-day, excel) is taken to the nearest millisecond. gps takes off the 18 leap seconds from 1981 to 2017. dos is a decimal number, or hex after 0x. excel and dos hold a wall clock and no zone, so theirs is taken to be the clock of the zone given here; the others count from a moment in UTC. The format is a moment.js-style string (see the datetime vocabulary). For Unix timestamps and Windows file times use datetime:from-unix and datetime:filetime-to-unix. Text that is no such number is E_COERCE; one with no date (day 60 of a spreadsheet) or an unknown zone is E_RANGE." doc
  "Date/Time" category
  kind {
    "gps" [ data 1000000000 _amount-ns _gps-read ]
    "excel" [ data _days-ns _excel-read kind _twice-days _day-ns 2 div * - zone _local>instant ]
    "dos" [ data _dos-read zone _local>instant ]
    "julian-day" [ data _days-ns kind _twice-days _day-ns 2 div * - ]
    "modified-julian-day" [ data _days-ns kind _twice-days _day-ns 2 div * - ]
    [ data kind _counted _counted-read ]
  } case :> ns
  format ns zone _format ;

META: from-timestamp
  use-when "You have a number that stands for a date in some program, such as 46385.5 in a spreadsheet or 13443489600000000 in a Chrome history file, and want the date." ;
  link "https://en.wikipedia.org/wiki/Epoch_(computing)" "Epochs in computing on Wikipedia" ;
  param kind "What the number counts." ;
  param zone "The time zone to write the time in; for excel and dos, the zone whose clock the number holds." ;
  param format "The output format string, in moment.js-style tokens." ;
  see-also datetime:to-timestamp datetime:from-unix datetime:filetime-to-unix ;
;

: to-timestamp ( data:str kind:choice<_stamp>="julian-day" preset:choice<_date-preset>="International date and time" format:str="YYYY-MM-DD HH:mm:ss" zone:str="UTC" -- str )
  "Give a date and time as a timestamp of astronomy, a spreadsheet, GPS, NTP, Apple, Chrome, .NET or a ZIP file. kind says what to count and from when. A number of days (julian-day, modified-julian-day, excel) has at most nine decimals, which is finer than a millisecond; the other counts are exact, with decimals only where they are needed. gps counts the 18 leap seconds from 1981 to 2017. dos is hex after 0x, with the seconds rounded down to an even number. excel and dos hold the wall clock of the zone and not the zone itself. The date is read with a preset or a custom moment.js-style format (forgiving, as in datetime:parse) in the given zone. Text that does not fit the format is E_COERCE; a date that the timestamp cannot hold (dos has 1980 to 2107, excel starts in 1900) or an unknown zone is E_RANGE." doc
  "Date/Time" category
  data preset format _preset zone _parse :> ns
  kind {
    "gps" [ ns _gps-write 9 _fixed ]
    "dos" [ ns zone _local _dos-write ]
    "excel" [ ns zone _local kind _twice-days _day-ns 2 div * + _excel-write 1000000000 * _day-ns util:round-div 9 _fixed ]
    "julian-day" [ ns kind _twice-days _day-ns 2 div * + 1000000000 * _day-ns util:round-div 9 _fixed ]
    "modified-julian-day" [ ns kind _twice-days _day-ns 2 div * + 1000000000 * _day-ns util:round-div 9 _fixed ]
    [ ns kind _counted _counted-write ]
  } case ;

META: to-timestamp
  use-when "You have a date and time and need it as a Julian day, a spreadsheet day number, GPS time or another program's timestamp." ;
  link "https://en.wikipedia.org/wiki/Epoch_(computing)" "Epochs in computing on Wikipedia" ;
  param kind "What to count." ;
  param preset "A known format to read the date and time with, or Custom to use the format string." ;
  param format "The format string for the preset Custom, in moment.js-style tokens." ;
  param zone "Where the time was read: UTC, a fixed offset like +09:00, or an IANA time zone like Asia/Tokyo." ;
  see-also datetime:from-timestamp datetime:to-unix datetime:unix-to-filetime ;
;

: _date-pattern ( -- str )
  "\\b(?:(?:19|20)\\d\\d[-/. ](?:0?[1-9]|1[0-2])[-/. ](?:0?[1-9]|[12]\\d|3[01])|(?:0?[1-9]|[12]\\d|3[01])[-/. ](?:0?[1-9]|1[0-2])[-/. ](?:19|20)\\d\\d|(?:0?[1-9]|1[0-2])[-/. ](?:1[3-9]|2\\d|3[01])[-/. ](?:19|20)\\d\\d)\\b" ;

: extract-dates ( data:str display-total:bool=false sort:bool=false unique:bool=false -- str )
  "Find the dates in the text and list them, one per line, in the order they appear. A date is a year, month and day written yyyy-mm-dd, a day, month and year written dd/mm/yyyy, or a month, day and year written mm/dd/yyyy (the day is more than 12 there, so it cannot be a month), with a hyphen, slash, full stop or space between the parts, one or two digits for the month and day and a year from 1900 to 2099. The match is by pattern only: a date that does not exist, like 2026-02-30, is still listed. With sort the dates are in code point order; with unique each is listed once (at its first position, or sorted); with display-total the first line says how many dates are listed, then a blank line." doc
  "Date/Time" category
  data _date-pattern "" util:match-texts
  unique [ list:unique ] when
  sort [ list:sort ] when
  display-total util:total-text ;

META: extract-dates
  use-when "You have text, such as an e-mail or a document, and want the dates it mentions, listed one per line in the order they appear." ;
  link "https://en.wikipedia.org/wiki/ISO_8601" "ISO 8601 on Wikipedia" ;
  param display-total "Write the number of dates found on the first line." ;
  param sort "List the dates in code point order." ;
  param unique "List each date once." ;
  see-also datetime:parse regex:find-all ;
;
