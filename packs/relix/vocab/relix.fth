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
  use-when "Your data is a tab of the run as CSV, TSV, JSON or NDJSON and needs no byte steps first." ;
  param tab "The name of the input tab, exactly as it is named in the run." ;
  param format "The format of the tab: csv, tsv, json or ndjson." ;
  param header "Read the first row as the column names. Used for CSV and TSV only." ;
  see-also from inline ;
;

: inline ( any table:ext{relix-expr} -- ext{relation} )
  "Build a relation from an inline table written in Relix syntax, such as a Markdown or CSV table. Used for small fixtures and for an example that must run on its own. The text is limited in length." doc
  "Relix: sources" category
  drop table relix:_inline ;

META: inline
  use-when "The rows are few and written in the pipeline itself, such as a fixture for a test or a small reference table." ;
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
  "Selection keeps only the rows that match a condition and throws the rest away. Think of it as the filter on a spreadsheet: \"show me only the rows where…\". The relation that comes out has exactly the same columns as the one that went in — just fewer rows." doc
  "Relix: rows" category
  { r cond } "select" relix:_node ;

META: select
  use-when "You want only the rows that meet a condition." ;
  param cond "A condition on each row, such as amount > 100." ;
  see-also project theta-join semi-join ;
;

: project ( r:ext{relation} columns:ext{relix-expr} -- ext{relation} )
  "Projection chooses which columns appear in the result, in what order, and lets you rename or compute new ones. It is the \"pick / rearrange / calculate columns\" operator — the SELECT list of SQL. The number of rows is unchanged; only the shape of each row changes." doc
  "Relix: columns" category
  { r columns } "project" relix:_node ;

META: project
  use-when "You want fewer columns, or a column worked out from others." ;
  param columns "Columns or expressions to keep. Write `expression → name` to name a computed column." ;
  see-also select rename distinct group ;
;

: rename ( r:ext{relation} spec:ext{relix-expr} -- ext{relation} )
  "Rename gives a relation — and optionally some or all of its columns — new names. It is most useful when you need to join a relation to itself, or when two relations have clashing column names and you want to tell them apart." doc
  "Relix: columns" category
  { r spec } "rename" relix:_node ;

META: rename
  use-when "A column has the wrong name, or two inputs use different names for the same thing." ;
  param spec "What to rename, such as `(old → new)`." ;
  see-also project join theta-join union ;
;

: group ( r:ext{relation} spec:ext{relix-expr} -- ext{relation} )
  "Group is how you summarise data: collapse many rows into one row per group and compute totals, averages, counts, minimums, maximums and more. It answers questions like \"total sales per region\" or \"how many orders did each customer place\". List the keys to group by first, then the aggregate calculations." doc
  "Relix: groups" category
  { r spec } "group" relix:_node ;

META: group
  use-when "You want totals, counts or averages per group." ;
  param spec "Grouping columns and aggregates, such as `region, SUM(amount) → total`." ;
  see-also top forall sort ;
;

: sort ( r:ext{relation} keys:ext{relix-expr} -- ext{relation} )
  "Sort orders the rows of a relation by one or more keys. Each sort key can go ascending (ASC, the default) or descending (DESC). When you sort by several keys, the first is the primary order, the next breaks ties, and so on — just like sorting a spreadsheet by multiple columns." doc
  "Relix: rows" category
  { r keys } "sort" relix:_node ;

META: sort
  use-when "You want the rows in a given order, or need an order for LIMIT or a window." ;
  param keys "Columns to sort by, each with ASC or DESC, such as `amount DESC`." ;
  see-also limit top group distinct ;
;

: limit ( r:ext{relation} count:int[0..] offset:int[0..]=0 ties:bool=false -- ext{relation} )
  "Limit restricts how many rows come out. The one-number form keeps the first N rows; the two-number form skips some rows first and then keeps the next batch — exactly what you need for paging through results a screenful at a time." doc
  "Relix: rows" category
  { r count offset ties } "limit" relix:_node ;

META: limit
  use-when "You want a page of rows or the first few rows." ;
  param count "How many rows to keep." ;
  param offset "How many rows to skip first." ;
  param ties "Also keep rows tied with the last one kept." ;
  see-also sort top sample sample-rows ;
;

: distinct ( r:ext{relation} -- ext{relation} )
  "Distinct removes duplicate rows, so each unique row appears exactly once. It is the de-duplication step you reach for after a projection or a join has produced repeated rows — for example, \"the list of distinct cities our customers live in\"." doc
  "Relix: rows" category
  { r } "distinct" relix:_node ;

META: distinct
  use-when "The same row appears more than once and you want it once." ;
  see-also project group union sort ;
;

: unnest ( r:ext{relation} column:str ordinality:str="" -- ext{relation} )
  "Unnest takes a column that holds an array and expands it into one row per element — flattening nested data back into flat rows. If an order row has a list of three items, unnesting the items column turns it into three rows, one per item. It is the inverse of COLLECT (which gathers values into an array)." doc
  "Relix: columns" category
  { r column ordinality } "unnest" relix:_node ;

META: unnest
  use-when "One row per element of a list held in a column" ;
  param column "The column that holds the list." ;
  param ordinality "Name for a new column with each item's position. Empty means none." ;
  see-also group ;
;

: why ( r:ext{relation} -- ext{relation} )
  "WHY **reifies a tuple's lineage provenance as ordinary data**: it emits every result tuple of its input unchanged, plus one added nested column, `provenance`, that records *which source rows produced that tuple and how they combined*. Provenance is thereby promoted from a terminal side-channel report (`relix provenance` JSON) to a first-class `relation → relation` operator, so the rest of the algebra — `σ`, `π`, `μ` — can slice lineage like any other column." doc
  "Relix: results" category
  { r } "why" relix:_node ;

META: why
  use-when "Which input rows produced each result row" ;
  see-also unnest project select ;
;

: forall ( r:ext{relation} keys:ext{relix-expr} cond:ext{relix-expr} -- ext{relation} )
  "For-all keeps a group only when EVERY row in that group satisfies the condition. It answers questions of the form \"which customers have ALL their orders completed?\" or \"which departments have every member active?\" — the cases SQL expresses awkwardly with NOT EXISTS (… NOT …). The result is just the grouping keys of the qualifying groups." doc
  "Relix: groups" category
  { r keys cond } "forall" relix:_node ;

META: forall
  use-when "Rows related to every one of something: students who took all the required courses" ;
  param keys "Columns that define the groups. Empty means the whole relation is one group." ;
  param cond "The condition every row of a group must meet." ;
  see-also semi-join universal-semi-join anti-join divide group ;
;

: closure ( r:ext{relation} from:str to:str reflexive:bool=false undirected:bool=false -- ext{relation} )
  "Closure follows a relationship over and over until it can go no further, giving you everything reachable. Over an edge relation like (parent, child) it computes all ancestor/descendant pairs; over (manager, report) it gives the full management chain; over (part, subpart) it gives a complete bill-of-materials explosion. CLOSURE gives pairs that are one or more hops apart; RCLOSURE also includes each node paired with itself. Two rows linked through a chain of pairs are a pair of the closure; read both ways, `CLOSURE a ↔ b (Edges)`, the chain may run in either direction." doc
  "Relix: graphs" category
  { r from to reflexive undirected } "closure" relix:_node ;

META: closure
  use-when "Every pair linked through a chain of any length: ancestors, descendants, everyone under a manager, everything reachable" ;
  param from "The column an edge starts at." ;
  param to "The column an edge ends at." ;
  param reflexive "Also pair every node with itself." ;
  param undirected "Read each edge both ways." ;
  see-also fix compose join ;
;

: cluster ( r:ext{relation} from:str to:str label:str -- ext{relation} )
  "CLUSTER finds the \"islands\" in a graph: it groups together every node that is connected — directly or through any chain of intermediate nodes — and stamps each node with the id of the island it belongs to. It is the operator behind fraud-ring detection, duplicate-account / entity resolution, and network isolation, where the question is *\"which of these things are tied together into one cluster?\"* — work that otherwise needs a hand-rolled recursive self-join." doc
  "Relix: graphs" category
  { r from to label } "cluster" relix:_node ;

META: cluster
  use-when "Group rows that are linked, directly or through others" ;
  param from "The column an edge starts at." ;
  param to "The column an edge ends at." ;
  param label "Name for the new group number column." ;
  see-also closure fix group ;
;

: path ( r:ext{relation} from:str to:str undirected:bool=false min-hops:int[1..]=1 max-hops:int[1..] depth:str -- ext{relation} )
  "PATH answers *\"what is reachable within N hops, and how far away is it?\"* over a directed graph. It is the bounded, distance-aware companion to CLOSURE: where CLOSURE returns every reachable pair with no notion of distance, PATH returns only the pairs connected by a path whose length falls inside an explicit hop window, and stamps each with its shortest hop distance. It is the operator behind \"accounts within N transfer hops of a flagged account\" (AML tracing), \"people within 3 introductions\" (networking), and \"components within K dependency levels\" (impact analysis) — work that otherwise needs a `WITH RECURSIVE` CTE plus a depth guard. Ask it how many levels below a node something sits, or what is reached in at most two steps: a hop is a step, or one level down a hierarchy." doc
  "Relix: graphs" category
  { r from to undirected min-hops max-hops depth } "path" relix:_node ;

META: path
  use-when "Routes between nodes: the shortest path, how many steps apart two nodes are, what is reachable within N steps" ;
  param from "The column an edge starts at." ;
  param to "The column an edge ends at." ;
  param undirected "Read each edge both ways." ;
  param min-hops "Fewest edges to count." ;
  param max-hops "Most edges to follow." ;
  param depth "Name for the new distance column." ;
  see-also closure cluster trace fix ;
;

: trace ( r:ext{relation} from:str to:str undirected:bool=false weight:str sense:choice{minimize|maximize} path:str -- ext{relation} )
  "TRACE finds the cheapest (or highest-score) path between every pair of reachable nodes in a directed weighted graph and returns the path itself as a first-class ordered array value. It answers the question *\"what is the optimal route between these two nodes, and exactly which nodes does it pass through?\"* — work that `CLOSURE`/`RCLOSURE` cannot do (they produce only reachability, not paths or costs)." doc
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
  see-also closure cluster fix ;
;

: sample ( r:ext{relation} probability:num[0..1] seed:str[/[0-9]*/]="" -- ext{relation} )
  "SAMPLE p keeps each row independently with the given probability (between 0 and 1). With `SAMPLE 0.1` each row has a 1-in-10 chance of being kept, so you get roughly 10% of the data — handy for quick exploration of a huge table without processing all of it. The exact number of rows varies run to run because it is random." doc
  "Relix: sampling and solving" category
  { r probability seed } "sample" relix:_node ;

META: sample
  use-when "A random sample of the rows" ;
  param probability "The chance of keeping each row, from 0 to 1." ;
  param seed "A number that makes the sample repeat. Leave empty for a different sample each time." ;
  see-also sample-rows limit ;
;

: sample-rows ( r:ext{relation} count:int[0..] seed:str[/[0-9]*/]="" -- ext{relation} )
  "SAMPLE n ROWS keeps exactly n rows chosen uniformly at random (or all rows when the relation has fewer than n). Unlike SAMPLE p, where the count varies, this gives you a precise sample size — the fixed-count version of \"give me 100 random rows\". Perfect for building a representative fixed-size sample for testing or preview." doc
  "Relix: sampling and solving" category
  { r count seed } "sample-rows" relix:_node ;

META: sample-rows
  use-when "A random sample of the rows" ;
  param count "How many rows to keep." ;
  param seed "A number that makes the sample repeat. Leave empty for a different sample each time." ;
  see-also sample limit ;
;

: shuffle ( r:ext{relation} seed:str[/[0-9]*/]="" -- ext{relation} )
  "SHUFFLE returns every row of its input exactly once, in a uniformly random order — a random permutation. It is the random-ordering sibling of SORT (τ): where sort imposes a deterministic key order, shuffle imposes a random one." doc
  "Relix: sampling and solving" category
  { r seed } "shuffle" relix:_node ;

META: shuffle
  use-when "You want the rows in random order." ;
  param seed "A number that makes the order repeat. Leave empty for a different order each time." ;
  see-also sort sample-rows limit ;
;

: roll ( r:ext{relation} weight:str="" seed:str[/[0-9]*/]="" -- ext{relation} )
  "ROLL turns a finite relation of \"faces\" into an **endless** stream of uniformly random draws **with replacement** — a die roll. Each row of the input is a face; each pull of the result rolls the die again and emits one face, chosen uniformly at random, forever. A six-row input is a six-sided die." doc
  "Relix: sampling and solving" category
  { r weight seed } "roll" relix:_node ;

META: roll
  use-when "You want an endless stream of random rows, optionally favouring some." ;
  param weight "A number per row that sets how likely it is to be drawn. Leave empty for equal chances." ;
  param seed "A number that makes the draw repeat. Leave empty for a different draw each time." ;
  see-also shuffle sample-rows limit ;
;

: solve ( r:ext{relation} equations:ext{relix-expr} per:str="" within:str[/[0-9.]*/]="" max-rounds:str[/[0-9]*/]="" start:str="" -- ext{relation} )
  "SOLVE fills in missing (NULL) values in an arithmetic equation, per row, by rearranging the formula. Give it an equation like `total = principal * rate` and for each row it figures out whichever single value is blank — if `total` is missing it multiplies, if `rate` is missing it divides. It is a spreadsheet-style goal-seek applied across every row at once." doc
  "Relix: sampling and solving" category
  { r equations per within max-rounds start } "solve" relix:_node ;

META: solve
  use-when "Values that satisfy a set of constraints: a puzzle, an assignment" ;
  param equations "One or more equations, such as `total = price * qty`." ;
  param per "Columns that split the rows into separate problems." ;
  param within "How close two rounds must be to stop. Above 0." ;
  param max-rounds "Most rounds to try." ;
  param start "Starting guesses, such as `side = 1`." ;
  see-also optimize project ;
;

: optimize ( r:ext{relation} spec:ext{relix-expr} -- ext{relation} )
  "OPTIMIZE solves an optimisation problem directly in a query. In its default mode it picks the best SUBSET of rows that maximises or minimises a total subject to limits — the classic \"knapsack\": choose items to maximise value while staying under a weight budget. In ALLOCATE mode it instead assigns each row a continuous weight (e.g. a portfolio allocation) to optimise a goal under constraints. Add PER to solve a separate problem for each group." doc
  "Relix: sampling and solving" category
  { r spec } "optimize" relix:_node ;

META: optimize
  use-when "The best choice or quantities under limits: maximise or minimise an objective" ;
  param spec "The goal and its limits: objective, `SUBJECT TO`, `PER`, `ALLOCATE`." ;
  see-also solve group top ;
;

: top ( r:ext{relation} count:int[0..] offset:int[0..]=0 ties:bool=false keys:ext{relix-expr} per:str="" -- ext{relation} )
  "TOP keeps the highest (or lowest) N rows within each group. It answers \"the 3 biggest orders for each customer\", \"the 5 most recent events per device\", \"the top earner in each department\" — the per-group ranking that SQL needs a window function for. You give the number to keep, how to rank (a sort spec), and the column(s) that define each group (PER)." doc
  "Relix: groups" category
  { r count offset ties keys per } "top" relix:_node ;

META: top
  use-when "The top N rows of each group: the latest per customer, the three biggest per category" ;
  param count "How many rows to keep." ;
  param offset "How many rows to skip first." ;
  param ties "Also keep rows tied with the last one kept." ;
  param keys "What makes a row better, such as `amount DESC`." ;
  param per "Columns that split the rows into groups. Empty means one group." ;
  see-also group sort limit ;
;

: cover ( r:ext{relation} strength:int[1..] exact:bool=false -- ext{relation} )
  "COVER picks a small subset of rows that still covers every combination of values up to a chosen \"strength\" — the technique behind all-pairs (pairwise) coverage. Whenever you face an exploding number of combinations but can only afford to try a few, COVER keeps just enough rows that every PAIR of values still appears together at least once. Think of a coatings lab that can run only a handful of expensive physical trials: rather than build all 3 × 3 × 3 = 27 combinations of substrate, curing temperature and coating, COVER 2 finds a far smaller set in which every pair of factor levels is still exercised at least once." doc
  "Relix: sampling and solving" category
  { r strength exact } "cover" relix:_node ;

META: cover
  use-when "The fewest combinations that still cover every pair of values" ;
  param strength "The size of the combinations to cover: 2 means every pair." ;
  param exact "Find the smallest possible set. Not available in the browser." ;
  see-also cross distinct sort difference ;
;

: downsample ( r:ext{relation} timestamp:str interval:str function:choice{avg|sum|min|max|count} per:str="" rows:str[/[0-9]*/]="" -- ext{relation} )
  "DOWNSAMPLE is the time-series aggregation operator. It groups rows into fixed-width time windows (buckets) and consolidates columns within each window using the chosen function. It answers questions like \"give me the average CPU per 5-minute window\" or \"total sales per hour, per region\"." doc
  "Relix: windows" category
  { r timestamp interval function per rows } "downsample" relix:_node ;

META: downsample
  use-when "One row per time bucket: per hour, per day, fewer points over a long series" ;
  param timestamp "The column that holds the time." ;
  param interval "The length of each interval, such as 5m, 1h, 1d or PT5M." ;
  param function "How to combine the readings in an interval." ;
  param per "Columns that split the rows into separate series." ;
  param rows "Most rows to keep (`FOR n ROWS`)." ;
  see-also group sort limit ;
;

: rolling ( r:ext{relation} aggregate:ext{relix-expr} frame:ext{relix-expr} sort:str="" per:str="" as:str -- ext{relation} )
  "A window computes a per-row value over a group of neighbouring rows and **adds it as a new column without collapsing or filtering any rows**. It is the composable, algebraic form of SQL's `OVER (PARTITION BY … ORDER BY … ROWS …)` clause — the tool for moving averages, running totals, and other \"value computed over an ordered window\" questions." doc
  "Relix: windows" category
  { r aggregate frame sort per as } "rolling" relix:_node ;

META: rolling
  use-when "Running totals, cumulative sums, moving averages over an ordered sequence" ;
  param aggregate "What to compute, such as `AVG(price)`." ;
  param frame "Which rows to include: `3 ROWS`, `ALL ROWS`, `PARTITION` or `ROWS BETWEEN a AND b`." ;
  param sort "The order of the rows. May be empty when the frame is the whole group." ;
  param per "Columns that split the rows into groups." ;
  param as "Name for the new column." ;
  see-also group sort top window ;
;

: window ( r:ext{relation} function:ext{relix-expr} frame:str="" sort:ext{relix-expr} per:str="" as:str -- ext{relation} )
  "An offset window reads a value from **another row** within the same ordered partition and **adds it as a new column without collapsing or filtering any rows**. The five functions differ only in which row they read:" doc
  "Relix: windows" category
  { r function frame sort per as } "window" relix:_node ;

META: window
  use-when "A value from another row of the same group: the previous or next row, the first or last in order" ;
  param function "The window function, such as `RANK()`, `LAG(price, 1)` or `NTILE(4)`." ;
  param frame "Which rows to read, for FIRST_VALUE, LAST_VALUE and NTH_VALUE only." ;
  param sort "The order of the rows." ;
  param per "Columns that split the rows into groups." ;
  param as "Name for the new column." ;
  see-also rolling sort group top ;
;

: sessionize ( r:ext{relation} order:str gap:ext{relix-expr} per:str="" as:str -- ext{relation} )
  "SESSIONIZE solves the famous \"gap-and-island\" / sessionization problem: it walks an ordered stream and splits it into **sessions** wherever there is an idle gap. It is the operator behind \"group these clicks into browsing sessions\", \"collapse these sensor pings into bursts of activity\", and \"find runs of consecutive events\" — work that in SQL is a multi-CTE `LAG`/running-sum incantation. Every input row is kept; SESSIONIZE only *adds* a session-id column, so it composes cleanly with the rest of your query." doc
  "Relix: windows" category
  { r order gap per as } "sessionize" relix:_node ;

META: sessionize
  use-when "Split each group's ordered rows into sessions wherever the gap between two rows exceeds a limit: gaps and islands" ;
  param order "The column that holds the time." ;
  param gap "How long a pause starts a new session, such as `DURATION 'PT30M'`." ;
  param per "Columns that split the rows, such as the user." ;
  param as "Name for the new session number column." ;
  see-also window downsample group ;
;

: pivot ( r:ext{relation} value:str by:str per:str="" -- ext{relation} )
  "PIVOT rotates rows into columns: it groups the input by the optional PER keys (or treats the whole relation as one group when PER is absent), then turns each distinct value of keyColumn into a new output column whose cell is taken from valueColumn for the matching row. When a group has no row for a particular key value the cell is NULL." doc
  "Relix: columns" category
  { r value by per } "pivot" relix:_node ;

META: pivot
  use-when "Turn the values of a column into columns of their own" ;
  param value "The column whose values fill the new columns." ;
  param by "The column whose values become the new column names." ;
  param per "Columns that identify each output row." ;
  see-also unpivot group unnest ;
;

: unpivot ( r:ext{relation} columns:ext{relix-expr} name:str value:str -- ext{relation} )
  "UNPIVOT folds a set of named columns into rows: for each input row it emits one output row per listed column. The output contains all the non-listed input columns unchanged, plus two new columns: one for the source column name (a STRING) and one for the cell value (ANY)." doc
  "Relix: columns" category
  { r columns name value } "unpivot" relix:_node ;

META: unpivot
  use-when "You have a column per quarter or month and want one row for each." ;
  param columns "The columns to turn into rows." ;
  param name "Name for the new column that holds the old column names." ;
  param value "Name for the new column that holds the values." ;
  see-also pivot ;
;

: tree ( r:ext{relation} key:str parent:str order:str="" children:str -- ext{relation} )
  "TREE folds a self-referential **adjacency relation** into a **forest of nested documents**: one output row per *root*, each carrying its whole subtree in an added nested array column. It is the recursive generalisation of COLLECT — where COLLECT (NEST) gathers a single level of children into an array, TREE follows the `key → parentKey` edge to fixpoint and assembles an unbounded-depth tree in one pass." doc
  "Relix: groups" category
  { r key parent order children } "tree" relix:_node ;

META: tree
  use-when "A hierarchy as nested documents, each item with its children inside it" ;
  param key "The column that identifies a row." ;
  param parent "The column that holds the parent's key." ;
  param order "How to order the children." ;
  param children "Name for the new column that holds the children." ;
  see-also unnest ;
;

: fix ( base:ext{relation} step:ext{relation} name:str -- ext{relation} )
  "FIX is the general recursive query operator — the equivalent of SQL's WITH RECURSIVE or a single Datalog rule. You give it a starting relation (the base) and a rule that derives more rows from what it has so far (the step), and it repeats the rule until nothing new appears. Use it for graph reachability, hierarchy traversal, parts explosions, and any \"keep expanding until done\" computation that a plain join can't express." doc
  "Relix: recursion" category
  { base step name } "fix" relix:_node ;

META: fix
  use-when "A recursion the two above do not fit, built up until nothing new appears" ;
  param name "The name the step uses to read its own result." ;
  see-also closure iterate compose join union ;
;

: iterate ( base:ext{relation} step:ext{relation} name:str rounds:str[/[0-9]*/]="" until:choice{rounds|stable|converged}=rounds max:str[/[0-9]*/]="" within:str[/[0-9.]*/]="" columns:str="" per:str="" -- ext{relation} )
  "ITERATE repeats a computation, each round starting from what the previous round produced. You give it a starting relation (the base) and a rule for turning one round into the next (the step), and say when to stop: after a fixed number of rounds, when a round changes nothing, or when the numbers it computes stop moving." doc
  "Relix: recursion" category
  { base step name rounds until max within columns per } "iterate" relix:_node ;

META: iterate
  use-when "Repeat a computation until it settles: PageRank, a state machine, a value that converges" ;
  param name "The name the step uses to read its own result." ;
  param rounds "How many rounds to run, when `until` is `rounds`." ;
  param until "When to stop: after a set number of rounds, when nothing changes, or when values settle." ;
  param max "The most rounds allowed, for `stable` and `converged`." ;
  param within "How far a value may move and still count as settled." ;
  param columns "The columns that must settle, for `converged`." ;
  param per "The key columns that pair a row with its earlier self, for `converged`." ;
  see-also fix closure path left-join group ;
;

: join ( left:ext{relation} right:ext{relation} -- ext{relation} )
  "A natural join stitches two relations together by matching rows that agree on every column they share by name. If Users and Orders both have a `user_id` column, `Users ⋈ Orders` pairs each user with their orders automatically — no condition needed. The shared column appears once in the result." doc
  "Relix: joins" category
  { left right } "join" relix:_node ;

META: join
  use-when "Two relations have columns with the same name and you want matching rows together." ;
  see-also join-using theta-join left-join semi-join compose rename ;
;

: join-using ( left:ext{relation} right:ext{relation} kind:choice{inner|left|right|full}=inner columns:ext{relix-expr} -- ext{relation} )
  "A USING join joins two relations on the columns you name, which both of them have. Each named column appears once in the result, first, and every other column of both sides follows. It is the natural join with a say in which columns it matches on: where two tables both have a `city`, a natural join would insist the cities agree, and `USING (customer_id)` matches on the customer alone." doc
  "Relix: joins" category
  { left right kind columns } "join-using" relix:_node ;

META: join-using
  use-when "You want to join on specific columns and keep unmatched rows." ;
  param kind "Which unmatched rows to keep." ;
  param columns "The columns to match on." ;
  see-also join left-join right-join full-join theta-join ;
;

: theta-join ( left:ext{relation} right:ext{relation} on:ext{relix-expr} -- ext{relation} )
  "A theta join combines two relations using an explicit condition that you write out — most often \"this column equals that column\", but it can be any comparison. Use it when the matching columns have different names, or when matching is not a simple equality (e.g. a price within a range). Unlike a natural join it never guesses; you state exactly how the two sides line up." doc
  "Relix: joins" category
  { left right on } "theta-join" relix:_node ;

META: theta-join
  use-when "You need to match rows by something other than equal column names." ;
  param on "The condition that decides which rows match." ;
  see-also join left-join right-join full-join asof-join ;
;

: left-join ( left:ext{relation} right:ext{relation} on:ext{relix-expr} -- ext{relation} )
  "A left outer join keeps every row from the left relation, attaching matching rows from the right where they exist and filling the right-hand columns with NULL where they don't. It answers \"list all customers, with their orders if they have any\" — including customers who have placed no orders at all." doc
  "Relix: joins" category
  { left right on } "left-join" relix:_node ;

META: left-join
  use-when "You want all rows on the left even when nothing matches on the right." ;
  param on "The condition that decides which rows match." ;
  see-also right-join full-join theta-join anti-join ;
;

: right-join ( left:ext{relation} right:ext{relation} on:ext{relix-expr} -- ext{relation} )
  "A right outer join keeps every row from the right relation, attaching matching rows from the left where they exist and filling the left-hand columns with NULL where they don't. It is the mirror image of a left outer join — use whichever reads more naturally for the relation you want to preserve in full." doc
  "Relix: joins" category
  { left right on } "right-join" relix:_node ;

META: right-join
  use-when "You want all rows on the right even when nothing matches on the left." ;
  param on "The condition that decides which rows match." ;
  see-also left-join full-join theta-join ;
;

: full-join ( left:ext{relation} right:ext{relation} on:ext{relix-expr} -- ext{relation} )
  "A full outer join keeps every row from BOTH relations: matched rows are paired, and any row without a partner on the other side is kept with the other side's columns filled with NULL. It is the join to use when you want a complete picture that loses nothing — for example, reconciling two lists to see what is in each, in both, or in only one: the devices that appear in only one of the two tables, in either table, or in both tables." doc
  "Relix: joins" category
  { left right on } "full-join" relix:_node ;

META: full-join
  use-when "Keep the rows of both sides, matched or not" ;
  param on "The condition that decides which rows match." ;
  see-also left-join right-join symmetric-difference ;
;

: semi-join ( left:ext{relation} right:ext{relation} on:ext{relix-expr} -- ext{relation} )
  "A semi join keeps rows from the left relation that HAVE a match on the right — but it does not bring any of the right relation's columns along. It answers \"which customers have placed at least one order?\" without duplicating a customer once per order. The result is a filtered version of the left relation, same columns, no fan-out." doc
  "Relix: joins" category
  { left right on } "semi-join" relix:_node ;

META: semi-join
  use-when "Keep the rows that have a match in another relation" ;
  param on "The condition that decides which rows match." ;
  see-also anti-join universal-semi-join theta-join join forall distinct ;
;

: anti-join ( left:ext{relation} right:ext{relation} on:ext{relix-expr} -- ext{relation} )
  "An anti join keeps rows from the left relation that have NO match on the right. It is the direct way to ask \"which customers have never placed an order?\" or \"which products have never sold?\" — the things that are missing. The result has the left relation's columns and only its unmatched rows." doc
  "Relix: joins" category
  { left right on } "anti-join" relix:_node ;

META: anti-join
  use-when "You want rows that do not appear in another relation." ;
  param on "The condition that decides which rows match." ;
  see-also semi-join left-join difference ;
;

: universal-semi-join ( left:ext{relation} right:ext{relation} on:ext{relix-expr} -- ext{relation} )
  "A universal semi join keeps a row from the left relation only when EVERY row of the right relation matches it. It answers \"which products are cheap enough for every department's budget?\" or \"which candidates meet every requirement?\" — a question SQL writes as a double negative, `NOT EXISTS (… WHERE NOT …)`." doc
  "Relix: joins" category
  { left right on } "universal-semi-join" relix:_node ;

META: universal-semi-join
  use-when "Keep the rows that match *every* row of another relation: the products affordable within every department's budget" ;
  param on "The condition each right row must meet." ;
  see-also semi-join anti-join forall ;
;

: asof-join ( left:ext{relation} right:ext{relation} on:ext{relix-expr} inner:bool=false within:str="" ties:choice{first|last}=last -- ext{relation} )
  "An AS-OF join matches each left row to the single nearest right row in time rather than to an exact match. It answers the classic time-series question \"for each trade, what was the most recent quote at-or-before it?\" — pairing each event with the latest (or earliest) related record. It is the relational form of kdb's AS-OF / \"by\" join." doc
  "Relix: joins" category
  { left right on inner within ties } "asof-join" relix:_node ;

META: asof-join
  use-when "Match each row to the nearest earlier row in time: the price in force when an order was placed" ;
  param on "Equality keys plus one ordering test, such as `Trades.sym = Quotes.sym ∧ Trades.ts >= Quotes.ts`." ;
  param inner "Drop left rows that find no match." ;
  param within "The longest gap allowed, such as `DURATION 'PT1H'`." ;
  param ties "Which row to take when several are equally close." ;
  see-also interval-join theta-join top sort ;
;

: interval-join ( left:ext{relation} right:ext{relation} relation:choice{precedes|preceded_by|meets|met_by|overlaps|overlapped_by|starts|started_by|during|contains|finishes|finished_by|equals|intersects} left-start:str left-end:str right-start:str right-end:str -- ext{relation} )
  "An interval join matches two relations where each row carries a temporal (or numeric) interval `[start, end)` and the two intervals satisfy a named geometric relationship. Rather than writing a multi-condition theta join, you state the relationship by name — one of Allen's thirteen interval relations (`OVERLAPS`, `DURING`, `CONTAINS`, `MEETS`, `PRECEDES`, `STARTS`, `FINISHES`, `EQUALS`, and their converses) or the symmetric convenience `INTERSECTS` — and Relix applies the right predicate for you." doc
  "Relix: joins" category
  { left right relation left-start left-end right-start right-end } "interval-join" relix:_node ;

META: interval-join
  use-when "Rows whose time ranges overlap, or one inside another" ;
  param relation "How the left span relates to the right span." ;
  param left-start "The left column that holds the start." ;
  param left-end "The left column that holds the end." ;
  param right-start "The right column that holds the start." ;
  param right-end "The right column that holds the end." ;
  see-also asof-join theta-join select ;
;

: lateral ( left:ext{relation} right:ext{relation} outer:bool=false -- ext{relation} )
  "A LATERAL join invokes a table-valued function (TVF) once per row of the left relation, with arguments that may reference columns from that row. The output is the left row concatenated with every row the TVF returns for it. A left row that matches no TVF rows simply produces no output rows (inner-join semantics)." doc
  "Relix: joins" category
  { left right outer } "lateral" relix:_node ;

META: lateral
  use-when "You want, for each customer, their top three orders." ;
  param outer "Keep left rows even when the right side returns nothing (`OUTER LATERAL`)." ;
  see-also join theta-join semi-join ;
;

: cross ( left:ext{relation} right:ext{relation} -- ext{relation} )
  "A cross product pairs every row of the left relation with every row of the right — all possible combinations. With 4 colours and 3 sizes you get 12 colour/size pairs. It is how you generate combinations from scratch, and it is the raw material a join is built from (a join is a cross product followed by a filter)." doc
  "Relix: sets" category
  { left right } "cross" relix:_node ;

META: cross
  use-when "You want all combinations of two lists." ;
  see-also theta-join join cover ;
;

: union ( left:ext{relation} right:ext{relation} -- ext{relation} )
  "Union stacks two relations on top of each other into one, and removes duplicate rows. Both relations must have the same shape (same columns). Use it to combine records from two sources into a single list — for example active and archived customers — without listing anyone twice." doc
  "Relix: sets" category
  { left right } "union" relix:_node ;

META: union
  use-when "You want everything from two lists, each row once." ;
  see-also union-all intersect difference symmetric-difference distinct ;
;

: union-all ( left:ext{relation} right:ext{relation} -- ext{relation} )
  "Union all stacks two relations into one and KEEPS every row, including duplicates. It is the right choice when you are concatenating data that is already distinct (e.g. monthly partitions) and you do not want to pay for de-duplication, or when duplicate counts actually matter." doc
  "Relix: sets" category
  { left right } "union-all" relix:_node ;

META: union-all
  use-when "Put two relations' rows together, keeping the repeats" ;
  see-also union distinct difference ;
;

: outer-union ( left:ext{relation} right:ext{relation} -- ext{relation} )
  "Outer-union merges two relations that need **not** have the same columns. Columns that appear in both inputs are lined up by name; a column that appears in only one input is filled with NULL for the rows that came from the other input. Duplicate result rows are removed. Use it to stack records from differently-shaped sources into one table — exactly the situation a plain UNION rejects." doc
  "Relix: sets" category
  { left right } "outer-union" relix:_node ;

META: outer-union
  use-when "You want to stack two lists whose columns only partly match." ;
  see-also union union-all intersect difference distinct ;
;

: difference ( left:ext{relation} right:ext{relation} -- ext{relation} )
  "Difference keeps the rows that are in the first relation but NOT in the second. It is the \"what's left after removing these\" operator — for example all customers minus those who ordered gives customers who never ordered. Both relations must have the same number of columns, with compatible types position by position; what the columns are called need not match." doc
  "Relix: sets" category
  { left right } "difference" relix:_node ;

META: difference
  use-when "You want what is in one list but not the other." ;
  see-also anti-join union intersect symmetric-difference ;
;

: intersect ( left:ext{relation} right:ext{relation} -- ext{relation} )
  "Intersection keeps only the rows that appear in BOTH relations. It answers \"what do these two lists have in common\" — for example customers who are both premium and active. Both relations must have the same number of columns, with compatible types position by position; what the columns are called need not match." doc
  "Relix: sets" category
  { left right } "intersect" relix:_node ;

META: intersect
  use-when "You want what two lists have in common." ;
  see-also union difference semi-join ;
;

: divide ( left:ext{relation} right:ext{relation} -- ext{relation} )
  "Division answers \"which X are related to ALL of the Y?\" — the textbook example being \"which students are enrolled in every required course?\" or \"which suppliers can supply all the parts we need?\". You divide a relation of pairs (student, course) by a relation of the required courses, and you get back the students that cover the entire set." doc
  "Relix: sets" category
  { left right } "divide" relix:_node ;

META: divide
  use-when "Rows related to every one of something: students who took all the required courses" ;
  see-also forall semi-join group ;
;

: symmetric-difference ( left:ext{relation} right:ext{relation} -- ext{relation} )
  "Symmetric difference keeps the rows that are in exactly one of the two relations — in the first or the second, but not in both. It is the natural \"what's different between these two lists\" operator, ideal for reconciling two snapshots and surfacing only the discrepancies." doc
  "Relix: sets" category
  { left right } "symmetric-difference" relix:_node ;

META: symmetric-difference
  use-when "Rows in one of two relations but not both" ;
  see-also difference union full-join ;
;

: compose ( left:ext{relation} right:ext{relation} -- ext{relation} )
  "Composition joins two relations on the columns they share and then DROPS those shared columns, keeping only the outer ends. The classic use is chaining relationships: if `Manages(manager, employee)` says who manages whom, composing it with itself links each manager to the people their reports manage — a \"manager → grand-report\" relation, with the middle person removed." doc
  "Relix: sets" category
  { left right } "compose" relix:_node ;

META: compose
  use-when "You want to chain two links, such as person to team and team to site." ;
  see-also join closure fix project ;
;
