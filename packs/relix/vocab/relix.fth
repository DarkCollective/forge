\ Copyright 2026 Darkcollective, LLC. Licensed under the Apache License, Version 2.0.
\ GENERATED from packs/relix/gen/operators.json and packs/relix/gen/words.fth by `npm run gen:relix`. Do not edit.

IN: relix

\ The hand-written sources and terminals of the relix vocabulary (RELIX.md 3.2, 3.6 and 4.8; TOOLKIT T54).
\ gen/generate.mjs copies this file into vocab/relix.fth after the generated header and IN: relix. It names no vocabulary.
\
\ Every source starts with the data input `any`, which it ignores (RELIX.md 3.2). A bare `any` in a header is an anonymous
\ input (LANGUAGE.md 5.4, 7): it stays on the stack, so a source whose body does not read it starts with `drop`, and a body
\ never writes `any` as a word. Every terminal takes a relation.
\
\ Fixed arity. A primitive has a fixed arity (LANGUAGE.md 5.4) and the operator words take different numbers of values, so
\ the words reach the engine side through primitives of the vocabulary `relix` (packs/relix/src/prims/relix.ts), each with
\ the arity of its word:
\
\   relix:_node ( args:list name:str -- ext{relation} )   an operator: the relations, then the parameters in header order,
\                                                         packed in one list (the generator writes the call), and the row
\   relix:_from _inline _generate _unit _empty _recur     the sources, one primitive each
\   relix:_run _explain _optimized _schema _text _parse   the terminals, one primitive each
\
\ The sources and terminals are not operator rows, so they are not in operators.json. `input:tab` is the core word in the
\ vocabulary `input`, not part of this file (RELIX.md 3.2.1); `input` below is FL over it. `from` comes first because
\ `input` calls it.

: from ( t:ext{table} name:str="" -- ext{relation} )
  "Lift a table to a relation, so that the relation words can work on it. The name is the Relix name of the table; an empty name means a generated one. Two different tables with the same name in one relation are an error." doc
  "Relix: sources" category
  t name relix:_from ;

META: from
  use-when "You have a table from another words pack or from a parser and want to start a relation from it." ;
  param name "The Relix name of the table. Empty means a generated name." ;
  see-also input inline ;
;

: input ( any tab:str format:choice{csv|tsv|json|ndjson}=csv header:bool=true -- ext{relation} )
  "Read a named input tab and parse it with the core parser that the format names. The result is a relation named after the tab. Use it for a plain CSV, TSV, JSON or NDJSON tab. A tab that needs byte steps first, such as Base64 or compression, starts with input:tab instead. The data input above it is ignored." doc
  "Relix: sources" category
  tab input:tab
  format {
    "csv" [ "," "\\r\\n" "\"" header csv:parse ]
    "tsv" [ header csv:parse-tsv ]
    "json" [ header table:from-json ]
    [ header table:from-ndjson ]
  } case
  tab relix:from ;

META: input
  use-when "Your data is a tab of the bake as CSV, TSV, JSON or NDJSON and needs no byte steps first." ;
  param tab "The name of the input tab, exactly as it is named in the bake." ;
  param format "The format of the tab: csv, tsv, json or ndjson." ;
  param header "Read the first row as the column names. Used for CSV and TSV only." ;
  see-also from inline ;
;

: inline ( any table:ext{relix-expr} -- ext{relation} )
  "Build a relation from an inline table written in Relix syntax, such as a Markdown or CSV table. Used for small fixtures and for an example that must run on its own. The text is limited in length." doc
  "Relix: sources" category
  drop table relix:_inline ;

META: inline
  use-when "The rows are few and written in the recipe itself, such as a fixture for a test or a small reference table." ;
  param table "The rows of an inline table, in Relix syntax, such as a Markdown or CSV table." ;
  see-also input from ;
;

: generate ( any generator:choice{Range|Naturals|Primes} lo:int hi:int step:int=1 -- ext{relation} )
  "Build a relation from a built-in generator. Range gives the integers from lo to hi by step. Naturals and Primes never end, so a blocking operator needs a bound above them." doc
  "Relix: sources" category
  drop generator lo hi step relix:_generate ;

META: generate
  use-when "You need numbers or primes instead of a stored table, such as the integers of a range." ;
  param generator "Range, Naturals or Primes." ;
  param lo "The first value of a Range." ;
  param hi "The last value of a Range." ;
  param step "The distance between values of a Range." ;
  see-also input recur ;
;

: unit ( any -- ext{relation} )
  "The relation with one row and no columns, which joins with anything and keeps its rows. In Relix it is written UNIT, or DEE." doc
  "Relix: sources" category
  drop relix:_unit ;

META: unit
  use-when "You need a single empty row to start a query from, for example to join nothing onto a fixed value." ;
  see-also empty ;
;

: empty ( any -- ext{relation} )
  "The relation with no rows and no columns. In Relix it is written EMPTY, or DUM." doc
  "Relix: sources" category
  drop relix:_empty ;

META: empty
  use-when "You need a relation that is known to have no rows, such as the start of a union with nothing in it." ;
  see-also unit ;
;

: recur ( any name:str -- ext{relation} )
  "The accumulator of the enclosing FIX or ITERATE. It is valid only in the step of one of those. Its name must match the name of the enclosing FIX or ITERATE." doc
  "Relix: sources" category
  drop name relix:_recur ;

META: recur
  use-when "You are writing the step of a recursion and need the rows the step has so far." ;
  param name "The name of the enclosing FIX or ITERATE." ;
  see-also fix iterate ;
;

: run ( r:ext{relation} limit:int[0..]=0 -- ext{table} )
  "Execute the query. The engine parses, analyses, optimises, plans and runs it. A limit of 0 means the row limit of the pack; a larger limit is cut to that row limit." doc
  "Relix: results" category
  r limit relix:_run ;

META: run
  use-when "You want the rows of the query as a table." ;
  param limit "The most rows to return. 0 means the pack's row limit." ;
  see-also explain schema ;
;

: explain ( r:ext{relation} format:choice{text|json}=text as-written:bool=false -- str )
  "The physical plan of the query, with row estimates. It plans the rewritten tree, which is what runs, unless as-written is set. It reads no data." doc
  "Relix: results" category
  r format as-written relix:_explain ;

META: explain
  use-when "You want to see how the engine will run the query before running it." ;
  param format "text for a readable plan, or json for a structured one." ;
  param as-written "Plan the tree as written, not the rewritten one." ;
  see-also run optimized ;
;

: optimized ( r:ext{relation} rewrites:bool=false -- str )
  "The rewritten logical tree of the query, as Relix text. With rewrites set, a second section lists the rules that changed it." doc
  "Relix: results" category
  r rewrites relix:_optimized ;

META: optimized
  use-when "You want to see what the engine changes in the query before it runs." ;
  param rewrites "Also list the rewrite rules that fired." ;
  see-also explain run ;
;

: schema ( r:ext{relation} -- ext{table} )
  "One row per output column of the query, with its name, type and position. It needs analysis only, not data." doc
  "Relix: results" category
  r relix:_schema ;

META: schema
  use-when "You want the column names and types a query would return, without running it." ;
  see-also run ;
;

: >text ( r:ext{relation} spelling:choice{keywords|glyphs}=keywords -- str )
  "The Relix text that would run, normalised through the engine's printer. Keywords are the default spelling; glyphs write the operators as symbols." doc
  "Relix: results" category
  r spelling relix:_text ;

META: >text
  use-when "You want the Relix text of a relation, for a script, a page or a message." ;
  param spelling "keywords for SELECT and JOIN, or glyphs for the symbols." ;
  see-also parse ;
;

: parse ( text:str -- ext{relation} )
  "Parse a Relix expression into a relation. Free names become tables that are bound to input tabs when the query runs. A script of statements is not accepted." doc
  "Relix: sources" category
  text relix:_parse ;

META: parse
  use-when "You have Relix text for one expression and want it as a relation to work on." ;
  expects "Relix text of one expression, not a script" ;
  see-also >text input ;
;

\ ---- The operator words: one per row of operators.json (RELIX.md section 4) ----

: select ( r:ext{relation} cond:ext{relix-expr} -- ext{relation} )
  "Keep the rows for which a condition holds." doc
  "Relix: rows" category
  { r cond } "select" relix:_node ;

META: select
  use-when "You want only the rows that meet a condition." ;
  param cond "A condition on each row, such as amount > 100." ;
  see-also project top limit ;
;

: project ( r:ext{relation} columns:ext{relix-expr} -- ext{relation} )
  "Keep some columns, or compute new ones." doc
  "Relix: columns" category
  { r columns } "project" relix:_node ;

META: project
  use-when "You want fewer columns, or a column worked out from others." ;
  param columns "Columns or expressions to keep. Write `expression → name` to name a computed column." ;
  see-also rename select group ;
;

: rename ( r:ext{relation} spec:ext{relix-expr} -- ext{relation} )
  "Change the names of columns, or of the relation." doc
  "Relix: columns" category
  { r spec } "rename" relix:_node ;

META: rename
  use-when "A column has the wrong name, or two inputs use different names for the same thing." ;
  param spec "What to rename, such as `(old → new)`." ;
  see-also project ;
;

: group ( r:ext{relation} spec:ext{relix-expr} -- ext{relation} )
  "Group rows by some columns and summarise each group." doc
  "Relix: groups" category
  { r spec } "group" relix:_node ;

META: group
  use-when "You want totals, counts or averages per group." ;
  param spec "Grouping columns and aggregates, such as `region, SUM(amount) → total`." ;
  see-also distinct top forall ;
;

: sort ( r:ext{relation} keys:ext{relix-expr} -- ext{relation} )
  "Put the rows in order." doc
  "Relix: rows" category
  { r keys } "sort" relix:_node ;

META: sort
  use-when "You want the rows in a given order, or need an order for LIMIT or a window." ;
  param keys "Columns to sort by, each with ASC or DESC, such as `amount DESC`." ;
  see-also limit top ;
;

: limit ( r:ext{relation} count:int[0..] offset:int[0..]=0 ties:bool=false -- ext{relation} )
  "Keep only the first rows, optionally skipping some." doc
  "Relix: rows" category
  { r count offset ties } "limit" relix:_node ;

META: limit
  use-when "You want a page of rows or the first few rows." ;
  param count "How many rows to keep." ;
  param offset "How many rows to skip first." ;
  param ties "Also keep rows tied with the last one kept." ;
  see-also sort top ;
;

: distinct ( r:ext{relation} -- ext{relation} )
  "Remove duplicate rows." doc
  "Relix: rows" category
  { r } "distinct" relix:_node ;

META: distinct
  use-when "The same row appears more than once and you want it once." ;
  see-also group union ;
;

: unnest ( r:ext{relation} column:str ordinality:str="" -- ext{relation} )
  "Turn a column that holds a list into one row per item." doc
  "Relix: columns" category
  { r column ordinality } "unnest" relix:_node ;

META: unnest
  use-when "A column holds several values and you want a row for each." ;
  param column "The column that holds the list." ;
  param ordinality "Name for a new column with each item's position. Empty means none." ;
  see-also group ;
;

: why ( r:ext{relation} -- ext{relation} )
  "Add a column that says where each row came from." doc
  "Relix: results" category
  { r } "why" relix:_node ;

META: why
  use-when "You want to see which source rows produced each result row." ;
;

: forall ( r:ext{relation} keys:ext{relix-expr} cond:ext{relix-expr} -- ext{relation} )
  "Keep the groups in which every row meets a condition." doc
  "Relix: groups" category
  { r keys cond } "forall" relix:_node ;

META: forall
  use-when "You want groups where all rows pass, such as customers with only completed orders." ;
  param keys "Columns that define the groups. Empty means the whole relation is one group." ;
  param cond "The condition every row of a group must meet." ;
  see-also group select ;
;

: closure ( r:ext{relation} from:str to:str reflexive:bool=false undirected:bool=false -- ext{relation} )
  "Find every pair of nodes connected by one or more edges." doc
  "Relix: graphs" category
  { r from to reflexive undirected } "closure" relix:_node ;

META: closure
  use-when "You have edges and want everything reachable from everything else." ;
  param from "The column an edge starts at." ;
  param to "The column an edge ends at." ;
  param reflexive "Also pair every node with itself." ;
  param undirected "Read each edge both ways." ;
  see-also path cluster fix ;
;

: cluster ( r:ext{relation} from:str to:str label:str -- ext{relation} )
  "Label each node with the connected group it belongs to." doc
  "Relix: graphs" category
  { r from to label } "cluster" relix:_node ;

META: cluster
  use-when "You want to find islands of connected nodes." ;
  param from "The column an edge starts at." ;
  param to "The column an edge ends at." ;
  param label "Name for the new group number column." ;
  see-also closure path ;
;

: path ( r:ext{relation} from:str to:str undirected:bool=false min-hops:int[1..]=1 max-hops:int[1..] depth:str -- ext{relation} )
  "Find pairs of nodes that are a limited number of edges apart, and how far apart." doc
  "Relix: graphs" category
  { r from to undirected min-hops max-hops depth } "path" relix:_node ;

META: path
  use-when "You want who is within a few steps of whom, with the shortest distance." ;
  param from "The column an edge starts at." ;
  param to "The column an edge ends at." ;
  param undirected "Read each edge both ways." ;
  param min-hops "Fewest edges to count." ;
  param max-hops "Most edges to follow." ;
  param depth "Name for the new distance column." ;
  see-also closure trace ;
;

: trace ( r:ext{relation} from:str to:str undirected:bool=false weight:str sense:choice{minimize|maximize} path:str -- ext{relation} )
  "Find the cheapest or best route between nodes, with the route itself." doc
  "Relix: graphs" category
  { r from to undirected weight sense path } "trace" relix:_node ;

META: trace
  use-when "Edges have a cost and you want the lowest-cost or highest-value route." ;
  param from "The column an edge starts at." ;
  param to "The column an edge ends at." ;
  param undirected "Read each edge both ways." ;
  param weight "The column that holds the cost of an edge." ;
  param sense "Whether the best route has the lowest or the highest total." ;
  param path "Name for the new route column." ;
  see-also path closure ;
;

: sample ( r:ext{relation} probability:num[0..1] seed:int -- ext{relation} )
  "Keep each row with a given chance." doc
  "Relix: sampling and solving" category
  { r probability seed } "sample" relix:_node ;

META: sample
  use-when "You want roughly a fraction of the rows, such as a tenth." ;
  param probability "The chance of keeping each row, from 0 to 1." ;
  param seed "A number that makes the sample repeat. Leave empty for a different sample each time." ;
  see-also sample-rows shuffle ;
;

: sample-rows ( r:ext{relation} count:int[0..] seed:int -- ext{relation} )
  "Keep a fixed number of rows chosen at random." doc
  "Relix: sampling and solving" category
  { r count seed } "sample-rows" relix:_node ;

META: sample-rows
  use-when "You want exactly this many random rows." ;
  param count "How many rows to keep." ;
  param seed "A number that makes the sample repeat. Leave empty for a different sample each time." ;
  see-also sample shuffle ;
;

: shuffle ( r:ext{relation} seed:int -- ext{relation} )
  "Put the rows in a random order." doc
  "Relix: sampling and solving" category
  { r seed } "shuffle" relix:_node ;

META: shuffle
  use-when "You want the rows in random order." ;
  param seed "A number that makes the order repeat. Leave empty for a different order each time." ;
  see-also sample-rows sort ;
;

: roll ( r:ext{relation} weight:ext{relix-expr} seed:int -- ext{relation} )
  "Draw rows at random for ever, like rolling a die." doc
  "Relix: sampling and solving" category
  { r weight seed } "roll" relix:_node ;

META: roll
  use-when "You want an endless stream of random rows, optionally favouring some." ;
  param weight "A number per row that sets how likely it is to be drawn. Leave empty for equal chances." ;
  param seed "A number that makes the draw repeat. Leave empty for a different draw each time." ;
  see-also sample-rows limit ;
;

: solve ( r:ext{relation} equations:ext{relix-expr} per:ext{relix-expr} within:num max-rounds:int[1..] start:ext{relix-expr} -- ext{relation} )
  "Fill in the missing value in an equation." doc
  "Relix: sampling and solving" category
  { r equations per within max-rounds start } "solve" relix:_node ;

META: solve
  use-when "A column is empty and an equation over the other columns defines it." ;
  param equations "One or more equations, such as `total = price * qty`." ;
  param per "Columns that split the rows into separate problems." ;
  param within "How close two rounds must be to stop. Above 0." ;
  param max-rounds "Most rounds to try." ;
  param start "Starting guesses, such as `side = 1`." ;
  see-also optimize project ;
;

: optimize ( r:ext{relation} spec:ext{relix-expr} -- ext{relation} )
  "Pick the rows or amounts that give the best total within limits." doc
  "Relix: sampling and solving" category
  { r spec } "optimize" relix:_node ;

META: optimize
  use-when "You must choose among rows or split an amount to get the best result under constraints." ;
  param spec "The goal and its limits: objective, `SUBJECT TO`, `PER`, `ALLOCATE`." ;
  see-also solve cover ;
;

: top ( r:ext{relation} count:int[0..] offset:int[0..]=0 ties:bool=false keys:ext{relix-expr} per:ext{relix-expr} -- ext{relation} )
  "Keep the best few rows, for each group if you want." doc
  "Relix: groups" category
  { r count offset ties keys per } "top" relix:_node ;

META: top
  use-when "You want the top rows overall or the top rows per group." ;
  param count "How many rows to keep." ;
  param offset "How many rows to skip first." ;
  param ties "Also keep rows tied with the last one kept." ;
  param keys "What makes a row better, such as `amount DESC`." ;
  param per "Columns that split the rows into groups. Empty means one group." ;
  see-also limit sort group ;
;

: cover ( r:ext{relation} strength:int[1..] exact:bool=false -- ext{relation} )
  "Pick a small set of rows that still shows every combination of values up to a given size." doc
  "Relix: sampling and solving" category
  { r strength exact } "cover" relix:_node ;

META: cover
  use-when "You want a short test list that still covers every pair of settings." ;
  param strength "The size of the combinations to cover: 2 means every pair." ;
  param exact "Find the smallest possible set. Not available in the browser." ;
  see-also distinct sample-rows ;
;

: downsample ( r:ext{relation} timestamp:str interval:str function:choice{avg|sum|min|max|count} per:ext{relix-expr} rows:int[1..] -- ext{relation} )
  "Reduce a time series to one value per time interval." doc
  "Relix: windows" category
  { r timestamp interval function per rows } "downsample" relix:_node ;

META: downsample
  use-when "You have readings over time and want one per hour, day or minute." ;
  param timestamp "The column that holds the time." ;
  param interval "The length of each interval, such as 5m, 1h, 1d or PT5M." ;
  param function "How to combine the readings in an interval." ;
  param per "Columns that split the rows into separate series." ;
  param rows "Most rows to keep (`FOR n ROWS`)." ;
  see-also group rolling ;
;

: rolling ( r:ext{relation} aggregate:ext{relix-expr} frame:ext{relix-expr} sort:ext{relix-expr} per:ext{relix-expr} as:str -- ext{relation} )
  "Add a running or moving total, average or count." doc
  "Relix: windows" category
  { r aggregate frame sort per as } "rolling" relix:_node ;

META: rolling
  use-when "You want a running total, or an average of the last few rows." ;
  param aggregate "What to compute, such as `AVG(price)`." ;
  param frame "Which rows to include: `3 ROWS`, `ALL ROWS`, `PARTITION` or `ROWS BETWEEN a AND b`." ;
  param sort "The order of the rows. May be empty when the frame is the whole group." ;
  param per "Columns that split the rows into groups." ;
  param as "Name for the new column." ;
  see-also window group ;
;

: window ( r:ext{relation} function:ext{relix-expr} frame:ext{relix-expr} sort:ext{relix-expr} per:ext{relix-expr} as:str -- ext{relation} )
  "Add a rank, row number, or a value from a nearby row." doc
  "Relix: windows" category
  { r function frame sort per as } "window" relix:_node ;

META: window
  use-when "You want a ranking, the previous row's value or the first value in a group." ;
  param function "The window function, such as `RANK()`, `LAG(price, 1)` or `NTILE(4)`." ;
  param frame "Which rows to read, for FIRST_VALUE, LAST_VALUE and NTH_VALUE only." ;
  param sort "The order of the rows." ;
  param per "Columns that split the rows into groups." ;
  param as "Name for the new column." ;
  see-also rolling top ;
;

: sessionize ( r:ext{relation} order:str gap:ext{relix-expr} per:ext{relix-expr} as:str -- ext{relation} )
  "Number the bursts of activity, starting a new one after a long enough pause." doc
  "Relix: windows" category
  { r order gap per as } "sessionize" relix:_node ;

META: sessionize
  use-when "You have events over time and want to group them into visits or sessions." ;
  param order "The column that holds the time." ;
  param gap "How long a pause starts a new session, such as `DURATION 'PT30M'`." ;
  param per "Columns that split the rows, such as the user." ;
  param as "Name for the new session number column." ;
  see-also window downsample ;
;

: pivot ( r:ext{relation} value:str by:str per:ext{relix-expr} -- ext{relation} )
  "Turn the values of one column into columns." doc
  "Relix: columns" category
  { r value by per } "pivot" relix:_node ;

META: pivot
  use-when "You want quarters or categories side by side as columns." ;
  param value "The column whose values fill the new columns." ;
  param by "The column whose values become the new column names." ;
  param per "Columns that identify each output row." ;
  see-also unpivot group ;
;

: unpivot ( r:ext{relation} columns:ext{relix-expr} name:str value:str -- ext{relation} )
  "Turn several columns into rows." doc
  "Relix: columns" category
  { r columns name value } "unpivot" relix:_node ;

META: unpivot
  use-when "You have a column per quarter or month and want one row for each." ;
  param columns "The columns to turn into rows." ;
  param name "Name for the new column that holds the old column names." ;
  param value "Name for the new column that holds the values." ;
  see-also pivot unnest ;
;

: tree ( r:ext{relation} key:str parent:str order:ext{relix-expr} children:str -- ext{relation} )
  "Nest rows under their parents to make a tree." doc
  "Relix: groups" category
  { r key parent order children } "tree" relix:_node ;

META: tree
  use-when "Each row names its parent and you want the whole family as nested rows." ;
  param key "The column that identifies a row." ;
  param parent "The column that holds the parent's key." ;
  param order "How to order the children." ;
  param children "Name for the new column that holds the children." ;
  see-also closure fix ;
;

: fix ( base:ext{relation} step:ext{relation} name:str -- ext{relation} )
  "Repeat a step on its own result until nothing new appears." doc
  "Relix: recursion" category
  { base step name } "fix" relix:_node ;

META: fix
  use-when "You want everything reachable by following a rule again and again." ;
  param name "The name the step uses to read its own result." ;
  see-also iterate closure ;
;

: iterate ( base:ext{relation} step:ext{relation} name:str rounds:int[0..] until:choice{rounds|stable|converged}=rounds max:int[1..] within:num columns:ext{relix-expr} per:ext{relix-expr} -- ext{relation} )
  "Repeat a step a set number of times, or until the values settle." doc
  "Relix: recursion" category
  { base step name rounds until max within columns per } "iterate" relix:_node ;

META: iterate
  use-when "You want a repeating calculation, such as a game of life or a score that settles." ;
  param name "The name the step uses to read its own result." ;
  param rounds "How many rounds to run, when `until` is `rounds`." ;
  param until "When to stop: after a set number of rounds, when nothing changes, or when values settle." ;
  param max "The most rounds allowed, for `stable` and `converged`." ;
  param within "How far a value may move and still count as settled." ;
  param columns "The columns that must settle, for `converged`." ;
  param per "The key columns that pair a row with its earlier self, for `converged`." ;
  see-also fix solve ;
;

: join ( left:ext{relation} right:ext{relation} -- ext{relation} )
  "Combine two relations on the columns they share." doc
  "Relix: joins" category
  { left right } "join" relix:_node ;

META: join
  use-when "Two relations have columns with the same name and you want matching rows together." ;
  see-also join-using theta-join cross ;
;

: join-using ( left:ext{relation} right:ext{relation} kind:choice{inner|left|right|full}=inner columns:ext{relix-expr} -- ext{relation} )
  "Join on named columns, keeping all rows from one or both sides if you want." doc
  "Relix: joins" category
  { left right kind columns } "join-using" relix:_node ;

META: join-using
  use-when "You want to join on specific columns and keep unmatched rows." ;
  param kind "Which unmatched rows to keep." ;
  param columns "The columns to match on." ;
  see-also join left-join theta-join ;
;

: theta-join ( left:ext{relation} right:ext{relation} on:ext{relix-expr} -- ext{relation} )
  "Join on any condition." doc
  "Relix: joins" category
  { left right on } "theta-join" relix:_node ;

META: theta-join
  use-when "You need to match rows by something other than equal column names." ;
  param on "The condition that decides which rows match." ;
  see-also join left-join semi-join ;
;

: left-join ( left:ext{relation} right:ext{relation} on:ext{relix-expr} -- ext{relation} )
  "Keep every left row, with the matching right row if there is one." doc
  "Relix: joins" category
  { left right on } "left-join" relix:_node ;

META: left-join
  use-when "You want all rows on the left even when nothing matches on the right." ;
  param on "The condition that decides which rows match." ;
  see-also right-join join-using anti-join ;
;

: right-join ( left:ext{relation} right:ext{relation} on:ext{relix-expr} -- ext{relation} )
  "Keep every right row, with the matching left row if there is one." doc
  "Relix: joins" category
  { left right on } "right-join" relix:_node ;

META: right-join
  use-when "You want all rows on the right even when nothing matches on the left." ;
  param on "The condition that decides which rows match." ;
  see-also left-join full-join ;
;

: full-join ( left:ext{relation} right:ext{relation} on:ext{relix-expr} -- ext{relation} )
  "Keep every row from both sides, matched where possible." doc
  "Relix: joins" category
  { left right on } "full-join" relix:_node ;

META: full-join
  use-when "You want everything from both sides, even rows with no match." ;
  param on "The condition that decides which rows match." ;
  see-also left-join right-join outer-union ;
;

: semi-join ( left:ext{relation} right:ext{relation} on:ext{relix-expr} -- ext{relation} )
  "Keep the left rows that have a match on the right." doc
  "Relix: joins" category
  { left right on } "semi-join" relix:_node ;

META: semi-join
  use-when "You want rows that appear in another relation, without its columns." ;
  param on "The condition that decides which rows match." ;
  see-also anti-join theta-join ;
;

: anti-join ( left:ext{relation} right:ext{relation} on:ext{relix-expr} -- ext{relation} )
  "Keep the left rows that have no match on the right." doc
  "Relix: joins" category
  { left right on } "anti-join" relix:_node ;

META: anti-join
  use-when "You want rows that do not appear in another relation." ;
  param on "The condition that decides which rows match." ;
  see-also semi-join difference ;
;

: universal-semi-join ( left:ext{relation} right:ext{relation} on:ext{relix-expr} -- ext{relation} )
  "Keep the left rows for which every right row meets a condition." doc
  "Relix: joins" category
  { left right on } "universal-semi-join" relix:_node ;

META: universal-semi-join
  use-when "You want left rows that satisfy a test against all rows on the right." ;
  param on "The condition each right row must meet." ;
  see-also semi-join forall divide ;
;

: asof-join ( left:ext{relation} right:ext{relation} on:ext{relix-expr} inner:bool=false within:ext{relix-expr} ties:choice{first|last}=last -- ext{relation} )
  "Match each left row with the closest earlier right row in time." doc
  "Relix: joins" category
  { left right on inner within ties } "asof-join" relix:_node ;

META: asof-join
  use-when "You want the latest quote before each trade." ;
  param on "Equality keys plus one ordering test, such as `Trades.sym = Quotes.sym ∧ Trades.ts >= Quotes.ts`." ;
  param inner "Drop left rows that find no match." ;
  param within "The longest gap allowed, such as `DURATION 'PT1H'`." ;
  param ties "Which row to take when several are equally close." ;
  see-also interval-join left-join ;
;

: interval-join ( left:ext{relation} right:ext{relation} relation:choice{precedes|preceded_by|meets|met_by|overlaps|overlapped_by|starts|started_by|during|contains|finishes|finished_by|equals|intersects} left-start:str left-end:str right-start:str right-end:str -- ext{relation} )
  "Join rows whose time spans relate in a chosen way, such as overlapping." doc
  "Relix: joins" category
  { left right relation left-start left-end right-start right-end } "interval-join" relix:_node ;

META: interval-join
  use-when "You want stays that overlap bookings, or events that fall inside a window." ;
  param relation "How the left span relates to the right span." ;
  param left-start "The left column that holds the start." ;
  param left-end "The left column that holds the end." ;
  param right-start "The right column that holds the start." ;
  param right-end "The right column that holds the end." ;
  see-also asof-join theta-join ;
;

: lateral ( left:ext{relation} right:ext{relation} outer:bool=false -- ext{relation} )
  "For each left row, run a query that can read that row." doc
  "Relix: joins" category
  { left right outer } "lateral" relix:_node ;

META: lateral
  use-when "You want, for each customer, their top three orders." ;
  param outer "Keep left rows even when the right side returns nothing (`OUTER LATERAL`)." ;
  see-also left-join theta-join ;
;

: cross ( left:ext{relation} right:ext{relation} -- ext{relation} )
  "Pair every left row with every right row." doc
  "Relix: sets" category
  { left right } "cross" relix:_node ;

META: cross
  use-when "You want all combinations of two lists." ;
  see-also join union ;
;

: union ( left:ext{relation} right:ext{relation} -- ext{relation} )
  "Combine the rows of two relations, without duplicates." doc
  "Relix: sets" category
  { left right } "union" relix:_node ;

META: union
  use-when "You want everything from two lists, each row once." ;
  see-also union-all outer-union distinct ;
;

: union-all ( left:ext{relation} right:ext{relation} -- ext{relation} )
  "Combine the rows of two relations, keeping duplicates." doc
  "Relix: sets" category
  { left right } "union-all" relix:_node ;

META: union-all
  use-when "You want to stack two lists and keep every row." ;
  see-also union outer-union ;
;

: outer-union ( left:ext{relation} right:ext{relation} -- ext{relation} )
  "Combine two relations that have different columns, filling gaps with empty values." doc
  "Relix: sets" category
  { left right } "outer-union" relix:_node ;

META: outer-union
  use-when "You want to stack two lists whose columns only partly match." ;
  see-also union union-all ;
;

: difference ( left:ext{relation} right:ext{relation} -- ext{relation} )
  "Keep the rows of the first relation that are not in the second." doc
  "Relix: sets" category
  { left right } "difference" relix:_node ;

META: difference
  use-when "You want what is in one list but not the other." ;
  see-also anti-join symmetric-difference intersect ;
;

: intersect ( left:ext{relation} right:ext{relation} -- ext{relation} )
  "Keep the rows that appear in both relations." doc
  "Relix: sets" category
  { left right } "intersect" relix:_node ;

META: intersect
  use-when "You want what two lists have in common." ;
  see-also difference semi-join ;
;

: divide ( left:ext{relation} right:ext{relation} -- ext{relation} )
  "Keep the values of R that go with every row of S." doc
  "Relix: sets" category
  { left right } "divide" relix:_node ;

META: divide
  use-when "You want students who took every course, or suppliers who supply every part." ;
  see-also forall universal-semi-join ;
;

: symmetric-difference ( left:ext{relation} right:ext{relation} -- ext{relation} )
  "Keep the rows that are in one relation but not both." doc
  "Relix: sets" category
  { left right } "symmetric-difference" relix:_node ;

META: symmetric-difference
  use-when "You want to see what changed between two lists." ;
  see-also difference union ;
;

: compose ( left:ext{relation} right:ext{relation} -- ext{relation} )
  "Join two relations on their shared columns and drop those columns." doc
  "Relix: sets" category
  { left right } "compose" relix:_node ;

META: compose
  use-when "You want to chain two links, such as person to team and team to site." ;
  see-also join closure ;
;
