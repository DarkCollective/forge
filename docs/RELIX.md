# The Relix pack: specification (pack, value mapping, operator table)

Status: draft v1, **approved at Gate T1 on 2026-11-23**, and **built as of 2026-12-06**: the work packages of §15 are done except R1a and R1b (the engine build, which lives in `relix-web` and has no Done note here; its output is the engine that R13 loads), R6 (done as RL2 to RL7 of RELIX-LANES.md), R12 (dropped) and the JVM bridge (J1 to J4, not started). The text below describes what was built. Where the build settled a question or differed from the first draft, the text says so, and §15 keeps the Done note of each package. Questions that the build raised for the owner are RQ9 to RQ11 in §14. The owner accepted every recommended answer in §14 (RQ1 to RQ8 and TOOLKIT Q1, Q2, Q3, Q5, Q6 and Q11), so the pack is specified as written here. Implementation is by the work packages of §15. The pipeline-format details are normative in [RECIPES-1.2.md](RECIPES-1.2.md), and the editor design is in [RELIX-LANES.md](RELIX-LANES.md). It builds on [TOOLKIT.md](TOOLKIT.md) (§1 goals, §2.6 Relix facts, §3 decisions T1 to T22, §4 to §8, §12 one implementation per capability, §13 work packages, §14 open questions), the Gate T0 results [r0-relix-in-browser.md](research/r0-relix-in-browser.md) and [x0-ext-values.md](research/x0-ext-values.md), [RELIX-LANES.md](RELIX-LANES.md) (binary operators in the pipeline pane), [RECIPES-1.2.md](RECIPES-1.2.md) (the pipeline format v1.2: slots, named inputs, conversions), [RECIPES.md](RECIPES.md) (§2 catalogue, §8 run limits and cancellation, §9 op vectors) and [LANGUAGE.md](LANGUAGE.md) (`META:`, parameter types, errors). Relix facts come from the `relix-core` source tree at commit `1758be6` (1.0.0-rc13), read-only, and from the R0 spike code in `DarkCollective/relix-web`. This is work package SP6 of TOOLKIT §13.3. **Amended at Gate T1 on 2026-11-24** to match the other approved specifications: a nested NULL maps to `ext{null}` (§5.1, §5.2, §5.4; LANGUAGE-0.3.md §7), the generated vocabulary file is `vocab/relix.fth` (§4.8, PACKS.md PQ15), the manifest and the worker hook of R13 are PACKS.md §2.5 and §4.5, and the table export words are `table:to-csv` and `table:to-json`.

> **Packages are frozen.** `packages/*` hold frozen Phase 1 to 2 contracts (CLAUDE.md). This document asks for changes to them (the `ext` tag, the worker protocol, the pipeline format, the catalogue). The owner approved the version bump at Gate T1 (2026-11-23), so those changes may now start, by their work packages. Where a change belongs to another specification (SP1 to SP5), this document names it and does not define it. In particular, **the pipeline JSON for slots is SP2's** (`docs/RECIPES-1.2.md`, v1.2 with `"forge": 1`), and this document does not define it.

> **Estimates are marked.** Every figure that comes from a file is cited. A figure that is a proposal or an estimate says so. Work package sizes are relative (S, M, L). There are no calendar dates in the work package plan.

> **Notation.** In stack effects, `relation`, `table` and `expr` stand for `ext{relation}`, `ext{table}` and `ext{relix-expr}` (X0 §3.3). "The engine" is `relix-core` compiled as `relix-web` (§1.3). "The reference" is `docs/reference` in `relix-core`.

## Contents

1. Scope and architecture
2. Value kinds: `table`, `relation`, `relix-expr`
3. The `relix:` vocabulary
4. The operator table
5. The value mapping
6. FL from Relix: the `fl` function library
7. Errors
8. Limits and cancellation
9. "View as Relix" and import
10. Help text
11. Security
12. Testing
13. Decisions
14. Questions, decided
15. Work packages
16. Changes needed in other documents

---

## 1. Scope and architecture

### 1.1 What the pack is

The `relix` pack is a first-party Forge pack (TOOLKIT §5, T7). It adds:

- the extension value kinds `relation` and `relix-expr` (the kind `table` is core, T21);
- a vocabulary `relix` of FL words that build, inspect and run relational queries;
- the Relix engine, compiled to JavaScript and loaded lazily in the run Worker;
- the `fl` function library, which lets Relix queries call Forge ops (§6);
- viewers and parameter helpers for its kinds.

The core op `input:tab` (§3.2.1) reads a tab as bytes. It is **not** part of the pack, so it works when the pack is off.

It has three faces of one thing (TOOLKIT §8): value-level words (this document, §3), pipeline steps and nested lanes (RELIX-LANES and SP2), and the engine (§1.3).

### 1.2 Architecture

```
  recipe steps / FL console
        |   relix: words build values (lazily, no engine work)
        v
  +--------------------+      +-----------------------------+
  | ext{relation}      |      | ext{relix-expr}             |
  | tree of nodes,     |<-----| text of one clause,         |
  | leaves are tables  |      | syntax-checked by the engine|
  +---------+----------+      +-----------------------------+
            | terminal word, or implicit run (§2.4)
            v
  +-----------------------------------------------------------+
  | session (TypeScript, in the bake Worker)                  |
  |  print Relix text -> register tables -> engine call       |
  |  FL batch loop: discover, batch, replay (§6.5)            |
  |  result -> ext{table}                                     |
  +-------------------------+---------------------------------+
                            | synchronous calls, no eval
  +-------------------------v---------------------------------+
  | relix-web chunk (TeaVM JavaScript, lazy ES module)        |
  |  parse -> analyse -> optimise -> plan -> execute          |
  |  in-memory sources, fl library (cache-backed), poll hook  |
  +-----------------------------------------------------------+
```

The engine and the FL VM never call each other while a query runs. The session calls the engine, reads what FL values are missing, runs one FL batch, and calls the engine again (§6.5). This is how a synchronous engine works with an asynchronous VM (T14).

### 1.3 The engine build (T9 to T15)

| Item | Fact | Source |
|---|---|---|
| Compiler | TeaVM 0.17.0, JavaScript backend. The Wasm GC backend is a later optimisation (T15) because TeaVM's Wasm runtime uses `new Function`, which Forge's CSP forbids. | T9, T15; R0 §8 |
| Assembly | Engine modules `ast value symbol function lang-ast events json provenance solver semantic cost plan optimizer processor parser lang function-builtin`. Left out: `relix-embed`, `relix-connectors-std`, `relix-solver-ojalgo`, `relix-mongo-connector`, `relix-dist`, `relix-docs`. | R0 §3 |
| Patch set | Five engine patches (0001 to 0005) and the optional cancellation patch 0006, kept as a series in `relix-web` and upstreamed after the Relix 1.0 freeze. Five class-library supplements (`StringJoiner`, `HexFormat`, `Spliterators.AbstractSpliterator`, `MessageDigest`, and a corrected `TSimpleStreamSpliterator`). | T10; R0 §4 |
| Size and speed | 6.15 MB raw, 1.33 MB gzip. Cold start 1.07 s (load 0.50 s, first query 0.57 s). A 10,000-row join 0.23 s. All measured on one machine with one browser (Chromium). | R0 §2, §7 |
| Thresholds | At least 95% of examples identical, at most 3 MB gzip, cold start at most 2 s, a 10,000-row join or group at most 1 s. | T12 |
| Browser limits | No locale collation (`COLLATE 'en-US'`). Seeded random draws differ in places (§1.4). `OPTIMIZE` and `COVER EXACT` are out. | T11, T13 |
| Callbacks | Synchronous only, with batching. The asynchronous build (+51% gzip) is rejected. | T14 |
| Repository | `relix-web` is its own repository, `DarkCollective/relix-web` (private). It consumes the published engine, so the 1.0 freeze is respected. | T16 |

### 1.4 What the browser build does not do

- **No connectors.** No HTTP, database, file or Mongo sources (TOOLKIT T3). The generated scripts contain only in-memory sources (§3.2).
- **No `OPTIMIZE`, no `COVER EXACT`.** Both need the ojAlgo solver (T13). `SOLVE`, `ROLL`, `SHUFFLE` and greedy `COVER` run.
- **No locale collation.** `COLLATE 'en-US'` is refused. `BINARY` and `NOCASE` stay (R0 §4, patch 0001).
- **Seeded random.** The engine seeds `java.util.Random` in `ROLL`, `SHUFFLE`, `SAMPLE p` and `SAMPLE n ROWS` (`SolverExecutor`, `executeBernoulli`, `executeReservoir`, `executeRoll`, shuffle). SP6 ran 20-row probes with fixed seeds on the spike's JVM reference and its TeaVM build. `SAMPLE 0.5 SEED 42`, `SAMPLE 5 ROWS SEED 42` and `ROLL BY id SEED 7` gave the same rows. **`SHUFFLE SEED 42` and uniform `ROLL SEED 42` gave different rows.** This is a smoke test, not coverage. T11 names `ROLL` and `SHUFFLE`; the probes support that, and show that the difference is in `nextInt(bound)` and `Collections.shuffle`, not in `nextDouble`. The conformance suite (§12) records the exact list.
- **Engine version string.** The version shows "unknown" unless the shim passes it (R0 §5). The shim passes it.

### 1.5 Loading

The chunk is a hashed, same-origin file loaded only when a run needs a `relix:` word (dependency-closure loading, TOOLKIT P3). The app's run Worker is an ES module Worker (`apps/web/vite.config.ts` sets `worker.format = "es"`), where `importScripts` does not exist. R0 loaded the chunk in a classic Worker. So the `relix-web` build wraps the TeaVM output as an ES module and the pack loads it with a dynamic `import()`. This needs `script-src 'self'` only. The size goes into the pack's manifest budget and `npm run size` (TOOLKIT §5.2).

---

## 2. Value kinds: `table`, `relation`, `relix-expr`

All three are `ext` kinds (TOOLKIT §6; X0 §3). `table` belongs to core (T21). `relation` and `relix-expr` belong to the pack. The kind registry is process-wide and idempotent (T18). The pack claims `relation` and `relix-expr`, and the manifest refuses a second pack that claims either (P1). It also refuses any pack that claims a core kind name: `table`, `null` or `array` (PACKS.md §2.4, `kind-reserved`).

### 2.1 `ext{table}`

Defined by X0 §4 and D2 (T21). This document relies on:

- columnar storage, typed columns `str`, `num`, `int`, `bool`, and an explicit null mask;
- a faithful text form that tells null from empty (X0 R10);
- an honest, O(1), conservative `sizeOf` (X0 R8).

This document asks D2 for two additions (§16):

1. **`origin` annotation.** An optional opaque string on each column, set by the producer. The Relix pack writes the Relix scalar type name (`NUMBER`, `STRING`, `BOOLEAN`, `DATE`, `TIME`, `TIMESTAMP`, `TIMESTAMPTZ`, `DURATION`, `STRUCT`, `ARRAY`, `ANY`). Core ignores it, copies it through table words that keep a column, and drops it when the column is recomputed. The text form carries it.
2. **A `json` column kind.** A column whose cells are canonical JSON text (a `str` column with a flag). The viewer shows compact JSON. `table:to-json` embeds the value, not a string. Relix struct and array cells land here (§5.3). The alternative is a nested column layout, which D2 does not have and this document does not want.

### 2.2 `ext{relation}`

A `relation` is a lazy relational expression. Building one does no engine work. (TOOLKIT §8.1; ADR-0027, "a Relation is a value".)

| Aspect | Specification |
|---|---|
| Payload | An immutable tree. A node is `{ id, op, params, children, origin }`. `op` is a row of the operator table (§4) or a leaf kind. `params` holds each parameter as typed values (`relix-expr` payloads, ints, strings). `origin` is the pipeline step path (or FL source position) that built the node, used for error attribution (§7.3). |
| Leaf kinds | `table` (a `table` payload and a Relix name), `tab` (a named input tab, resolved at run, X5), `text` (a parsed Relix expression, §3.6), `inline` (inline table text), `generator`, `unit`, `empty`, `recur` (the FIX/ITERATE accumulator). |
| Sharing | A node object that appears more than once in a tree is a shared subexpression. It prints once as a view (`V1 := { ... };`) and is referenced by name. The engine's `SharedSubexpressions` planner shares it. |
| Text form (`toText`) | The Relix text of the expression, in keyword spelling, with table leaves shown by name and no data. Cut to the caller's `max` with `...`. |
| `fromText` | Parses a Relix expression. Free relation names become `tab` leaves. This is a syntax check by the engine, so it is available once the chunk is loaded; before that, `fromText` accepts any non-empty text and defers (§2.3 describes the same two tiers). |
| Equality | Structural: same `op`, equal `params`, equal children. Table leaves compare by identity of the payload, to keep the check cheap. |
| `sizeOf` | O(1), cached when a node is built: `16 + 2 * (total parameter text) + 48 * (node count) + sum of sizeOf(leaf tables)`. A table that appears in two leaves is charged twice. That is a conservative upper bound (X0 R8, T19). The 48 bytes a node are an estimate; R3 measures them. |
| Viewer | The text form, one line of `columns` when `relix:schema` has run, and the node count. It does not run the query. |
| Limits | At most 4,096 nodes and 1 MiB of parameter text in one relation (proposal). `E_LIMIT_VALUE` past that. |

### 2.3 `ext{relix-expr}`

A `relix-expr` holds the text of one clause of an operator: a condition, a projection list, sort keys, and so on. It is a parameter kind (X0 §6; TOOLKIT §8.2).

| Aspect | Specification |
|---|---|
| Payload | `{ text }`. The text is one clause, with no statement separator. |
| Shapes | The kind has no shape in its payload. The **shape** (condition, projection list, sort keys, ...) comes from the operator table: each parameter of each operator names its shape (§4.2). The helper looks it up by `(op, param)`. This needs no change to `ParamSpec`. |
| Pipeline JSON, FL text, share URL | A string. The pipeline validator accepts a string of at most 4,096 code points (X0 §6.1; RECIPES-1.2 §3.2, `maxExtChars`). |
| `fromText` (VM coercion `str` to `ext`) | Tier 1 only: not empty, at most the length limit, no NUL, quotes and brackets balanced. It is a small dependency-free module. It does **not** parse Relix. |
| Engine syntax check | Tier 2: when the node is built and the engine is loaded, the pack parses the clause with the engine's own parser (§2.3.1). A bad clause is `E_COERCE` at the building step, with the line and column inside the text (§7.1). |
| Semantic check | Unknown columns, wrong types and unknown functions need a schema. They are found by `relix:schema` or at run time and are attributed to the step and parameter (§7.3). |
| Helper contract (X0 R6) | `check(text, ctx) => { ok, message?, line?, column? } \| Promise<...>` and optional `complete(text, caret, ctx)`. `ctx` carries the operator, the parameter, and the input schema of the step (X5). Tier 1 runs on the page, sync. Tier 2 runs in the run Worker through a generic `ext.check` request (§16, item X3/X5). `complete` offers columns from the schema and function names from the catalogue. |

Why two tiers. T20 asks that a kind's parser be one dependency-free module shared by the Worker and the page. The Relix parser is Java inside the 6 MB chunk. It cannot be that module, and writing a TypeScript parser would be a third parser (TOOLKIT §12, "Expression parsing"). So tier 1 is a small shape check that both sides share, and tier 2 asks the one real parser.

#### 2.3.1 How a clause is syntax-checked

`relix-parser` exposes two public entry points: `RelAlgebraParser.parse(input, startLine, startColumn)` for an expression and `RelAlgebraParser.parseOperand(input, startLine, startColumn)` for one scalar operand. There is no public entry for a bare condition or projection list. So the shim wraps the clause in a template, parses the wrapper, and subtracts the template's length from every position it reports. The templates are in §4.2 and are proposals that R5a verifies against the grammar. A public fragment parser is on the list of asks to Relix (§14, RQ4).

### 2.4 Conversions between the kinds

| From | To | How | When | Recorded as |
|---|---|---|---|---|
| `bytes` | `table` | The table words of D1 (`csv:parse` and the JSON table parser; the core word `json>value` makes a value, not a table) | explicit step | the step |
| `table` | `relation` | `relix:from name` (explicit, names the table) | explicit step | the step |
| `table` | `relation` | **lift**: an anonymous `from` with a generated name `T<n>` | implicit, when a `relix:` word takes `relation` and gets a `table` | `table -> relation` |
| `relation` | `table` | `relix:run` | explicit step | the step |
| `relation` | `table` | **implicit run** | implicit, when a non-Relix op takes `table`, and at the end of the pipeline | `relation -> table` |
| `relation` | `str` | `relix:>text`, `relix:explain`, `relix:optimized` | explicit step | the step |
| `str` | `relation` | `relix:parse` | explicit step | the step |
| `str` | `relix-expr` | VM coercion through `fromText` (tier 1) | at a word boundary | `str -> ext` (X0 §3.4) |
| `relix-expr` | `str` | `toText` | printing, copy | none |
| `relation` | `bytes`, `str`-taking ops | none | | `E_TYPE`; the type badge is red (RELIX-LANES §6) |

**Where the implicit steps come from.** The implicit lift and the implicit run are **inserted by the pipeline compiler**, not by a VM coercion. The compiler knows each op's input and output kind from the catalogue (`inputKind`, `outputKind`; X0 R5) and writes `relix:from` or `relix:run` between two steps. The inserted word is marked `implicit` in the step map, so the trace shows `relation -> table` (TOOLKIT §8.1). The reason: a VM coercion is synchronous, and a run may await an FL batch (§6.5). The run also appends `relix:run` when the last step's output is a `relation`, so the output pane shows a table. In hand-written FL, a `relation` reaching a `table` slot is `E_TYPE` with a hint to write `relix:run`. RECIPES-1.2 §6.9 gives the mechanism. The pack declares the two conversions in its manifest (`table` to `relation` with `relix:from`; `relation` to `table` with `relix:run`, also applied to the value a pipeline ends with), the catalogue carries them as `conversions`, and the compiler writes the words with the annotation `@implicit`. Both words have a default for every parameter (`relix:from` name `""`, `relix:run` limit `0`), because the compiler writes them. This refines TOOLKIT §8.1, which says a relation "that reaches a non-Relix op" is run implicitly. Only an op that takes a `table` triggers it. An op that takes `bytes` or `str` does not, because a table has no byte form without an explicit `table:to-csv` (decision RX5).

### 2.5 Size and limit accounting (X0 R8)

Every `ext` value is metered by the VM when it is produced (`maxValueBytes`, `maxTotalBytes`; RECIPES §8.6). The contract (T19) is O(1), conservative, cached, with a conformance test per kind.

| Kind | `sizeOf` | Test (X1 conformance) |
|---|---|---|
| `table` | D2: 16 + per column (16 + 2 * name length + cells + null mask) | stable across calls; at least the bytes held |
| `relation` | §2.2 formula, cached at construction | stable; at least `sizeOf` of every leaf table plus the text |
| `relix-expr` | `32 + 2 * text length` | stable; length bound |

The engine's own memory (the TeaVM heap that holds `BigDecimal` rows while a query runs) is outside the FL meter. It is bounded by pack limits on cells and rows (§8). A `table` of 10,000 rows by 10 numbers is charged about 0.8 MB (X0 §4.2). The engine holds the same data as `Row` objects, at an estimated 100 to 200 bytes a cell (not measured; R1 measures it). R0 did not measure memory.

---

## 3. The `relix:` vocabulary

One vocabulary, `relix`, so the qualified names are `relix:select`, `relix:from` and so on. (The pipeline examples in RELIX-LANES already use `relix:input`, `relix:select` and `relix:theta-join`.) The operator words are generated from the operator table (§4). The sources and terminals are hand-written FL over a small set of TypeScript primitives (`prims/relix.ts`).

### 3.1 Conventions

- Stack effects use the header grammar of LANGUAGE §5.4 and X0 §3.3. The data input is `inputs[0]`; the other inputs are parameters (RECIPES §2.2).
- Every word has `META:` clauses: `doc`, `category`, `use-when`, and `param` help for each parameter (LANGUAGE §5.9). §10 says where the text comes from.
- Categories: `Relix: sources`, `Relix: rows`, `Relix: columns`, `Relix: groups`, `Relix: joins`, `Relix: sets`, `Relix: graphs`, `Relix: windows`, `Relix: sampling and solving`, `Relix: recursion`, `Relix: results`. (The category of an operator is a column of the operator table.)
- Every primitive of the pack that runs the engine declares `hardKill: true` in its `PrimitiveDef` (RECIPES-1.2 §19.1 a). The catalogue's `needsHardKill` flag (RECIPES §2.3) is computed from that mark; **it is not FL syntax**: no header, `META:` clause or word in a `.fth` file says it (R13). In the build the mark is on the terminals only (`_run`, `_explain`, `_optimized`, `_schema`, `_text`, `_parse`); the primitives that only build a tree carry the version rule alone (every primitive of the pack declares `relix-web <externalCode.version>`, PACKS.md §5.5). Cooperative cancellation (§8.2) does not remove the mark: the flag stops an engine run, and the hard kill is the layer behind it.
- **Parameters in the generated headers** (R11). A parameter name is the row's name in kebab-case (`maxRounds` is `max-rounds`). An **optional parameter without a default** (25 of them) is written as `str` with the default `""`, and the empty text means *absent*: the VM never supplies an argument, `relix-expr` refuses empty text, and a number has no value of its own type that means absent (a seed of -1 is a seed). An optional `int` or `num` is a `str` with a digits pattern (`str[/[0-9]*/]`; a sign only where the row allows a negative). `_node` reads the text back as the number, leaves an empty parameter out of the node, and the printer writes no clause for it. This holds for the types `expr`, `int`, `num` and `str`; an optional `bool` or `choice` has a default instead. A bound that the header grammar cannot say is checked in `_node` (`E_PARAM_INVALID`) and stated in the parameter help: see `solve.within` in §4.3.

### 3.2 Sources

A source starts a lane. It reads nothing from above. The "Stack effect" column shows what the word leaves. The real header of every source starts with the data input `any`, which the source ignores, because a catalogue op needs at least one input (RECIPES-1.2 §7.1). For example, `relix:input` is `( any tab:str format:choice{csv|tsv|json|ndjson}=csv header:bool=true -- ext{relation} )`. The same holds for `relix:inline`, `relix:generate`, `relix:unit`, `relix:empty`, `relix:recur` and `input:tab`.

| Word | Stack effect | Parameters | Notes |
|---|---|---|---|
| `relix:input` | `( -- relation )` | `tab:str` (required, the name of an input tab, X5); `format:choice{csv\|tsv\|json\|ndjson}=csv`; `header:bool=true` | Reads the named tab, **parses it itself** with the **core** table parsers selected by `format` (D1; there is no second parser, TOOLKIT §12), and lifts the result to a leaf named after the tab. Decided in RQ1. A Parse CSV step after it is wrong, because its input is a relation. A tab that needs byte steps first (Base64, decompression, another charset) starts with the core op `input:tab` (§3.2.1), then the byte steps, then Parse CSV. |
| `relix:from` | `( table name:str="" -- relation )` | `name`: the Relix name of the table. Empty means a generated name. | The explicit lift (§2.4). The name is written as a delimited identifier when it is not a plain identifier or is a reserved word (`Lexer.reservedWords()`). Two different tables with the same name in one relation is an error (§7.4). |
| `relix:inline` | `( -- relation )` | `table:expr` (shape `inline-table`) | An inline table in the Relix syntax (`ScriptParser`, `InlineTable`, `CsvInlineTable`, `MarkdownInlineTable`). Used for fixtures and for import (§9). Limited by the parameter text limit. The field has the grid editor (UI-TOOLKIT.md §3.7, `src/grid/`). It shows the type the engine reads off each column, says when a cell changes (`007` is the number 7) or cannot be read (`1f` in a column of numbers), and writes CSV with quotes, or Markdown when the text was Markdown and its cells allow it. `test/inline-grid.test.ts` holds its rules to the engine. |
| `relix:generate` | `( -- relation )` | `generator:choice{Range\|Naturals\|Primes}`; `lo:int`, `hi:int`, `step:int=1` (for `Range`) | The built-in generators (`source ... from generator`; reference `language/generator-source.md`). `Naturals` and `Primes` never end, so the engine refuses a blocking operator over them unless a bound sits above (§7.4). |
| `relix:unit` | `( -- relation )` | none | The nullary relation with one empty tuple (`UNIT`, alias `DEE`; `TruthRelationNode`). |
| `relix:empty` | `( -- relation )` | none | The nullary relation with no tuple (`EMPTY`, alias `DUM`; `TruthRelationNode`). |
| `relix:recur` | `( -- relation )` | `name:str` | The accumulator of the enclosing `FIX` or `ITERATE` (`RecursiveRefNode`). Valid only inside a `step` slot of §3.5. The pipeline validator reports it elsewhere as `bad-position` (RECIPES-1.2 §5.2). Hand-written FL that does it gets `E_PARAM_INVALID` at build time. A `name` that matches no enclosing `fix` or `iterate` is `E_PARAM_INVALID` too (§7.4). |

A source used in a slot lane normally is the first step of that lane (RELIX-LANES §2.1). A lane may also start with byte steps, and a lane that needs them starts with `input:tab` (RECIPES-1.2 §4.3). A saved relation (a pipeline promoted to a word, PLAN §3.6) is also a source: a user word with the effect `( -- relation )`. It prints as a view or inline (§9.1).

### 3.2.1 `input:tab`, the bytes source (core)

`input:tab` is the **core** source that reads an input tab as raw bytes. It exists so that a pipeline can run byte steps (Base64, decompression, a charset change) on a tab before it is parsed. Decision RQ1 fixed the name. It is consistent in this document, in RECIPES-1.2 and in RELIX-LANES.

| Aspect | Specification |
|---|---|
| Word | `input:tab` |
| Effect | `( any tab:str -- bytes )`. Written `( -- bytes )` in the style of §3.2: the data input `any` is ignored. |
| Parameters | `tab:str` (required): the name of an input tab. It is matched against the run's named inputs exactly (case-sensitive, no trimming, no Unicode normalisation; RECIPES-1.2 §7.1). |
| Result | The raw bytes of the tab as the page holds them. No decoding, no byte-order-mark handling and no line-ending change. |
| Vocabulary | `input`, a **core** vocabulary (`packages/ops/vocab/input.fth`, with the primitive in `packages/ops/src/prims/input.ts`). It is not in the `relix` pack and works with no pack enabled. |
| Category | `Input` |
| Errors | `E_PARAM_INVALID` (`param: "tab"`, `reason: "no-such-input"`, `detail.tabs` the names available) for a name the run does not have (RECIPES-1.2 §7.4). |
| Reader | The run's named inputs, through the input host (RECIPES-1.2 §7.2 and §7.3; X5). |
| Hard kill | None. |
| Relation to `relix:input` | `relix:input` is FL over it: `input:tab`, then the core parser that `format` names, then `relix:from` with the tab name. There is one reader of tabs. |

A pipeline that starts from a Base64 CSV tab is `input:tab`, `base64:decode`, `csv:parse`, and then the first Relix step. The compiler lifts the table to a relation there (§2.4). A pipeline that starts from a plain CSV tab is `relix:input` alone.

### 3.3 Unary operators

`( relation params... -- relation )`. One word per row of the unary table in §4.3. Each word builds a node and does nothing else.

### 3.4 Binary operators

`( left:relation right:relation params... -- relation )`. One word per row of the binary table in §4.5. `left` and `right` are the two **slots** of the step (RELIX-LANES §2.1). In a pipeline the step's data from above feeds one slot (`pipe`) and the other slot holds a lane. **The pipeline JSON for this (`pipe`, `left`, `right`) is RECIPES-1.2 §4.** That file also says how the catalogue marks the slot parameter (`slot: "right"`, §4.5, derived from this header) and how the compiler orders the two relations on the stack (§6.1). The word itself always takes `left` below `right`.

### 3.5 Base-and-step operators

`FIX` and `ITERATE` take a base and a step that reads its own result. `( base:relation step:relation params... -- relation )`. **Decided (RQ5):** in a pipeline these are steps with two slots named `base` and `step`. The data from above may feed `base` only, as `"pipe": "base"`. The `step` lane is always explicit and starts with `relix:recur name`, which reads the accumulator. `"pipe": "step"` does not exist. The catalogue marks the slot parameter `step` (`slot: "step"`), and the data input is `base`. RECIPES-1.2 §4 and its Q5 specify the JSON, the validator rules and the compiled form.

### 3.6 Terminals

A terminal turns a `relation` into something else. Terminals are the only words that call the engine.

| Word | Stack effect | Parameters | Result and notes |
|---|---|---|---|
| `relix:run` | `( relation -- table )` | `limit:int[0..]=0` (`0` means the pack row limit, §8; a larger value is cut to it) | Executes the query (parse, analyse, optimise, plan, execute; FL batch loop §6.5). Result columns are typed as in §5.3. The trace records the step and, when implicit, `relation -> table`. |
| `relix:explain` | `( relation -- str )` | `format:choice{text\|json}=text`; `asWritten:bool=false` | The physical plan with row estimates (`Relation.explain`, `explainJson`; `PhysicalPlanPrinter`, `PhysicalPlanJson`). By default it plans the rewritten tree, which is what runs. Reads no data. |
| `relix:optimized` | `( relation -- str )` | `rewrites:bool=false` | The rewritten logical tree as Relix text (`Relation.optimized().render()`). With `rewrites`, a second section lists the rules that fired (`TransformationRecord`). |
| `relix:schema` | `( relation -- table )` | none | One row per output column: `name`, `type`, `ordinal` (the shape of `relix.schema`). Needs analysis only, no data. |
| `relix:>text` | `( relation -- str )` | `spelling:choice{keywords\|glyphs}=keywords` | The Relix text that would run, normalised through the engine's printer (§9.1). |
| `relix:parse` | `( text:str -- relation )` | none | Parses a Relix expression. A free relation name in the text is kept, with the other names of the expression, on the `text` leaf (not turned into a `tab` leaf at parse), and bound to the input tab of that name when the relation is run, analysed for its schema or counted: the pack reads the tab with `relix:input` (CSV with a header) and registers it under the name the text uses (X5; done 2026-12-07, rx1). A name with no tab is `E_PARAM_INVALID` (`param: "tab"`, `reason: "no-such-input"`) at the step that wrote the expression (§7.4). **Known limit:** names inside clauses, such as the relation of an `IN` subquery, are not found, so they are not bound. The same applies to the relation kind's `fromText`. A pipeline with an enabled `relix:parse` step anywhere (in lanes and slots too) sends every input tab to the run, because the names live only in expression text the engine reads (`namedInputsOf`). A script (statements) is not accepted; use import (§9.2). |

**`relix:why` is not a terminal.** TOOLKIT §8.1 lists it among the terminals. In the source `WHY` is a relational operator: `WhyNode` is a `RelNode`, `Relation.why()` returns a `Relation`, and the output is the input plus a nested `provenance` column (reference `operators/why.md`). It is a unary operator row in §4.3. TOOLKIT §8.1 needs the correction in §16.

**Not tested by R0.** R0 exercised `run` only. `explain`, `optimized`, `schema` and the JSON renderers use `relix-plan` and `relix-semantic` classes that are in the assembly, but nothing has run them in the browser yet. R1a and R3 prove them (§15).

---

## 4. The operator table

The table has **52 rows**: 29 unary, 2 base-and-step and 21 binary. It is built from the sealed `RelNode` hierarchy (`relix-ast`, 50 permitted kinds; `ConditionalJoinNode` stands for seven concrete join nodes), the parser (`Lexer.KEYWORDS`, glyph cases, `RelAlgebraParser.parseExpressionAtDepth`, the prefix switch in `parsePrefixAtStart`) and the reference "Syntax" blocks. Nothing is invented. Kinds that are not operators are accounted for in §4.7.

**In the browser: 51 rows available, 1 not.** `optimize` is out (T13). `cover` is available with `exact` refused. Four rows carry the seeded-random note (§1.4).

### 4.1 How to read the tables

- **Word** is the name in the `relix` vocabulary: `relix:<word>`.
- **Glyph** and **keyword**: the glyph and the ASCII spelling the printer writes (`Spelling.GLYPHS`, `Spelling.KEYWORDS`). A dash means the operator has no glyph (`Lexer` has no glyph case for it). Accepted aliases are listed in the notes.
- **AST class** is the `relix-ast` record that the parser builds.
- **Parameters** use `name:type`. A `?` after the name means optional (an *optional* parameter with no default is text whose empty value means absent, §3.1). `expr(shape)` is `ext{relix-expr}` with the named shape (§4.2). Other types are FL parameter types (`int`, `num`, `str`, `bool`, `choice{...}`).
- **Sides** (binary rows): `symmetric` means swapping the two relations gives the same rows; `ordered` means it does not; `mirror` names the operator that swapping turns it into.
- **Browser**: `yes`, `yes (seed)`, `partial`, `no` (§4.6).
- **Doc key** is the page under `docs/reference` in `relix-core`, and the key for help text (§10).

### 4.2 Parameter shapes

| Shape | What the text is | Syntax-check template (proposal; `{t}` is the text) | Reference |
|---|---|---|---|
| `cond` | a predicate (a condition over columns, with `∧ ∨ ¬`, comparisons, `IN`, `LIKE`, `EXISTS`, function calls) | `σ {t} (R)` | `operators/select.md`, `predicates/*` |
| `proj` | a projection list: columns or expressions, each with an optional `→ alias` | `π {t} (R)` | `operators/project.md` |
| `group` | grouping keys and aggregates with `→ alias` (also `ROLLUP`, `CUBE`, `GROUPING SETS`, `FILTER`) | `γ {t} (R)` | `operators/group.md` |
| `sort` | sort keys with `ASC`/`DESC` and `NULLS FIRST`/`NULLS LAST` | `τ {t} (R)` | `operators/sort.md` |
| `cols` | a comma list of column names | `π {t} (R)`, plus a check that every item is a name | |
| `operand` | one scalar expression | `RelAlgebraParser.parseOperand({t})` | `functions/*` |
| `rename` | the argument of `ρ`: `New`, `New(c1, c2)`, `New (old → new, ...)`, `(old → new, ...)` | `ρ {t} (R)` | `operators/rename.md` |
| `equations` | one or more `left = right` equations, or `{ ... }` | `SOLVE {t} (R)` | `advanced/solve.md` |
| `starts` | `column = expression, ...` (the `START` clause) | `SOLVE _y = _x START {t} (R)` | `advanced/solve.md` |
| `window-fn` | a window function call (`LAG(x, 1)`, `RANK()`, `NTILE(4)`, ...) | `WINDOW {t} SORT _k AS _o (R)` | `operators/window-*.md` |
| `agg-call` | an aggregate call (`AVG(price)`) | `ROLLING {t} OVER 1 ROWS SORT _k AS _o (R)` | `operators/rolling.md` |
| `frame` | a frame (`n ROWS`, `ALL ROWS`, `PARTITION`, `ROWS BETWEEN a AND b`) | `ROLLING SUM(_x) OVER {t} SORT _k AS _o (R)` | `operators/rolling.md` |
| `optimize` | the body of `OPTIMIZE` (objective, `SUBJECT TO`, `PER`, `ALLOCATE`) | `OPTIMIZE {t} (R)` | `advanced/optimize.md` |
| `inline-table` | rows of an inline table (Markdown or CSV flavour) | `_X := [ {t} ];` | `language/inline-table.md` |

Column names that are not plain identifiers are written between backticks (reference `language/delimited-identifier.md`). `str` parameters that name a column are printed as delimited identifiers when needed.

### 4.3 Unary operators (29 rows)

All have the stack effect `( relation params... -- relation )`. Category in brackets.

| # | Word | Glyph | Keyword | AST class | Parameters | Browser | Doc key |
|---|---|---|---|---|---|---|---|
| 1 | `select` [rows] | σ | `SELECT` | `SelectionNode` | `cond:expr(cond)` | yes | `operators/select.md` |
| 2 | `project` [columns] | π | `PROJECT` | `ProjectionNode` | `columns:expr(proj)` | yes | `operators/project.md` |
| 3 | `rename` [columns] | ρ | `RENAME` | `RenameNode` | `spec:expr(rename)` | yes | `operators/rename.md` |
| 4 | `group` [groups] | γ | `GROUP` (`GROUP BY`) | `AggregationNode` | `spec:expr(group)` | yes | `operators/group.md` |
| 5 | `sort` [rows] | τ | `SORT` (`ORDER`, `ORDER BY`) | `SortNode` | `keys:expr(sort)` | yes | `operators/sort.md` |
| 6 | `limit` [rows] | λ | `LIMIT` | `LimitNode` | `count:int[0..]`; `offset:int[0..]=0`; `ties:bool=false` | yes | `operators/limit.md` |
| 7 | `distinct` [rows] | δ | `DISTINCT` | `DistinctNode` | none | yes | `operators/distinct.md` |
| 8 | `unnest` [columns] | μ | `UNNEST` | `UnnestNode` | `column:str`; `ordinality:str=""` | yes | `operators/unnest.md` |
| 9 | `why` [results] | ω | `WHY` | `WhyNode` | none | yes | `operators/why.md` |
| 10 | `forall` [groups] | ∀ | `FORALL` | `UniversalNode` | `keys:expr(cols)` (may be empty); `cond:expr(cond)` | yes | `operators/forall.md` |
| 11 | `closure` [graphs] | ⁺ (postfix) | `CLOSURE`, `RCLOSURE` | `ClosureNode` | `from:str`; `to:str`; `reflexive:bool=false`; `undirected:bool=false` | yes | `advanced/closure.md` |
| 12 | `cluster` [graphs] | none | `CLUSTER` | `ClusterNode` | `from:str`; `to:str`; `label:str` | yes | `advanced/cluster.md` |
| 13 | `path` [graphs] | none | `PATH` | `PathNode` | `from:str`; `to:str`; `undirected:bool=false`; `minHops:int[1..]=1`; `maxHops:int[1..]` (required); `depth:str` | yes | `advanced/path.md` |
| 14 | `trace` [graphs] | none | `TRACE` | `TraceNode` | `from:str`; `to:str`; `undirected:bool=false`; `weight:str`; `sense:choice{minimize\|maximize}`; `path:str` | yes | `advanced/trace.md` |
| 15 | `sample` [sampling and solving] | none | `SAMPLE p` | `SampleNode` | `probability:num[0..1]`; `seed:int[0..]` (optional) | yes (seed) | `advanced/sample-bernoulli.md` |
| 16 | `sample-rows` [sampling and solving] | none | `SAMPLE n ROWS` | `ReservoirSampleNode` | `count:int[0..]`; `seed:int[0..]` (optional) | yes (seed) | `advanced/sample-reservoir.md` |
| 17 | `shuffle` [sampling and solving] | none | `SHUFFLE` | `ShuffleNode` | `seed:int[0..]` (optional) | yes (seed) | `operators/shuffle.md` |
| 18 | `roll` [sampling and solving] | none | `ROLL` | `RollNode` | `weight:expr(operand)` (optional, the `BY` clause); `seed:int[0..]` (optional) | yes (seed) | `operators/roll.md` |
| 19 | `solve` [sampling and solving] | none | `SOLVE` | `SolveNode` | `equations:expr(equations)`; `per:expr(cols)` (optional); `within:num(>0)` (optional); `maxRounds:int[1..]` (optional); `start:expr(starts)` (optional) | yes | `advanced/solve.md` |
| 20 | `optimize` [sampling and solving] | none | `OPTIMIZE` | `OptimizeNode` | `spec:expr(optimize)` | **no** | `advanced/optimize.md` |
| 21 | `top` [groups] | none | `TOP` | `TopKNode` | `count:int[0..]`; `offset:int[0..]=0`; `ties:bool=false`; `keys:expr(sort)`; `per:expr(cols)` (optional) | yes | `advanced/top.md` |
| 22 | `cover` [sampling and solving] | none | `COVER` | `CoverNode` | `strength:int[1..]`; `exact:bool=false` | partial | `advanced/cover.md` |
| 23 | `downsample` [windows] | none | `DOWNSAMPLE` | `DownsampleNode` | `timestamp:str`; `interval:str`; `function:choice{avg\|sum\|min\|max\|count}`; `per:expr(cols)` (optional); `rows:int[1..]` (optional, `FOR n ROWS`) | yes | `advanced/downsample.md` |
| 24 | `rolling` [windows] | none | `ROLLING` | `WindowNode` | `aggregate:expr(agg-call)`; `frame:expr(frame)`; `sort:expr(sort)` (optional); `per:expr(cols)` (optional); `as:str` | yes | `operators/rolling.md` |
| 25 | `window` [windows] | none | `WINDOW` | `WindowNode` | `function:expr(window-fn)`; `frame:expr(frame)` (optional); `sort:expr(sort)`; `per:expr(cols)` (optional); `as:str` | yes | `operators/window-offset.md`, `operators/window-ranking.md` |
| 26 | `sessionize` [windows] | none | `SESSIONIZE` | `SessionizeNode` | `order:str`; `gap:expr(operand)`; `per:expr(cols)` (optional); `as:str` | yes | `advanced/sessionize.md` |
| 27 | `pivot` [columns] | none | `PIVOT` | `PivotNode` | `value:str`; `by:str`; `per:expr(cols)` (optional) | yes | `operators/pivot.md` |
| 28 | `unpivot` [columns] | none | `UNPIVOT` | `UnpivotNode` | `columns:expr(cols)`; `name:str`; `value:str` | yes | `operators/unpivot.md` |
| 29 | `tree` [groups] | none | `TREE` | `TreeNode` | `key:str`; `parent:str`; `order:expr(sort)` (optional); `children:str` | yes | `operators/tree.md` |

**Categories.** The brackets are short names. The rows with `[sampling]` or `[solving]` all have the one category `Relix: sampling and solving` in `operators.json` and the generated words (§3.1 lists it as one); there is no `Relix: sampling` or `Relix: solving`.

Notes on rows (each cites the source it was checked against):

- **1, 2, 3, 4, 5, 6, 7, 8, 9, 10**: glyph cases in `Lexer` (`σ π ρ γ τ λ δ μ ω ∀`) and keywords in `Lexer.KEYWORDS`; ASCII table in `Spelling`; forms in the reference pages.
- **4 `group`**: the lexer maps `group` to the `AGGREGATION` token; `BY` is a noise word. Aggregate calls (`SUM`, `AVG`, `COUNT`, `MIN`, `MAX`, `COLLECT`, `ARGMAX`, `ARGMIN`, and the function-library aggregates) belong to the `group` text, not to separate words.
- **5 `sort`**: `ORDER` is the `SORT` token (`Lexer.KEYWORDS`).
- **6 `limit`**: the text forms are `λ n`, `λ offset, n`, `λ n WITH TIES`, and SQL's `LIMIT n OFFSET m` and `OFFSET ... FETCH`, which the parser reads into one `LimitNode` (`parseLimit`, `parseSqlPaging`). `ties` needs a sorted input.
- **8 `unnest`**: `UnnestNode` also has an `outer` flag. The reference says the outer form is programmatic only, so the word does not expose it.
- **11 `closure`**: one node, `ClosureNode`, with `reflexive` for `RCLOSURE` and `R*`, and `undirected` for the `↔` form. Its `boundSource` and `boundTarget` are set by the optimiser, not written, so they are not parameters. The postfix forms `R⁺ OVER (a, b)` and `R* OVER (a, b)` parse to the same node (`parseKleenePostfix`). **The glyph `⁺` has no ASCII spelling:** `Spelling` has no entry for it, so it is not a glyph and keyword pair like the other rows. The glyph is read by the parser (the lexer reads U+207A as `KLEENE_PLUS`) and the pack's own text writer (`print.ts`) writes `CLOSURE` or `RCLOSURE`, so the Glyph column of this row says how the operator may be written, not a spelling the printer chooses between.
- **13 `path`, 14 `trace`**: `PathNode` and `TraceNode` have the same bound fields, set by the optimiser. **`path` needs a maximum:** the parser requires `HOPS n` (which means 1 to n) or `HOPS m TO n`, so `maxHops` is required, and the minimum is 1 or more (`minHops` of 0 is refused; the first draft of this table said `[0..]` and did not say that the maximum is required). The form is `PATH <from>, <to> HOPS <m> TO <n> AS <depth> (R)`.
- **15 and 16 `sample`**: two nodes behind one keyword, told apart by the `ROWS` word (`parseSample`).
- **18 `roll`**: the stream never ends. A `limit` must sit above it; the engine refuses an unbounded blocking use (§7.4).
- **19 `solve`**: `within` must be greater than 0. The header grammar of LANGUAGE §5.4 has only inclusive intervals, so the generated header says `str[/[0-9.]*/]` (the optional-number form of §3.1) and the exclusive bound is checked in `_node` (`E_PARAM_INVALID`, `detail.value`) and stated in the parameter help (`operators.json`: `min: 0, minExclusive: true`). `maxRounds` is `int[1..]`. Runs in the browser. R0's probe set did not include it; SP6's probe (`SOLVE id = 2 * x` over a derived column) returned rows on both the JVM and the TeaVM build.
- **20 `optimize`**: `OptimizeNode`. The planner needs a `MathProgrammingSolver` (`relix-solver`, `NoSolverInstalledException`); the browser assembly has none (T13). The word exists so a shared pipeline still loads, and it fails at build time with `E_USER` and a message that names T13 (RX12).
- **22 `cover`**: `CoverNode` with `exact`. `exact = true` uses the MIP formulation (the class comment says "via ojAlgo"), so it is refused in the browser with `E_PARAM_INVALID` (`param: exact`). Greedy `COVER` runs: SP6's probe (`COVER 2` over a product) returned rows on both builds.
- **24 `rolling`: `sort` is optional.** The parser (`parseRolling`) accepts a missing `SORT` only when the frame is `PARTITION` (the whole group), so the parameter is optional in the table and the engine refuses the other frames without it. The first draft of this table had it required.
- **24 and 25 `rolling`, `window`**: both build a `WindowNode` with a different `WindowFunction` and share the keyword family `WINDOW`/`ROLLING` (`parseRolling`, `parseWindow`). They are two words because their parameters differ.
- **15 to 18 (seed)**: §1.4.

### 4.4 Base-and-step operators (2 rows)

Effect `( base:relation step:relation params... -- relation )`. Slots `base` and `step`.

| # | Word | Glyph | Keyword | AST class | Parameters | Browser | Doc key |
|---|---|---|---|---|---|---|---|
| 30 | `fix` [recursion] | none | `FIX` | `FixpointNode` | `name:str` | yes | `advanced/fix.md` |
| 31 | `iterate` [recursion] | none | `ITERATE` | `IterateNode` | `name:str`; `rounds:int[0..]` (optional); `until:choice{rounds\|stable\|converged}=rounds`; `max:int[1..]` (optional); `within:num` (optional); `columns:expr(cols)` (optional); `per:expr(cols)` (optional) | yes | `advanced/iterate.md` |

`FIX name (base, step)` and `ITERATE name (base, step) ROUNDS n | UNTIL STABLE MAX n ROUNDS | UNTIL cols WITHIN tol PER keys MAX n ROUNDS` (`parseFixpoint`, `parseIterate`, `IterateStop`: `Rounds`, `Stable`, `Converged`). The accumulator inside `step` is `relix:recur name` (`RecursiveRefNode`). The engine bounds rounds with `maxFixpointRounds` (§8).

**`iterate` parameters, as built** (`parseIterateStop`): `rounds` may be 0, where the first draft said 1 or more; the `UNTIL` cap, `max`, is 1 or more. `until = stable` needs `max`. `until = converged` needs `columns`, `within`, `per` and `max`. `within` is a tolerance and takes no lower bound.

### 4.5 Binary operators (21 rows)

Effect `( left:relation right:relation params... -- relation )`. Slots `left` and `right`.

| # | Word | Glyph | Keyword | AST class | Parameters | Sides | Browser | Doc key |
|---|---|---|---|---|---|---|---|---|
| 32 | `join` [joins] | ⋈ | `JOIN` | `NaturalJoinNode` | none | symmetric | yes | `joins/natural-join.md` |
| 33 | `join-using` [joins] | ⋈ with `USING` | `JOIN ... USING` | `UsingJoinNode` | `kind:choice{inner\|left\|right\|full}=inner`; `columns:expr(cols)` | inner, full symmetric; left and right mirror | yes | `joins/using-join.md` |
| 34 | `theta-join` [joins] | ⨝ | `><` | `ThetaJoinNode` | `on:expr(cond)` | symmetric | yes | `joins/theta-join.md` |
| 35 | `left-join` [joins] | ⟕ | `\|><` (`LJOIN`) | `LeftOuterJoinNode` | `on:expr(cond)` | mirror `right-join` | yes | `joins/left-outer-join.md` |
| 36 | `right-join` [joins] | ⟖ | `><\|` (`RJOIN`) | `RightOuterJoinNode` | `on:expr(cond)` | mirror `left-join` | yes | `joins/right-outer-join.md` |
| 37 | `full-join` [joins] | ⟗ | `\|><\|` (`FJOIN`) | `FullOuterJoinNode` | `on:expr(cond)` | symmetric | yes | `joins/full-outer-join.md` |
| 38 | `semi-join` [joins] | ⋉ | `SEMI` | `SemiJoinNode` | `on:expr(cond)` | ordered | yes | `joins/semi-join.md` |
| 39 | `anti-join` [joins] | ▷ | `ANTI` | `AntiJoinNode` | `on:expr(cond)` | ordered | yes | `joins/anti-join.md` |
| 40 | `universal-semi-join` [joins] | none | `USEMI` | `PairwiseUniversalNode` | `on:expr(cond)` | ordered | yes | `joins/universal-semi-join.md` |
| 41 | `asof-join` [joins] | none | `ASOF` | `AsOfJoinNode` | `on:expr(cond)`; `inner:bool=false`; `within:expr(operand)` (optional); `ties:choice{first\|last}=last` | ordered | yes | `joins/asof-join.md` |
| 42 | `interval-join` [joins] | none | `IJOIN` | `IntervalJoinNode` | `relation:choice{precedes\|preceded_by\|meets\|met_by\|overlaps\|overlapped_by\|starts\|started_by\|during\|contains\|finishes\|finished_by\|equals\|intersects}`; `leftStart:str`; `leftEnd:str`; `rightStart:str`; `rightEnd:str` | ordered | yes | `joins/interval-join.md` |
| 43 | `lateral` [joins] | none | `LATERAL`, `OUTER LATERAL` | `LateralJoinNode` | `outer:bool=false` | ordered | yes | `joins/lateral-join.md` |
| 44 | `cross` [sets] | × | `CROSS` | `ProductNode` | none | symmetric | yes | `set-operations/cross.md` |
| 45 | `union` [sets] | ∪ | `UNION` | `UnionNode` | none | symmetric | yes | `set-operations/union.md` |
| 46 | `union-all` [sets] | ⊎ | `UALL` (`UNION ALL`) | `UnionAllNode` | none | symmetric | yes | `set-operations/union-all.md` |
| 47 | `outer-union` [sets] | ⊔ | `OUNION` | `OuterUnionNode` | none | symmetric | yes | `set-operations/outer-union.md` |
| 48 | `difference` [sets] | − | `DIFF` (`MINUS`, `EXCEPT`) | `DifferenceNode` | none | ordered | yes | `set-operations/difference.md` |
| 49 | `intersect` [sets] | ∩ | `INTER` (`INTERSECT`) | `IntersectionNode` | none | symmetric | yes | `set-operations/intersection.md` |
| 50 | `divide` [sets] | ÷ | `DIV` | `DivisionNode` | none | ordered | yes | `set-operations/division.md` |
| 51 | `symmetric-difference` [sets] | ∆ | `SYMDIFF` | `SymmetricDifferenceNode` | none | symmetric | yes | `set-operations/symmetric-difference.md` |
| 52 | `compose` [sets] | ∘ | `COMPOSE` | `CompositionNode` | none | ordered | yes | `set-operations/composition.md` |

Notes:

- **Conditioned joins print as `R <join> <condition> S`, with no `ON`.** The engine's text is `R ⨝ cond S` (keyword spelling: `R >< cond S`), and the other condition joins of rows 35 to 40 follow the same shape. A form that ends `... ON <condition> S` is not the engine's text and it refuses it. R11 corrected `operators.json` (`form`: `R ⨝ <condition> S`) and the printer table, and every printed script of this pack (View as Relix, §9.1) uses the engine's form. `join-using` is the one condition-free form with a clause: `R ⋈ USING (<columns>) S`.
- **32 to 39**: the seven condition joins are the permitted subtypes of the sealed `ConditionalJoinNode`; `NaturalJoinNode` and `UsingJoinNode` are separate permitted kinds (`RelNode`). Keywords and glyphs: `Lexer.KEYWORDS`, glyph cases, `Spelling`.
- **33 `join-using`**: one word for the four `UsingJoinNode.Kind` values. The text can be written `A ⋈ USING (c) B` or `A JOIN B USING (c)` (`parseExpressionAtDepth`, `usingKind`).
- **40 `universal-semi-join`**: the parser maps `USEMI` to `PairwiseUniversalNode`. The word is `universal-semi-join` after the reference title.
- **41 `asof-join`**: `ASOF`, an optional `INNER`, `WITHIN <duration>`, `TIES(FIRST|LAST)` (`parseExpressionAtDepth`). The condition has equality keys and exactly one ordering comparison.
- **42 `interval-join`**: the Allen relation names are the 13 in the reference plus `INTERSECTS` (the parser's error text lists 14). The four column names are positional, written `(lStart, lEnd, rStart, rEnd)`.
- **43 `lateral`**: the parser accepts `left LATERAL fn(args)` and `left LATERAL ( relation )`. The word exposes only the relation form: the right slot is a lane. The function form needs a table-valued function from a script `def`, and a Forge-generated script has none (§6.7). `outer` writes `OUTER LATERAL`. The right lane may read columns of the left row.
- **44 `cross`**: `CROSS` and `CROSS JOIN` (`isWord(operator, "CROSS") && isWord(current, "JOIN")`).
- **Sides.** The `mirror` entries let the editor turn "swap sides" into the mirror operator where that keeps the rows (RELIX-LANES §3). Whether it does is the lanes design's (RELIX-LANES §3); this column only states the algebra. `symmetric` means the same rows; the column order of the result may differ.

### 4.6 Browser availability

| State | Rows | Meaning |
|---|---|---|
| yes | 46 | Runs in the browser build with no known difference. The R0 corpus passes (241 of 248, §12). |
| yes (seed) | 4 (`sample`, `sample-rows`, `shuffle`, `roll`) | Runs. The seeded forms use `java.util.Random`. SP6 probes: `shuffle` and uniform `roll` differ from the JVM, `sample` (both forms) and `roll` with `BY` matched. Without a seed the output is random on both sides. The T11 limit applies and the conformance list records the cases. |
| partial | 1 (`cover`) | Greedy `COVER` runs. `exact = true` is refused at build time (`E_PARAM_INVALID`). |
| no | 1 (`optimize`) | Needs the solver (T13). The word fails at build time with `E_USER`. |

**Counts: 52 rows; 51 usable in the browser (46 plain, 4 with the seed note, 1 partial); 1 not available.** Plus one parameter value (`cover` with `exact`) that is refused.

The two fixes named in T11 (an `Intl.Collator` bridge, size M; a JDK-compatible `Random`, size S to M) are deferred. From the probes the `Random` fix needs only a JDK-exact `nextInt(bound)` and `Collections.shuffle` in the supplement module.

### 4.7 What is not in the table

| `RelNode` kind | Why |
|---|---|
| `RelationNode` | A source (§3.2). |
| `RelationFunctionCall` | A call to a table-valued function. The engine's function SPI has scalar and aggregate functions only (`FunctionLibrary.scalarFunctions`, `aggregateFunctions`). Table-valued functions come only from script `def` statements. Forge writes none (§6.7). |
| `TruthRelationNode` | Sources `relix:unit` and `relix:empty`. |
| `EmptyRelationNode` | Produced by the optimiser. It cannot be written. |
| `RecursiveRefNode` | The source `relix:recur`. |

Statements (`source`, `connection`, `def`, `import`, `env`, `relate`, `namespace`, named relations `N := { }`, `query`) are not operators. The pack generates `source ... from generator`, named relations for shared subexpressions, and one `query`. Everything else is refused on import (§9.2) and cannot be produced by the pack's words.

**Predicates and functions are text.** Predicates (`predicates/*`), scalar functions (`functions/*`) and aggregates (`aggregates/*`) are part of `relix-expr` text. They are not words and not table rows. The built-in function list is in the engine's `relix.functions` relation.

### 4.8 How wrappers and metadata are generated

One file, `packs/relix/gen/operators.json`, holds the table: for each row the word, glyph, keyword, aliases, AST class, arity, slots, parameter list (name, type, constraint, default, shape, help line), sides, mirror, category, browser state, doc key and `see-also` words. `packs/relix/gen/operators.schema.json` validates it.

`npm run gen:relix` (R2b) reads it and writes:

- `packs/relix/vocab/relix.fth`: one FL word per row, each with `META:` clauses. The words call one private primitive, `_node`, which builds a tree node. The file starts with the Apache-2.0 header and a "generated, do not edit" line. **The file is `relix.fth`, not `relix-ops.fth`** (amended at Gate T1, 2026-11-24; PACKS.md PK23 and PQ15): one `.fth` file belongs to one vocabulary and is named after it, and the generator writes it whole. The sources and terminals of §3.2 and §3.6 are words of the same vocabulary `relix`, so they are in this file too. They are written by hand in `packs/relix/gen/words.fth`, and the generator copies that file into `relix.fth` after the header, so that nobody edits the generated file.
- `packs/relix/gen/printer-table.json`: for the session, the spelling and the parameter order of each row, so that printing a node needs no FL.
- `packs/relix/gen/help-source.json`: the doc key, the `use-when` text and the parameter help of each row, for §10.

The generated `.fth` is **committed**. The vocabulary scanner (RECIPES §2.4) and the catalogue build read plain files, and a reviewer sees every change as a diff. CI runs `npm run gen:relix -- --check` and fails if regenerating changes a file.

A generated word looks like this (shape only; the real text is the generator's):

```forth
\ Copyright 2026 Darkcollective, LLC. Licensed under the Apache License, Version 2.0.
\ GENERATED from packs/relix/gen/operators.json. Do not edit.
IN: relix

: select ( r:ext{relation} cond:ext{relix-expr} -- ext{relation} )
  "Keep the rows for which a condition holds." doc
  "Relix: rows" category
  "select" _node ;

META: select
  use-when "You want only the rows that meet a condition." ;
  param cond "A condition on each row, such as amount > 100." ;
  see-also relix:project relix:top ;
;
```

### 4.9 Where the table lives

**Decision: in Forge, until Relix publishes it** (RX11).

- The table is checked against the engine, so a stale table is caught by tests, not by users (§12.2): every concrete `RelNode` kind has a row or an entry in §4.7, every keyword is in `Lexer.reservedWords()`, and every row's reference "Syntax" example parses and prints.
- `relix-web` contains an exhaustive pattern switch over the sealed `RelNode` hierarchy (the import helper, §9.2). A new node kind in a Relix release is then a compile error in `relix-web`, which is the earliest possible signal.
- The ask to Relix is a `relix.operators` catalog relation (TOOLKIT §8.2, Q1): `name`, `glyph`, `keyword`, `aliases`, `node_kind`, `arity`, `slots`, `parameters` (names, types, shapes), `doc_key`. It is useful to every tool that builds queries, not only Forge. It lands after 1.0 (the freeze, TOOLKIT §2.6). When it exists, WP C2 generates the same `.fth` from it and a test requires that the output equals the hand-fed table.
- Until then, the first draft of `operators.json` is produced by a one-off script from the `RelNode` kinds and the reference Syntax blocks, then edited by hand. The hand edits (help lines, categories, shapes) stay in Forge in any case, because they are Forge's UI words; the Relix catalog would supply only the structural columns.

---
## 5. The value mapping

This section completes TOOLKIT §8.4. There are two places where values cross: **table cells** (a `table` registered as a Relix source, and a query result turned back into a `table`), and **scalar arguments and results** of `fl.*` functions (§6). The rules are the same where they can be. Where they differ, the table says so.

The engine has 11 value kinds (`relix-value`, the sealed `Value`): `NumberValue` (`BigDecimal`), `StringValue`, `BooleanValue`, `NullValue`, `StructValue`, `ArrayValue`, `DateValue`, `TimeValue`, `TimestampValue`, `ZonedTimestampValue`, `DurationValue`. Column types are `ScalarType`: `ANY`, `STRING`, `NUMBER`, `BOOLEAN`, `DATE`, `TIME`, `TIMESTAMP`, `DURATION`, `TIMESTAMPTZ`. There is no bytes type, and Relix adds functions, not value types (ADR-0026).

FL has nine tags (`bytes str int num bool list quot record file`, LANGUAGE §3.1) and, in v0.2, no null. From v0.3, JSON `null` is the value of the `ext` kind `null`, with the core words `null` and `null?` (LANGUAGE-0.3.md §7, approved at Gate T1 on 2026-11-24). Its coercions are fixed (LANGUAGE §4.2): `str` to `bytes` is UTF-8, `bytes` to `str` is strict UTF-8, `int` to `num` is exact, `num` to `int` is exact.

### 5.1 Relix to FL

| Relix value | `fl.*` argument (FL value) | `table` cell after `relix:run` | Notes |
|---|---|---|---|
| NUMBER, integral (`stripTrailingZeros().scale() <= 0`) | `int` (a `bigint` beyond 2^53 - 1) | `int` column | Scale is not kept: `5.00` arrives as `5`. Relix itself does not use scale for identity or order (`NumberValue.equals`), only for display. |
| NUMBER, not integral | `num`, the nearest double; `rat` when the slot is declared `ext{rat}` and the symbolic pack is on (§5.5) | `num` column when every value of the column round-trips through the shortest decimal form of its double; otherwise a `str` column holding the decimal text, `origin` `NUMBER` (the draft also promised a run warning "decimal precision kept as text"; **no run warning is given**, because a primitive has no warning channel in the build. Since 2026-12-07 (rx5) the page shows the note "decimal precision kept as text" itself: under the summary of the table viewer, with each such column header linked to it, and on the "Data here" line when the value at the end of the pipeline is such a table. The page reads `origin` `NUMBER` on a `str` column from the header of the table's text form; owner decision 2026-12-07, no change to `packages/*`; R4) | The bridge hands FL a tagged value (`int` or `num`) and FL's own coercions do the rest: a non-integral NUMBER given to an `int` slot is `E_COERCE` (LANGUAGE §4.2). |
| STRING | `str` | `str` column | Lossless. Relix strings are Java strings (UTF-16), so are FL strings. A lone surrogate is kept; FL refuses it only when it encodes it to bytes. |
| BOOLEAN | `bool` | `bool` column | |
| NULL, top-level argument | no FL call; the result is NULL (§5.4) | null mask bit | |
| NULL, inside a struct or array | `ext{null}`, as the value of the `record` field or the `list` element (§5.4) | inside the JSON text as `null` | Amended at Gate T1, 2026-11-24 (it was refused with `E_COERCE`). |
| STRUCT (`StructValue`, ordered map) | `record` (same keys, values mapped recursively) | `json` column (D2 ask), canonical JSON, keys in the struct's order | A struct with two keys that differ only in case crosses (FL keys are case-sensitive). |
| ARRAY (`ArrayValue`) | `list` (elements mapped recursively) | `json` column | |
| DATE | `str`, ISO `2026-11-23` (`LocalDate.toString`) | `str` column, `origin` `DATE` | Until Forge has a date value (TOOLKIT §8.4). |
| TIME | `str`, ISO `13:40:00` | `str`, `origin` `TIME` | |
| TIMESTAMP | `str`, ISO instant `2026-11-23T10:00:00Z` (`Instant.toString`) | `str`, `origin` `TIMESTAMP` | |
| TIMESTAMPTZ | `str`, ISO with offset (`ISO_OFFSET_DATE_TIME`) | `str`, `origin` `TIMESTAMPTZ` | |
| DURATION | `str`, ISO-8601 duration as `DurationValue.asDisplayString` writes it (`P1Y2MT12H`) | `str`, `origin` `DURATION` | The R0 shim's `U:months/duration` cell code is a stand-in and is not used. |
| A bytes carrier (§5.6) | `bytes` | `str` column of lowercase hex, `origin` `BYTES` | Recognised only where an FL slot is `bytes`, or in a result column whose cells are all carriers. |

A result column whose declared type is `ANY` (an open schema, a `WHY` provenance column, `COLLECT`, `TREE`) is typed by its cells: if every non-null cell is one kind, that kind's column; otherwise a `json` column with `origin` `ANY`.

### 5.2 FL to Relix

| FL value | `fl.*` result (Relix value) | `table` cell registered as a source | Notes |
|---|---|---|---|
| `int` | NUMBER, scale 0 | column type NUMBER | `bigint` values are exact. |
| `num` | NUMBER from the shortest decimal text of the double (`0.1` stays `0.1`) | NUMBER | FL raises `E_RANGE` for non-finite results, so NaN and infinity never cross. `-0` becomes `0`. |
| `rat` (symbolic pack) | NUMBER when the denominator divides a power of ten; otherwise `E_COERCE`, `reason: "not a terminating decimal"` | not a column type | §5.5. |
| `bool` | BOOLEAN | BOOLEAN | |
| `str` | STRING | STRING, or the type in the column's `origin` (DATE, TIME, TIMESTAMP, TIMESTAMPTZ, DURATION), parsed as ISO text | A cell that does not parse under its `origin` type is a registration error (`E_COERCE`, with the column and row). |
| `bytes` | the bytes carrier (§5.6) | a column with `origin` `BYTES` registers as the carrier; any other `bytes` data is not a table cell | |
| `list` | ARRAY, recursively | from a `json` column: parsed JSON | |
| `record` | STRUCT, keys in insertion order, recursively | from a `json` column | Two keys that differ only in case are refused (`E_COERCE`), because Relix field lookup is case-insensitive (`StructValue.field`) and would pick one silently. |
| `quot`, `file` | not mappable | not mappable | An op that returns one is not exposed (§6.3). |
| `ext{table}` | ARRAY of STRUCT, one struct per row (§6.7) | not a cell | Table-valued words only. |
| `ext{null}` | NULL, as the value of a `record` field or a `list` element, or as the whole result | not a cell (a null cell is the null mask) | The one `ext` kind besides `table` that crosses (§5.4). A NULL top-level argument still returns NULL with no FL call. |
| other `ext` kinds | not mappable | not mappable | |

**Numbers in transfer.** In v1, NUMBER cells cross the TeaVM boundary as decimal text, both ways. That is exact by construction and is what R0 did. Shipping `Float64Array` columns would be faster, but it needs TeaVM's `Double.toString` to give the same shortest form as JavaScript's, which nothing has tested. R1a measures both and may switch only after the conformance suite (§12) passes with typed arrays.

### 5.3 Tables in both directions

A `table` becomes a Relix source with a declared schema: column type NUMBER for `int` and `num`, STRING for `str`, BOOLEAN for `bool`, the `origin` type where one is set, and ANY for a `json` column (each cell parsed into a struct or array). The registry is the engine's `GeneratorRegistry`, as in R0's shim (`source T from generator { name: "T" }`); R1a replaces per-call JSON with registering a table once per run.

A result becomes a `table` by §5.1. The null mask comes from NULL cells. The result keeps the column order and names of the engine's result schema.

### 5.4 NULL

- **FL v0.2 has no null** (LANGUAGE §3.1). **FL v0.3 holds JSON `null` as `ext{null}`** (LANGUAGE-0.3.md §7, Q14, approved at Gate T1 on 2026-11-24). A typed slot rejects it with `E_TYPE`; only `any` and the containers carry it.
- **The engine does not skip NULL arguments.** `OperandEvaluator.invoke` evaluates every argument of a `StrictScalarFunction` and calls it, NULLs included; "strict" there means "arguments evaluated first", not "NULL in, NULL out". Built-in functions check for NULL themselves (for example `UCase`: "NULL in → NULL out"). SP6 confirmed this on the spike: a host function was called with a NULL argument. R0 §2 (criterion 8) says "NULL in gives NULL out without a call"; that was the behaviour of its JavaScript test function, not of the engine.
- **So the bridge implements strictness.** If any argument of an `fl.*` call is NULL, the bridge returns NULL and does not call FL. This is TOOLKIT §8.4's rule, enforced in the Java library (§6.5), so a NULL never reaches FL.
- **Nested NULLs** (a struct field or array element that is NULL) map to `ext{null}` and back. A STRUCT field or ARRAY element that is NULL arrives in FL as `ext{null}` inside the `record` or `list`. An `ext{null}` inside a `record` or `list` that an `fl.*` function returns becomes a NULL field or element. This replaces the earlier rule that refused a nested NULL with `E_COERCE` (amended at Gate T1, 2026-11-24; LANGUAGE-0.3.md §21). The top-level rule above is unchanged: a NULL argument returns NULL and FL is not called.
- **Tables carry nulls** in the null mask, in both directions.

### 5.5 `rat` when the symbolic pack is on (TOOLKIT Q5)

**Decision: yes, narrowly** (RX9). A finite decimal is a rational, so the mapping is exact in one direction and partial in the other.

- NUMBER to `rat` (unscaled value over 10^scale, reduced) happens **only where the FL slot is declared `ext{rat}`**. It is chosen by the declared type, never by the value. Without the symbolic pack nothing changes.
- `rat` to NUMBER is exact when the reduced denominator has no prime factor other than 2 and 5. Otherwise `E_COERCE` with a hint to approximate first (the symbolic pack's `>num`).
- Table columns do not get `rat`. A table column of rationals is not planned in D2.
- **As built (R9a):** `rat` goes through a `RatCodec` that the symbolic pack supplies. No such pack exists yet (T56 deferred it), so without a codec a `rat` slot or result is `E_COERCE`.

Why: it gives the symbolic pack exact arithmetic on Relix decimals without a lossy double in between, and it costs nothing when the pack is off.

### 5.6 Bytes (TOOLKIT Q3)

**Decision: a tagged struct, `{ bytes_hex: "<lowercase hex>" }`** (RX8). Not plain hex text.

- **Inputs.** An FL `bytes` slot accepts a Relix STRING (FL's own `str` to `bytes` coercion, UTF-8) or the carrier struct (decoded from hex). So `fl.base64.encode('hello')` works on text.
- **Outputs.** An FL op that returns `bytes` returns the carrier. `fl.hex.encode(fl.sha2.sha256(x))` composes: the digest travels as the carrier and `hex.encode` receives exact bytes.
- **Why not hex text.** With hex text as the carrier, an FL `bytes` slot that receives a STRING cannot tell text from hex. `fl.hex.encode(fl.sha2.sha256(x))` would hex-encode the hex text, silently. A struct is a different value kind, so the bridge always knows.
- **Why this field name.** It must be writable in Relix, so a user can read it: `fl.base64.decode(x).bytes_hex`. A `$` field (the vector format's `{"$bytes": ...}`) cannot be written in Relix, because `$` starts a parameter token (`Lexer.parameterToken`).
- **Text.** A user who wants text writes `fl.text.from_utf8(...)` or any FL op whose output is `str`. The bridge never guesses text from bytes.
- **In tables.** A result column whose cells are all carriers becomes a `str` column of hex with `origin` `BYTES`, so a later `relix:from` restores the carrier.

### 5.7 What is kept and what is lost

| Crossing | Lost |
|---|---|
| NUMBER to `int` | scale (display only) |
| NUMBER to `num` | digits beyond a double's precision; the table path keeps them as text instead |
| dates and times to `str` | the type, unless `origin` carries it back |
| STRUCT to `record` | nothing (order is kept by insertion) |
| `num` to NUMBER | nothing (shortest decimal) |
| `record` to STRUCT | refused when keys collide case-insensitively |

---

## 6. FL from Relix: the `fl` function library

### 6.1 What it is

A `FunctionLibrary` (`relix-function`) named `fl`, built per run by the session and passed to the engine with `FunctionCatalog.of(builtins, fl)`, as R0's shim does. Priority 0: its names never collide with built-ins, because no built-in has a dot in its name (`relix-function-builtin`). It offers scalar functions only; the SPI has no table-valued functions (§6.7).

The same library is offered on the JVM by `relix-fl` (TOOLKIT §8.7, J2), with the same names and the same mapping, so a script that runs in Forge runs in JVM Relix with `relix-fl` installed.

### 6.2 Naming (TOOLKIT Q2): decided

**Decision (RX7): an FL op `vocab:word` is the Relix function `fl.<vocab>.<word>`, with every `-` in either part written `_`.**

| Forge op | Relix call |
|---|---|
| `base64:decode` | `fl.base64.decode(payload)` |
| `hex:encode` (parameters `delimiter`, `case`) | `fl.hex.encode(x)`, `fl.hex.encode(x, 'colon', 'upper')` |
| `url:decode` | `fl.url.decode(q, true)` |
| `aes-kw:unwrap` | not exposed: it has a `key` parameter (§6.3) |
| `asn1-dump:...` (a vocabulary with a hyphen) | `fl.asn1_dump.<word>(...)` |
| a user word `user:tidy` | `fl.user.tidy(x)` |

Reasons:

1. **It parses, today, with no engine change.** SP6 ran it on the spike's JVM build: the parser reads a dotted name followed directly by `(` as one function name (`RelAlgebraParser.parseOperandFromNameToken` loops over `.`), and `FunctionCatalog` looks it up by the whole lower-cased name. `fl.base64.decode(x)`, `fl.hex.to_bytes(x)` and three-part names with reserved words as later parts (`fl.lines.sort`, `fl.set.union`, `fl.text.top`) all resolved and ran.
2. **It does not clash with columns.** With a relation named `fl` that has a column `base64`, `π fl.base64 (fl)` read the column and `π fl.base64.decode(fl.base64) (fl)` called the function. The call needs `(` immediately after the name; with a space the parser refuses it ("Expected end of input"). The completion helper writes it without a space.
3. **It is reversible without a table.** Split on the dots, turn `_` back into `-` where the catalogue has the hyphen. The flat form `fl.base64_decode` (TOOLKIT §8.4's example) is ambiguous: vocabulary names may contain hyphens (`[A-Za-z][A-Za-z0-9_-]{0,63}`, RECIPES §2.3), so `a-b:c` and `a:b-c` both flatten to `fl.a_b_c`.
4. **It keeps FL's own structure.** `base64:decode` and `fl.base64.decode` are visibly the same thing. The prefix `fl.` keeps the whole library out of the way of future Relix built-ins (a Relix `BASE64` would not collide) and is easy to search for.
5. **The alternatives fail.** `fl:base64:decode` does not lex: SP6's probe got "a column is named with expr -> name, not name: expr". `fl::x` fails the same way. Backticks are not accepted inside a dotted call. UpperCamel names (`FlBase64Decode`) lose the structure and collide case-insensitively.

Rules: lookup is case-insensitive (`FunctionSignature.canonicalName`), so `FL.Base64.Decode` works; the canonical spelling is lower case. A Forge name with a character outside `[A-Za-z0-9_-]` is not exposed and is listed in the generation report. Two ops that map to one name after lower-casing fail the build that generates the library list. Aliases are not exposed: one name per op.

### 6.3 Which ops are exposed

An op is exposed when all of these hold:

1. It is a catalogue op (RECIPES §2.2) in the current runtime: core, an enabled pack, or a user unit.
2. Its data input is `bytes`, `str`, `int`, `num`, `bool`, or `ext{rat}` with the symbolic pack on.
3. Every other parameter is `str`, `int`, `num`, `number`, `bool`, `choice`, `toggle`, `regex` or `charset`. **`bytes` is not in this list, so an op with a `bytes` parameter is excluded** (reason `param-type`; four ops, five parameters: `gost3410:sign` and `gost3410:verify`, `sm2:decrypt` and `sm2:encrypt`, whose keys are `bytes` but not `key`-typed). Whether `bytes` should be allowed is an open question (RQ9, §14). **An op with a `key` parameter is not exposed**: a Relix expression is plain text in a pipeline, and a key written there would travel in share links (RECIPES §7.4, LANGUAGE §10.14).
4. Its output is `bytes`, `str`, `int`, `num`, `bool`, `list`, `record`, or `ext{table}` (table-valued, §6.7).
5. It has no `+random` or `+time` effect. A Relix optimiser may deduplicate or hoist a call it believes deterministic; exposing a non-deterministic op would need the `STABLE` or volatile property and a test of what the optimiser does with it. Excluded in v1. `+async` ops are fine, because FL runs outside the engine (§6.5).

Each exposed op becomes a `StrictScalarFunction` with:

- `name` as in §6.2;
- parameters: the data input first, then the op's parameters in order, with the FL parameter names (`ParameterDefinition`);
- `Arity.between(required, total)`: parameters with a default may be left off from the right. **Built, with a limit:** the engine shim registers one fixed argument list per name, so every parameter is required in the call and an FL parameter with a default cannot yet be left off (R9a, R9b). The function records `required` and `total` for when the shim can register a range. Until then a call writes every argument, defaults included;
- return type from §5.2 (`ANY` for `list`, `record`, carriers and tables);
- properties `PURE` and `DETERMINISTIC` for ops with no effects;
- category `fl`, so `relix.funcs("fl")` lists them;
- doc key `fl/<vocab>/<word>`, answered by `FunctionLibrary.documentation` from the op's `doc` text (plain text, §10).

Choice parameters are passed as STRING literals and `bool` parameters as BOOLEAN literals, and FL checks them at the call (`E_PARAM_INVALID`). (A `toggle` parameter in FL is a bytes parameter with an encoding. The boolean type is `bool`, which is what the Relix flags of §4 use.)

**Registration is lazy.** The session scans the printed script for `fl.` names and registers only those. A run does not build hundreds of signatures, and the engine's `relix.functions` shows only the ones in use. An `fl.*` name that is not an exposed op is the engine's "Unknown function" error, at its position (§7). The completion helper lists all exposed ops from the catalogue.

### 6.4 User words and promoted pipelines

User words (vocabulary `user`, untrusted, PLAN §5) and pipelines promoted to words (PLAN §3.6) are catalogue ops once they have a `doc` and a `category` (RECIPES §2.3), and the rules of §6.3 apply to them unchanged: `fl.user.<word>`. They run under the run's limits like every other op. A shared pipeline that calls `fl.user.x` works only where `user:x` exists, exactly like an op step that names `user:x` (`unknown-op` otherwise).

### 6.5 Calling FL from a synchronous engine: discover, batch, replay

T14 decided: synchronous callbacks only, with batching. TOOLKIT §8.4 sketched "the planner hoists FL-function columns". Hoisting works only for calls whose arguments are source columns or constants; it does not work for a call over a join result, an aggregate or another call. This section specifies a protocol that needs no hoisting and no engine change (RX6).

**The Java side.** Each `fl.*` function is a `StrictScalarFunction` backed by a cache in the shim:

1. If any argument is NULL: return NULL (§5.4).
2. Encode the arguments as a key (function name, then each argument's tagged text, length-prefixed).
3. On a hit: return the cached value, or, for a cached FL error, record the error as **read** and return NULL.
4. On a miss: record the key in the run's **miss set** and return NULL as a placeholder.

**The TypeScript side** (the session, in the run Worker):

```
round = 0
loop:
  result = engine.run(script, tables)           // synchronous
  if result.misses is empty:
     if result.errorsRead is not empty: fail with the first error read (§7.5)
     else: return result
  if ++round > maxRounds: fail E_LIMIT_STEPS (detail: "fl rounds")
  for each function in result.misses:           // one FL run per function
     values = await fl.mapColumn(op, argument columns)
     engine.fill(function, keys, values)        // results or errors, per key
```

**Why it is correct.** A placeholder is substituted only on a miss. A round with no misses therefore saw no placeholder: every value it computed is the value the query defines, and an FL error it read is a real error. A round with misses may compute wrong values, take wrong branches or raise engine errors; all of that is discarded, and its engine errors are ignored. Each round adds at least one cache entry, and a call whose arguments depend on other calls is resolved one level per round. A query with no nesting finishes in two rounds (discover, then run). FL ops are deterministic (§6.3 rule 5), so a cached value is the value a direct call would give.

**The batch.** One FL run per function per round. The bridge calls the op's word once per distinct argument tuple, deduplicated, so 10,000 rows with 300 distinct values cost 300 FL calls. **As built, each tuple is one `ForgeRuntime.call`,** not one VM run mapped over the column (R9b); the count of FL calls is the same, and a single-run `map` stays an optimisation. The calls use the run's runtime (the worker hands it over in `activate`), trust level and limits; their VM steps count towards the run's `maxSteps`, and they poll the run's abort flag like any FL code.

**Costs (estimates, to be measured in R9).** Each round runs the engine once: about 0.1 to 0.4 s for 10,000 rows (R0 §7). A one-level query pays about two engine runs plus the FL batch. R0 measured a synchronous host call at about 5 microseconds per row (criterion 8), and the cache lookup is of that order.

**Limits.** `maxRounds` 8, `maxFlCalls` 200,000 distinct tuples per run (both as built). Past either, the run fails (§8). **`maxRounds` counts fill rounds, not engine runs.** A fill round is one pass of the loop above that finds misses, calls the functions and refills the cache. Nested calls resolve one level per round, so a query whose calls nest to depth d needs d fill rounds and d + 1 engine runs (the last run has no misses). With `maxRounds` 8 the loop allows 8 fill rounds and up to 9 runs, and a query nested deeper than 8 levels fails with `E_LIMIT_STEPS` (`detail` "fl rounds"). Past `maxFlCalls` the engine refuses the tuple and the run fails. A run keeps what it has called, so a second query over the same values calls nothing.

**Later optimisation.** Calls whose arguments are only source columns and constants can be computed before round one, which saves the discovery round. That is the hoisting TOOLKIT §8.4 describes, kept as an optimisation, not a requirement.

### 6.6 Errors from FL inside a query

See §7.5.

### 6.7 Table-valued FL words

The engine's function SPI has no table-valued functions: `FunctionLibrary` offers `scalarFunctions` and `aggregateFunctions` only, and a table-valued function comes only from a script `def ... : RELATION` (reference `language/def-relation.md`). Forge does not generate `def`s.

So a word whose output is `ext{table}` (for example a parser `( bytes -- table )`) is exposed as a scalar function that returns an ARRAY of STRUCT, one struct per row with the columns as fields. Relix's `μ` turns it into rows:

```
μ rows (π id, fl.csv.parse(payload) → rows (Uploads))
```

The fields are then read with the dotted form (`rows.amount`, reference `literals/struct-construction.md`). For `LATERAL`, the same works by putting the call in the right lane's projection. Each call's table is limited to `maxRowsPerCall` 10,000 rows (proposal).

Words that take a `table` as input are not exposed: Relix has the algebra for tables, and the result can be run and passed to Forge words instead.

---

## 7. Errors

All errors are `ForgeError`s with existing codes (LANGUAGE §11.1). **No new error code is added** (RX13): `ErrorCode` is a closed, frozen union of 34 codes, and the existing ones cover every case. Every Relix error carries `detail.source = "relix"` and `detail.relix = { kind, message, line?, column? }`, where `message` is the engine's text (plain text, shown with `textContent`).

### 7.1 Where Relix errors come from

| Source in the engine | Type | Position | Forge code | Path |
|---|---|---|---|---|
| Clause syntax check at build (§2.3.1) | `ParseException` (`line`, `column`, `found`) | start only | `E_COERCE` (`from: "str"`, `to: "relix-expr"`, `reason`) | the building step, `.../params/<name>` |
| Script parse at a terminal | `LangParseException` (`line`, `column`) | start only | `E_COERCE` (for `relix:parse` text) or `E_INTERNAL` (generated text failed to parse: a pack bug) | the node's step (§7.3) |
| Analysis | `SemanticError` list (`line`, `column`, `message`, `severity`) | start only, 0 when none | `E_PARAM_INVALID` (`param`, `constraint: "relix"`, `value`) when the position maps to a parameter; otherwise `E_USER` | the node's step and parameter |
| Analysis warnings | `SemanticError` with `Severity.WARNING` | start | not an error: a run warning on the step | the node's step |
| Boundedness | refusal at plan time (an unbounded input under a blocking operator) | none | `E_USER` (`reason: "unbounded"`) | the node's step |
| Solver missing | `NoSolverInstalledException` | none | never reached: `optimize` and `cover exact` are refused at build (§4.6) | |
| Execution | `EvaluationException` (message, no position) | none | `E_USER`, or the limit codes of §8 when the message is a budget refusal | the terminal step; the node's step when the message names an operator |
| Cancellation | `EvaluationException("query cancelled")` (patch 0006) | none | `E_ABORTED`, or `E_LIMIT_TIME` when the deadline caused it | the terminal step |
| An FL error in an `fl.*` call | an FL `ForgeError` from the batch | | the FL error's own code (§7.5) | the step whose clause calls the function |

### 7.2 Spans

Relix gives the start of a construct only (`SourceLocation` is file, line, column; `ParseException` and `SemanticError` likewise). The pack reports `detail.span = { start, end }` in code points inside the parameter text. `start` is from Relix. `end` is the end of the token at `start`, found with the engine's lexer, and is marked `approximate`. Span ends are on the list of asks to Relix (§14, RQ4).

### 7.3 Mapping a position to a step and parameter

The pack writes the script itself, so it knows where every node and every parameter text sits. While printing (§9.1), the printer records a **script map**: for each node, its range in the script and its `origin` (the pipeline step path); for each `relix-expr` parameter, its range. An engine position (line, column) becomes a script offset, then the innermost range that contains it, then `path = <origin>/params/<name>` and the offset inside the text. A position in generated text outside any parameter (a keyword, a source declaration) maps to the node's step without a parameter.

For a slot step, the path follows the slot paths of RECIPES-1.2 §5.3 (`/steps/4/right/steps/2`, `/steps/1/step/steps/0`; RELIX-LANES §8).

### 7.4 Pack-level errors

| Case | Code |
|---|---|
| Two different tables with the same Relix name in one relation | `E_PARAM_INVALID` (`param: "name"`) at the second `relix:from` |
| A `tab` leaf names no input tab | `E_PARAM_INVALID` (`param: "tab"`) at the step that built the leaf |
| A free name in a `relix:parse` expression (or `fromText`) matches no input tab | `E_PARAM_INVALID` (`param: "tab"`, `reason: "no-such-input"`, `detail.tabs` the names available) at the step that wrote the expression, at run, schema and count (done 2026-12-07, rx1). A name inside a clause (an `IN` subquery) is not found, so it is not checked. |
| `relix:recur` outside a `step` slot (the pipeline validator catches it first as `bad-position`; this is for hand-written FL) | `E_PARAM_INVALID` at build |
| `relix:recur` with a `name` that matches no enclosing `relix:fix` or `relix:iterate` | `E_PARAM_INVALID` (`param: "name"`) at build |
| `cover` with `exact` | `E_PARAM_INVALID` (`param: "exact"`, `constraint: "not in the browser (T13)"`) |
| `optimize` | `E_USER` at build, message naming T13 |
| A relation over the node or text limit | `E_LIMIT_VALUE` |
| The engine chunk failed to load | `E_INTERNAL`, with the load error; the run can be retried |

### 7.5 An FL error inside a Relix function

When the batch runs an op on one argument tuple and FL raises (for example `E_COERCE` from `fl.base64.decode` on text that is not Base64), the bridge stores the error for that key. The protocol of §6.5 fails the run only if a round with no misses **reads** that entry, so an error on a row that the final query never reaches does not fail the query. The run then fails with:

- `code`: the FL error's code (`E_COERCE` here), unchanged;
- `path`: the step whose clause contains the call (the first in printing order, from the script map);
- `detail`: the FL error's detail, plus `via: "relix"`, `function: "fl.base64.decode"`, and `arguments` (each cut to 80 code points; secrets cannot appear, because no `key` parameter is exposed).

An error is not turned into NULL. A row-level "try" form (NULL on failure) would be a separate function family; it is not in v1 (RQ8).

---

**Loading the vocabularies of `fl.*` calls (ex2, 2026-12-07).** The page decides which vocabularies the run Worker loads from the op steps of the pipeline, so a call such as `fl.charset.decode(...)` inside a Relix parameter used to fail with "Unknown function" unless some step used that vocabulary. `neededVocabs` (`apps/web/src/bake/closure.ts`, `flCallVocabs`) now reads the parameters the catalogue declares as `relix-expr`, in every step including slot lanes, finds `fl.<vocab>.<word>(` and adds the vocabulary, matching `_` against the catalogue's own names so that `fl.my_vocab.word(` loads `my-vocab`. A name the catalogue does not know is left out, and the engine reports it as before. The vector harness loads every vocabulary, so it never showed the problem.

**The field check declares the FL functions (ex3, 2026-12-07).** The schema tier of the field check (`schemaCheck`, `packs/relix/src/ui/check.ts`) opened a session and ran `schema` on the clause without declaring the `fl.*` functions it calls, so a parameter that the run ran correctly showed "Check: Unknown function: 'fl.base64.decode'". It now declares them with `declareFl`, the same call the run uses, before `schema`. A name that is not an exposed op is still reported at its position. With no exposure report (no runtime handed over yet) an error that names an `fl.*` call is dropped, and so is the whole answer if declaring fails: the check says no more than it knows. The e2e tests of the Examples page and of the sessionize example now also assert that no parameter field shows a "Check:" error.

## 8. Limits and cancellation

### 8.1 Limits

The run's limits (RECIPES §8.6) still apply to everything FL does. The engine's own work is bounded by the engine's own knobs, which already exist in `ExecutionContext` (`relix-processor`): `maxFixpointRounds`, `maxMaterializedRows`, `maxProcessedRows`, `timeout`, `cancellation`. `relix-embed`'s `Relation.context` sets all of them from its session; R0's shim used `QueryExecutor.executeOptimized`, which builds its own context and sets none of them except the 10-million-row materialisation default. **R1a must build the execution context itself** (as `Relation.context` does) so that these limits apply.

| Limit | Forge side | Engine knob | Default (proposal, estimate) |
|---|---|---|---|
| Input cells | sum of rows times columns of all leaf tables | checked by the session before registering | 2,000,000 cells untrusted (estimated 100 to 200 bytes a cell in the engine heap, so 200 to 400 MB; R1a measures it and sets the number) |
| Rows one blocking operator may buffer | | `maxMaterializedRows` | 1,000,000 untrusted (the engine's own default is 10,000,000, sized for a JVM) |
| Rows passed between operators | | `maxProcessedRows` (`WorkBudget`) | 50,000,000 untrusted. Deterministic: the same query on the same data charges the same count. |
| Fixpoint rounds | | `maxFixpointRounds` | 10,000 untrusted (the engine's default is unlimited) |
| Time | the run's `maxMillis` (10,000 ms untrusted) | `timeout`, set to the time left in the run | time left |
| Result rows | `relix:run limit` | the session stops pulling | 100,000 untrusted |
| Result size | `maxValueBytes`, `maxTotalBytes` | | the `table` is metered when produced |
| FL batch | the run's `maxSteps` | | shared with the run |
| FL rounds and calls | | | `maxRounds` 8, `maxFlCalls` 200,000 |

Trusted runs use the larger of each pair, as RECIPES §8.6 merges limits (`effectiveLimits`). A caller can only tighten.

Engine refusals map to codes: a materialisation or processed-rows refusal is `E_LIMIT_TOTAL`, a timeout is `E_LIMIT_TIME`, too many fixpoint rounds is `E_LIMIT_STEPS`, too many input cells is `E_LIMIT_TOTAL`, too many result rows is `E_LIMIT_VALUE`. The session tells them apart by the exception's message, which is fragile; a structured reason on `EvaluationException` is on the ask list (RQ4).

### 8.2 Cancellation

The run already has three layers (RECIPES §8.5): a cancel message that aborts the VM, a per-run `SharedArrayBuffer(4)` flag (`Atomics.store(flag, 0, 1)`) polled by the VM, and a watchdog that terminates the Worker. The pack uses all three and adds nothing on the page.

1. **During an FL batch** the VM is running, so the existing flag and message stop it.
2. **During an engine run** the VM is blocked in one synchronous call. The session sets the engine's poll to read **the same per-run `Int32Array`** (R0's `self.relixCancelFlag` read `Atomics.load(flag, 0) === 1`, the same encoding). With patch 0006 the engine's own `QueryCancellation.check()` consults the poll (every 512th check in R0's shim); without it the poll is read only while sources are read. R0 measured a stop 1 to 5 ms after the flag was set, with the Worker still usable (criterion 7). The session maps the stop to `E_ABORTED`.
3. **The deadline.** The engine's `timeout` stops it at the run's deadline, checked as rows pass between operators (`WorkBudget`). `E_LIMIT_TIME`.
4. **The watchdog** still terminates the Worker if neither works (a page that is not cross-origin isolated has no flag). The next run loads the engine again: about 1 s of cold start (R0). This is why every engine-running primitive declares `hardKill: true` (§3.1); an untrusted run without one refuses them, as for regex primitives (RECIPES §4.1, §8.6). The catalogue's `needsHardKill` is computed from regex primitives today. RECIPES-1.2 §19.1 (a) extends the rule: a primitive declares `hardKill: true`, and the pack declares it on each primitive that runs the engine. The compiler appends `relix:run` to a pipeline that ends in a relation, and `recipeNeedsHardKill` counts it.

### 8.3 Laziness and timing

Building words cost nothing measurable, so step timings of `relix:` steps are near zero and the terminal (or implicit run) carries the cost. The trace shows this as one `run` step. Per-step row counts (R8) are therefore not a by-product (RQ2).

---

## 9. "View as Relix" and import

### 9.1 View as Relix

"View as Relix" shows the pipeline's relational part as a `.relix` script (RELIX-LANES §5.3; TOOLKIT §8.2, R7). It is printed by the engine.

1. The pack walks the pipeline statically: no run, no data. Each `relix:` step becomes a node; slots become children; table leaves become names.
2. It prints a script: a leaf table is a **bare name** in the query (there is no `source ... from generator` line: the engine's `print` in `script` mode takes free names as they are), `name := { ... };` for a register that holds a relation, and `query { ... };`. A conditioned join is written `(left) ⨝ cond (right)` (§4.5).
3. It hands the text to the engine, which parses it and prints it again with `ScriptPrinter` in the chosen `Spelling` (keywords by default, as `language/spellings.md` recommends for generated code; glyphs on request). Printing is normalised: one statement per line, one spelling (reference behaviour of `ScriptPrinter`).

The view loads the engine chunk on first use. A parse failure here means the pack generated bad text and is a pack bug (`E_INTERNAL` in tests).

**What the text loses.** The engine's printer is faithful to the relational tree (`parse(print(s))` equals `s`, `ScriptPrinter`). The pipeline holds more than that:

| Pipeline content | In the text |
|---|---|
| Byte and text steps before the first Relix step (`input:tab`, `base64` decode, CSV parse) | Left out. The view lists them: "3 steps before `orders` are not Relix". The leaf is named after the tab of the `input:tab` that starts the chain, or the `relix:from` name. |
| Table data | Not included. Leaves are names. The option "include data" (RQ6, yes) writes a `relix:input` tab of at most 200 rows as `name := csv[ ... ];`. The rows are read as `relix:input` reads them (csv, tsv, json, ndjson). **The inline form is CSV, not Markdown**, because the engine's Markdown table has no escape for a bar in a cell, and a body that starts with `|` would be read as Markdown. A table that byte steps produce, or a tab that does not read, is listed as not included, and a cap is listed. |
| Layout: `pipe`, swap state, lanes, Tree positions | Lost. Text has no layout. |
| Step comments, disabled steps, breakpoints, `hash` pins | Lost. (Comments could become Relix comments later; not in v1.) |
| Registers and `return` (RECIPES 1.1) | A register that holds a relation prints as a view; other registers are left out and listed. |
| Parameter spelling | Normalised by the printer (operator spelling, literal forms such as `5.0`). |
| `fl.*` calls | Kept. A header comment lists them: the script runs in JVM Relix only with `relix-fl` installed. |
| Generated names (`T<n>`) | Kept as written. |

### 9.2 Import of a `.relix` script

Import turns a script into a pipeline. It needs the engine to parse.

1. **Parse** with `ScriptParser`. A syntax error is shown with its position and nothing is imported.
2. **Decompose.** A helper in `relix-web` walks the parsed `Script` and returns JSON: statements, and for each relational expression a tree of `{ kind, params, children }` with each parameter printed by the engine's own printer in keyword spelling. The helper is an exhaustive pattern switch over the sealed `RelNode` hierarchy, so a new node kind in a Relix release does not compile in `relix-web` until it is handled (§4.9). `LogicalPlanJson` is not enough for this: it gives each node's `op`, a display `label`, its schema and its children, but not its parameters as separate texts.
3. **Check the statements.** Accepted: `query`; named relations `N := { }`; `source ... from generator`; inline tables. Refused, each listed with its position: `connection`, `source` from database, CSV, JSON, HTTP, Mongo, GEDCOM or log (TOOLKIT T3), `import` (no files), `def` (user functions; v1 does not import them), `relate`, `namespace`, and an `assignment`. `env` and a few other statements are not in the browser grammar, so they are not listed as refused: they are a syntax error with a position and nothing is imported. A refused statement is listed and left out, and the button then reads "Import without N refused". A refused source is offered as "bind `Orders` to an input tab", never done automatically.
4. **Build the pipeline.** The chosen `query` (the last one by default, or the one picked in the import dialog) becomes the main line. At each binary node the left child continues the main line (`pipe: "left"`) and the right child becomes a slot lane. At a `FIX` or `ITERATE` node the base child continues the main line (`pipe: "base"`) and the step child becomes the `step` lane, which starts with `relix:recur`. A named relation is written out where it is used, so **one used twice is duplicated**, and the dialog says so (a saved relation is not made). An inline table is `relix:inline`, a `source ... from generator` is `relix:generate`, and `UNIT` and `EMPTY` are `relix:unit` and `relix:empty`. An expression that has no step (a function call, `empty-relation`, a lateral call, a parameter the operator has no field for such as `UNNEST ... OUTER`, or a node a later engine adds) blocks its query, with the position of the node. A parameter equal to its default is left out, and an optional parameter with no default is written as text, empty for absent (§3.1). A relation name that the script does not define becomes `relix:input tab=<name>`, and the dialog asks which tab it is.
5. **Unsupported nodes.** `optimize` and `cover exact` import as steps that fail at build, with their text kept.

**The round trip (R7's done-when, made precise).** For a pipeline of `relix:` steps and sources only, `import(view(r))` equals `r` after normalising every parameter text through the engine printer and every binary step to `pipe: "left"` (mirror operators swapped back where the original had `pipe: "right"`). Byte steps, layout and the lost items of §9.1 are outside the identity. A golden list of such pipelines is the test. **As built**, the normal form also leaves out every parameter at its default, and the text of every clause is the engine's own (`status = 'paid'` comes back as `status = "paid"`). Outside the identity as well: the format and header of a `relix:input` tab are not in the text, so the dialog asks; a CSV inline table imports with its CSV body, and View as Relix prints it as `csv[ ... ]` again (R14 fixed the printer; it had printed `[ body ]`, which is Markdown).

---
## 10. Help text

The Relix reference pages are the help text (TOOLKIT §8.2, §12). The pack does not rewrite them.

### 10.1 Source

- The pages live in `relix-core`'s `docs/reference` and ship in the `relix-docs` artifact (`relix-docs/build.gradle`: every `**/*.md` except `functions/**` and `README.md`, read through `ReferenceLookup`). Function pages are served by their libraries (`FunctionLibrary.documentation`).
- Forge does not run Gradle. **The extractor is `packs/relix/gen/reference.mjs` in Forge, not a script of `relix-web`** (R10: the placement was changed so that the work could be done in this repository; it can move to `relix-web/scripts/reference.*` unchanged, and Forge would then commit the file it writes). `npm run gen:relix:reference` (optionally `-- --core <dir>`, default `$RELIX_CORE`) reads the pinned `relix-core` tree, refuses any commit but `1758be6` (v1.0.0-rc13), and writes the committed `packs/relix/gen/relix-reference.json`. `gen:relix` and its `--check` read the committed file and never the tree. The file holds, for each doc key: for each doc key, the page as plain text, split into its `#` sections (`Name`, `Syntax`, `Description`, `Technical Description`, `Examples`, `See Also`, and so on). It records the `relix-core` version and commit.
- The page format is the reference's own (`# Name:`, `# Syntax:`, ...), so splitting needs no heuristics.

### 10.2 Into `help.json` and the catalogue

The generator (§4.8) reads `relix-reference.json` and the operator table and writes the `META:` clauses of each generated word. RECIPES §2.7's `buildHelp` then puts them into `help.json` with no change to it.

| Field | From |
|---|---|
| `doc` (catalogue) | The first paragraph of `# Description:`, as plain text, cut at a sentence end to at most 2,000 code points (LANGUAGE §5.9). |
| `use-when` (help) | The operator's line in `operators-by-task.md`, which is already written "in a question's words". At most 160 code points, one line, cut at its first colon when longer. Where the page has none, a short Forge-written line in the operator table. **As built, 28 rows take the task line and 24 operators keep the Forge-written line** (`select`, `project`, `join` and others, which the task list does not name); `help-source.json` records which source each word used, with the relix-core version and commit. |
| `param` help | Short Forge-written labels in the operator table. The reference has no per-parameter text to copy. (As built the same.) |
| `see-also` | The `# See Also:` links of the page, mapped to `relix:` words where a page is an operator page, in the page's order. **As built (2026-12-07, rx4)**: the generator reads them from `relix-reference.json`, and `relix.fth`, `help-source.json` and `fl-exposure.json` are regenerated from the committed file. |
| `link` | None in v1. `link` needs an `https` URL (LANGUAGE §5.9). When the owner names a public URL for the reference, the generator adds one link per page. |
| `examples` (help) | Op vectors with the `example` key (RECIPES §9.1). The generated vectors of §12.3 are all marked as examples, up to the three a word may have (RECIPES §9.1), and hand-written example vectors give every other word at least two. The help example carries the vector's `setup`, `finish`, `inputs` and slot fields (T22; RECIPES-1.2 §10.3). |
| The full page | Shown by the help dialog from `relix-reference.json`, as plain text with `textContent`. Markdown is not rendered (UI.md §4, rule 6): headings and code blocks are shown as plain blocks, with the reference's version, commit and licence under them. **As built** the file is a hashed asset of the app (406 kB, about 117 kB gzip), not a chunk of the pack: `src/files.ts`, the one module that may `fetch`, names it with `new URL`, and it is fetched when help for a `relix:` word is first opened, so the page chunk and the pack total are as before. A word with no page (the 13 hand-written sources and terminals) shows its own doc only. |

**Shown since 2026-12-07 (rx4):** the help loader fetches the help fragment of the pack that owns a word's vocabulary, by the URL in the generated registry, once, when help for one of its words is first opened, and merges its entries into the index that the dialog and the hover help read. A pack word then shows its `use-when` and examples as a core word does, with the page under them. This is generic for any pack. A failed load is not kept (it is tried again on the next open), and a fragment that names a word of another vocabulary is refused. **Done 2026-12-07 (ex2):** the first vector of each word in `relix-ops.test.json` carries `example` (46 words; titles "Reference example: <page name>"), and the hand-written vector of `relix:sessionize`, "Group webhook retries into bursts", is an example that calls FL (`fl.base64.decode`, `fl.charset.decode`). Try it loads the whole example (UI.md, help dialog): the setup, the word with its lanes, then the finish. The help generator (`packages/packs/src/gen/fragments.ts`, `vectorsOf`) read only `vocab/<vocabulary>.test.json`, so `relix-ops.test.json` was ignored; it now also reads `<vocabulary>-<part>.test.json` (a part belongs to an own vocabulary that is a prefix followed by `-`). **Result:** `packs/relix/dist/help.json` holds 47 examples on 46 words (the generator refuses an example that breaks its limits and none did, so none was dropped), up from 1 example; the file grew from 14,879 to 79,205 bytes. Words with no example: the 13 hand-written sources and terminals, and `optimize` (not in the browser). A hand-written example cannot end in a core word such as `table:to-json`, because the generator checks an example's steps against the pack's own catalogue; the sessionize example ends in the table itself. **Done 2026-12-08 (xl3):** every generated vector is an example, up to three for a word (a word may have no more; `window` has five vectors, so its last two stay plain vectors): 62 of the 64, titled "Reference example: <page name>" for a word's first and "Reference example 2: <page name>" for the next. Hand-written example vectors in `vocab/relix.test.json`, with realistic small data and expectations read from the engine, give every other word two: the sources and terminals (`relix:inline`, `generate`, `unit`, `empty`, `from`, `run`, `explain`, `schema`, `optimized`, `parse`, `>text`, `why`), `fix`, `iterate`, `lateral`, `rename`, and a second example for each word that had one generated vector. **Result:** `packs/relix/dist/help.json` holds 128 examples on 62 words (61 words with two or three, up from 1 example on 1 word before ex2 and 47 on 46 after it), and it grew from 79,196 to 185,246 bytes; the pack total stays within its 1,500 kB budget. Words with fewer than two: `input` has none, because its examples need named input tabs, which Try it does not create (`apps/web/src/ops/try-it.guard.test.ts` refuses them); `pivot` has one (the engine reports a pivot's result with no named columns, so a second example would show an empty table), `optimize` and `recur` have none (`optimize` is not in the browser; `recur` is a step inside the lane of `fix` or `iterate`, which show it). Examples that call a core word before the pack's own (`csv:parse` before `relix:from`) are refused by the help generator, so the `from` examples build the table with `relix:inline` and `relix:run`. `test/ops-vectors.test.ts` fails when a word has more than three examples, a repeated title, or fewer than two (apart from those three words).

`fl.*` functions get their documentation from the FL op's own `doc` (§6.3), so Relix tools that read `FunctionLibrary.documentation` see Forge's text.

### 10.3 Licence

`relix-core` is Apache-2.0, "Copyright 2026 Darkcollective, LLC" (`LICENSE.txt`, `NOTICE`). The reference pages are in that repository under that licence. Forge is Apache-2.0 under the same owner. Copying the pages' text into Forge's build output is allowed. The pack's `NOTICE` names Relix and the `relix-core` version the text came from. The TeaVM supplement file in `relix-web` keeps its own Apache-2.0 header and attribution (R0 §4).

### 10.4 Links between the Relix site and Forge

The Relix website (relix.darkcollective.com) shows "Try it in Forge" links on its reference pages. It does not work them out. It reads a pinned manifest that Forge generates and commits: `packs/relix/gen/relix-links.json`. The site is built from another repository, so the file is the only contract between the two; the Relix site's build copies it in.

**Format.** JSON with sorted keys, a two-space indent and a newline at the end, so that the same inputs give the same bytes. `format` is 1.

| Key | Content |
|---|---|
| `forge` | The site of the app, `https://forge.darkcollective.com`. |
| `relixCore` | `version` and `commit` of the `relix-core` reference the corpus and word map come from (`gen/relix-reference.json`). |
| `catalogue` | The version of the core catalogue the links are encoded against (a link pins the ops it uses to it). |
| `words` | Every `relix:` word of the pack's catalogue. `url` is `/ops/<vocab>/<name>/` under `forge`, each segment made by the slug rule of `apps/web/src/pages/slug.ts` (UI §8.2). `pages` lists the reference pages that document the word (`gen/relix-reference.json`); empty if none. |
| `pages` | The other way round: per reference page (as `operators/rolling.md`), the words it documents. |
| `examples` | The linked examples, in the order of the corpus: `id` (page and number of the example, as `operators/rolling.md#2`), `script`, `sha256` and `url`, a share link `https://forge.darkcollective.com/#<fragment>` that opens the example as a pipeline, with no tabs and no main input. |
| `unlinked` | The other examples, in corpus order, with `id`, `script`, `sha256` and a `reason`. |

Only the examples of reference pages (ids of the form `<path>.md#<n>`) are listed; the engine's probes (`probes#1` to `#8`) are not. `script` is the example's script after the normalisation below, and `sha256` is exactly the SHA-256 of `script`, so a reader that needs no engine can match a rendered code block to an example by checking that the example's `script` ends with the block's text.

**The hash rule.** `sha256` is the SHA-256 of the UTF-8 bytes of the example's script text, written as 64 lowercase hex digits, after exactly two changes: each CRLF becomes one LF, and then all whitespace at the very end of the text is removed (anything that `\s` matches in a JavaScript regular expression: spaces, tabs, CR, LF). Nothing else is changed: not the whitespace inside the text, nor at its start, not the case, not the Unicode form. The Relix site hashes the text of its rendered code block the same way and shows the link of the example whose hash it finds. A script that differs in any other way has no link, which is the intended behaviour: the link opens the script that the hash names.

**When an example is linked.** All of these hold: the example is a valid one (not a documented refusal); the pack's importer (§9.2) reads it with no refused statement (a `source`, an output) and no expression without a step; the query it imports (the last) reads no relation that the script does not define (binding such a name to an empty tab would run something other than the example); the link encodes; and the pipeline that decoding the link gives runs in Node, through the pack's Worker, to the rows of the JVM's answer for the example (the last result; the columns by name, the cells as text, decimals by value so that `100.0000000000` is `100`). Every other example has the first `reason` that applies, in this order: `invalid`, `refused-statement`, `unbound-name`, `blocked` (the script does not read, or an expression has no step, or the link does not decode), `too-large` (the link does not encode), `result-differs` (the pipeline does not run, or runs to other rows, or the JVM's own answer is an error). Today most of `result-differs` are scripts whose qualified names (`Customers.id`) the import turns into relations that the qualifier no longer names; the list is the work list of the importer.

**Counts** (relix-core 1.0.0-rc13, 380 examples of reference pages): 149 linked; 231 unlinked: 62 `refused-statement`, 49 `invalid`, 76 `unbound-name`, 6 `blocked`, 38 `result-differs`, none `too-large`. The longest link is 997 characters.

**Keeping it current.** `packs/relix/test/links.test.ts` makes the manifest again in memory (about ten seconds: every example is imported, encoded, decoded and run) and fails if the committed file differs from it by what a link opens (the pipeline and tabs are compared, not the bytes of the fragment, which depend on the compressor), by a hash, a reason, a word or a page. To refresh the file after a change to the corpus, the importer, the engine, the catalogue or the word map:

    npm run build && npm run gen:relix:links

then commit the file, and have the Relix site take the new copy.

---

## 11. Security

### 11.1 No ambient capabilities

- **The engine has no I/O.** The browser assembly leaves out `relix-embed` and every connector (§1.3). There is no HTTP, file or database code in the chunk. A generated script that named such a source would fail with "no connector".
- **The chunk talks to the page through a fixed interface.** It exports run, check, print, decompose and fill entry points, and calls back only the poll and nothing else. There is no general host callback and no `eval`. R0's `relixHost(name, args)` callback is replaced by the cache of §6.5: the engine never calls FL.
- **The `fl` library reaches only catalogue ops**, under the run's trust level and limits, the same capability model as op steps (PLAN §5). No op with a `key` parameter is exposed, and no op with a `+random` or `+time` effect. The pack declares no capability label of its own; if `RunOptions.deny` (TOOLKIT P6) denies an effect, an FL op that needs it fails as it would in a step.

### 11.2 Untrusted shared pipelines

A shared pipeline is untrusted. Its Relix content is text in parameters, compiled by the engine's parser, not code. The risks and the defences:

| Risk | Defence |
|---|---|
| A clause that breaks out of its place (`1=1 (T) }; source X from http {...}; query { π x (T`) | The clause is syntax-checked on its own (§2.3.1): the wrapper parse must end where the clause ends (`expectEnd`). After the full script is printed, `decompose` checks that it holds only the statement kinds the pack writes (§9.2 step 3). And the build has no connectors. Three layers. **As built (R14):** the engine loads lazily, so a clause built before it was loaded had only the shape check, and an inline-table body that passed it (`'1`, `/*`) could end its table and add statements. `guard.ts` (`assertStatements`) now runs the engine's `decompose` on the printed script before `run`, `schema`, `explain`, `optimized`, `>text`, the per-step analysis and View as Relix, and requires exactly the declarations the printer wrote and then the one query. |
| A query that runs too long or uses too much memory | §8 limits, cancellation and the watchdog. |
| A pipeline that calls a user word that is not there | `unknown-op` or "Unknown function", as for any op. |
| Text shown to the user (engine messages, help, schemas, column names) | Plain text with `textContent` (UI.md §4 rule 6). Column names from data are never markup. |
| A pipeline that names `relix:` ops when the pack is off | The pack-enable offer and notice (TOOLKIT §5.2, P5). |

### 11.3 Metadata as text

All metadata the pack produces (`doc`, `use-when`, `param`, reference pages, engine messages) is plain text. The generator strips Markdown to text; nothing is rendered as HTML or Markdown.

### 11.4 The CSP

- The JavaScript backend uses no `eval` and no `new Function`. R0 ran 380 examples and the benchmarks under the production CSP (`infra/site.tf`, COOP and COEP as in `serve-prod.mjs`) with no violation, and a positive control showed the detector works (R0 §6).
- The chunk is a same-origin, hashed ES module loaded with `import()` inside the existing run Worker: `script-src 'self'` and `worker-src 'self'` cover it. Nothing in the CSP changes.
- Wasm GC stays out until TeaVM's Wasm runtime no longer builds functions with `new Function` (T15). `'wasm-unsafe-eval'` does not cover that.

### 11.5 Own crypto code

`MD5`, `SHA1`, `SHA2` and `HASHBYTES` run on a pure-Java digest supplement in the browser (R0 §4, risk 3). Forge has hashing in FL. This document keeps the supplement (routing every built-in hash through the bridge would cost a batch round) and holds it to Forge's vectors in the cross-check of §12.5.

---

## 12. Testing

### 12.1 The reference corpus as a conformance suite

From R0 (§5), made permanent in `relix-web` CI (R11):

- **Extract** every `relix` and `relix-invalid` block of the reference, with the page's earlier blocks as context (R0's `extract_corpus.py`).
- **Run** each example on the JVM (the unpatched engine, through the same shim) and in a headless browser (the TeaVM build), and compare the result JSON exactly: rows, order, column names, types, decimal scale. Documented-error examples must be refused with the same message.
- **Thresholds (T12).** At least 95% of the self-contained examples identical. All decimal, date and time, and regex examples identical (R0 criterion 3). The build fails below either.
- **Expected differences.** A checked-in list, `expected-differences.json`. The build fails when a difference appears that is not on the list, **and when one on the list disappears** (so a fix is recorded). The starting list, from R0 §5 and T11:

| Example | Cause | Status |
|---|---|---|
| `language/collate.md#2` | `COLLATE 'en-US'` refused (patch 0001) | accepted limit (T11) |
| `operators/roll.md#1` | seeded `Random.nextInt(bound)` differs | accepted limit (T11) |
| `operators/shuffle.md#1` | seeded `Collections.shuffle` differs | accepted limit (T11) |
| `language/introspection-version.md#1` to `#4` | version string "unknown" | removed when the shim passes the version (R1a) |

- **Probes.** R0's eight extra probes (variance, hashes, wide decimals) and SP6's seeded-random probes (§1.4) join the suite, because the corpus covers those areas thinly.
- **Run in the pack's CI too.** The pack's CI runs a fixed subset in Node against the built chunk on every change, and the full browser run nightly.
- **As built (R11).** The gate is `packs/relix/test/conformance.test.ts`, in Forge: it runs the 388 examples of the corpus (`test/corpus/reference-corpus.json`, imported by `gen/import-corpus.mjs` from `relix-web`'s JVM runs) through the pack's engine in Node and compares them with the JVM string for string. Only the deterministic valid examples count towards the 95% (258 of them; 257 are identical, 99.6%); all 69 decimal, 38 date and time and 10 regex examples are identical, and the 49 invalid examples are refused with the same message. The list now holds one entry, `language/collate.md#2` (patch 0001), and the test fails on an unlisted difference and on a listed one that no longer differs. The version examples left the list when R1a passed the version. **Still in `relix-web`'s harness:** the other entry points of the corpus (decompose, print, schema, explain, optimized, compared with the JVM) and the nightly browser run.

### 12.2 The operator table

- **Coverage.** Every concrete `RelNode` kind has a row or an entry in §4.7. The exhaustive switch in `relix-web` enforces it at compile time; a test in Forge checks `operators.json` against a kind list that `relix-web` exports.
- **Spelling.** Every keyword is in `Lexer.reservedWords()`, every glyph is the one `Spelling` prints.
- **Round trip.** For each row, the generator prints a sample node from the row's parameters; the engine parses it, and printing it again gives the same text.
- **Reference.** Each row's doc key exists in `relix-reference.json`, and the first example of its `# Syntax:` block parses.
- **Generation.** `gen:relix --check` (§4.8).

### 12.3 Op vectors for `relix:` words

Every `relix:` word needs vectors (RECIPES §9). A word that takes a relation needs a relation to run on, and the vector format has only a byte input. T22's `setup` field, and the `finish` field that turns a table output into bytes, are defined in RECIPES-1.2 §10. A Relix vector looks like this:

```json
{
  "name": "select keeps the rows that match",
  "ref": "relix-core docs/reference/operators/select.md#1",
  "op": "relix:select",
  "params": { "cond": "age > 18" },
  "setup": [
    {
      "kind": "op",
      "op": "relix:inline",
      "params": { "table": "| name | age |\n|---|---|\n| Ann | 30 |\n| Bob | 12 |" }
    }
  ],
  "finish": [{ "kind": "op", "op": "table:to-json" }],
  "input": { "value": "", "enc": "utf8" },
  "expect": { "value": "[{\"name\":\"Ann\",\"age\":30}]", "enc": "utf8" }
}
```

(Illustrative. `relix:inline` is a source, so it ignores `input`. The compiler puts `relix:run` between `relix:select` and `table:to-json` (RECIPES-1.2 §6.9). A vector for `relix:input` or `input:tab` uses `inputs` for its tab (RECIPES-1.2 §10.2). The expected value of a real vector comes from the JVM result, as below.)

**Generated from the reference.** A script turns the reference examples into vectors: for each operator page, each example whose expression is one operator over inline tables becomes a vector for that operator's word, with `ref` set to the page and example. The JVM result is the expected value. Each row except `optimize` gets at least one vector this way; the rest are hand-written (bounds, nulls, empty inputs, errors). **As built:** `vocab/relix-ops.test.json` holds 64 vectors generated from the reference (`test/conformance/ops-vectors.ts`; `RELIX_UPDATE_VECTORS=1` rewrites it, and `test/ops-vectors.test.ts` compares it), `vocab/relix.test.json` 92 by hand; `optimize` has only an error vector (it is not in the browser).

**Terminals and sources** get hand-written vectors: `relix:run` with nulls and every column type of §5; `relix:explain` and `relix:optimized` compared after removing estimates; `relix:schema`; `relix:>text` in both spellings; `relix:parse` with a free name; `relix:input` with each format.

### 12.4 The bridge and the session

- **Value mapping.** Property tests over §5: integers at and beyond 2^53, decimals with long fractions and with trailing zeros, strings with astral characters and lone surrogates, nested structs and arrays, every date and time type, carriers, case-colliding keys.
- **NULL.** A NULL argument returns NULL with no FL call (a call counter proves it). A nested NULL crosses as `ext{null}`, and an `ext{null}` in a returned `record` or `list` comes back as NULL.
- **Batching.** Depth 1, 2 and 3 calls; the number of rounds; deduplication (FL calls equal distinct tuples); an FL error on a row the final query filters out does not fail the query; an error it reaches fails it with the FL code and the right path; `maxRounds` and `maxFlCalls`.
- **Cancellation.** Set the flag during an engine run and during a batch: `E_ABORTED` within 50 ms (proposal) and the Worker answers the next run. Deadline: `E_LIMIT_TIME`.
- **Limits.** Each engine knob of §8.1 fires and maps to its code.
- **Security.** The injection cases of §11.2.

### 12.5 Cross-checks and gates

- **Forge against Relix built-ins** (TOOLKIT C1): Forge's hash, regex, string and date vectors run through the matching Relix built-ins, and the reverse. A throwaway script; differences are listed and resolved or recorded.
- **JVM bridge** (TOOLKIT J3): the same `fl.*` names and mapping through `relix-fl`.
- **CSP and size.** The e2e suite loads the pack under the production headers (`serve-prod.mjs`) and checks for no CSP violation; `npm run size` checks the chunk against the pack budget (3 MB gzip, T12).
- **Speed.** Cold start and the 10,000-row join (T12) are measured in the nightly browser run, not in CI, because timings vary.

---

## 13. Decisions

| ID | Decision | Reason |
|---|---|---|
| RX1 | One pack `relix`, one vocabulary `relix`, kinds `relation` and `relix-expr` owned by the pack; `table` is core. The engine is a lazy ES-module chunk loaded inside the existing run Worker. | T7, T21; the app's Worker is an ES module Worker (§1.5). |
| RX2 | A `relation` is a tree built by words; terminals print it as Relix text (keyword spelling) and the engine parses it. No AST JSON is exchanged. "Parse-free" (TOOLKIT §8.1) is a later optimisation. | The engine has no AST-from-JSON entry and Relix text is its interchange format (TOOLKIT §2.6). Parsing is small next to the 0.57 s first-query cost. |
| RX3 | `relix-expr` is checked in two tiers: a small shared shape check, and the engine's parser in the Worker. | T20 asks for one shared module; the real parser is Java (§2.3); no third parser (TOOLKIT §12). |
| RX4 | The operator table has 52 rows (29 unary, 2 base-and-step, 21 binary), one word each; 51 usable in the browser. | §4, from the source. |
| RX5 | Implicit lift and implicit run are inserted by the pipeline compiler and marked `implicit`; only an op that takes `table` triggers a run. | A VM coercion is synchronous; a run may await FL. |
| RX6 | FL is called by discover, batch, replay, with a cache in the engine and NULL handled by the bridge. | T14; works for nested and computed arguments; no engine change (§6.5). |
| RX7 | **Q2: `fl.<vocab>.<word>`, hyphens as underscores.** | Parses today, reversible, no clash (§6.2, probes). |
| RX8 | **Q3: bytes cross as the struct `{ bytes_hex }`;** STRING is accepted for a `bytes` input as UTF-8. | Type-safe composition; hex text is ambiguous (§5.6). |
| RX9 | **Q5: `rat` yes, chosen by the declared slot type only;** NUMBER from `rat` only for terminating decimals; no `rat` columns. | Exact, and costs nothing with the pack off (§5.5). |
| RX10 | Tables cross as decimal text in v1; the `table` kind gains `origin` and a `json` column (D2 asks). | Exactness first; types survive a round trip (§2.1, §5). |
| RX11 | The operator table lives in Forge (`packs/relix/gen/operators.json`) until Relix publishes `relix.operators`; generated `.fth` is committed and checked. | 1.0 freeze; tests tie the table to the engine (§4.9). |
| RX12 | `optimize` and `cover exact` exist as words and fail at build in the browser. | Shared pipelines still load and say why (T13). |
| RX13 | No new error codes. Relix errors map to existing codes with `detail.source = "relix"`, spans inside parameter text, and the step path from the script map. | `ErrorCode` is a closed frozen union; the codes fit (§7). |
| RX14 | Engine limits are set through `ExecutionContext` (as `relix-embed` does); cancellation reuses the run's per-run shared flag. | No new page mechanism; deterministic row budgets (§8). |
| RX15 | View as Relix is printed by the engine (`ScriptPrinter`); import uses a `decompose` helper with an exhaustive switch over `RelNode`. | One printer; new node kinds are caught at compile time (§9). |
| RX16 | Help text is generated from `relix-docs` pages into `META:` clauses and a lazily loaded plain-text reference file; nothing is rewritten. | TOOLKIT §8.2; UI.md rule 6 (§10). |
| RX17 | The conformance suite gates on 95% overall, 100% for decimal, date and regex examples, and on an exact expected-differences list. | T12, T11 (§12). |
| RX18 | **RQ1:** `relix:input` reads and parses a tab (`tab`, `format`, `header`) with the core parsers. A new core op `input:tab ( -- bytes )` reads a tab as raw bytes, for byte steps first. | One reader of tabs; byte pipelines keep working; the pack stays optional (§3.2, §3.2.1). |
| RX19 | **RQ5:** `FIX` and `ITERATE` are pipeline steps with the slots `base` and `step`. The data above feeds `base` only. The `step` lane starts with `relix:recur`. | The engine's own shape; no new format mechanism (§3.5; RECIPES-1.2 §4). |

---

## 14. Questions, decided

**All of these were decided at Gate T1 on 2026-11-23: the owner accepted every recommended answer.** The last column is the decision. Where a decision adds detail to the recommendation, it says so. TOOLKIT's own questions come first.

| ID | Question | Decision (was: recommended answer) |
|---|---|---|
| TOOLKIT Q1 | Which Relix API additions come into 1.0? | **Decided: none into 1.0**; all after, in this order: (1) `relix.operators` (§4.9); (2) public fragment parsers (condition, projection list, sort keys, group list; RQ4); (3) span ends and structured diagnostics with a reason code; (4) a public execution entry that takes limits and a cancellation poll without `relix-embed` (makes patch 0006 a documented host poll); (5) a Value-to-JSON or columnar result writer; (6) per-operator actual row counts in the event feed; (7) parameter names in `relix.functions`. Forge works without any of them. |
| TOOLKIT Q2 | Naming of FL ops in Relix | **Decided: `fl.<vocab>.<word>`** (RX7). |
| TOOLKIT Q3 | Bytes: tagged struct or hex text? | **Decided: tagged struct `{ bytes_hex }`** (RX8). |
| TOOLKIT Q5 | `rat` for NUMBER with the symbolic pack? | **Decided: yes, by declared slot type only** (RX9). |
| TOOLKIT Q6 | Should Relix's non-pushdown built-ins later delegate to FL? | **Decided: no.** Both keep their implementations, held together by shared vectors (C1). Delegation would make JVM Relix depend on GraalJS for core functions, against T2's "optional". Revisit only if C1 finds differences that cannot be closed. |
| TOOLKIT Q9 | Exotic operators in the browser | **Decided (T13).** Confirmed by this document: `optimize` out, `cover` partial, `solve` in (SP6 probe), seeded forms as §1.4. |
| TOOLKIT Q11 | Where does `relix-fl` live? | **Decided: its own repository, `DarkCollective/relix-fl`**, like `relix-web`. It keeps GraalJS and its licence out of every engine build, and it consumes the published engine like any third-party library. |
| RQ1 | `relix:input` is `( -- relation )` here (as briefed), with a `format` parameter and the core parsers. RELIX-LANES §2.1, §6 and §9.1 treated an input tab as `bytes` and followed it with byte steps and Parse CSV. Which? | **Decided: `relix:input ( -- relation )`** with `tab`, `format` (`csv`, `tsv`, `json`, `ndjson`; default `csv`) and `header`, reading and parsing a tab itself with the core table parsers. A new **core** op **`input:tab ( -- bytes )`** with the parameter `tab` reads a tab as raw bytes for the byte-step route (§3.2.1). The name is fixed: RECIPES-1.2 (Q16) and RELIX-LANES use it. RELIX-LANES §9.1's first step is `input:tab`, then From Base64, then Parse CSV, and a lane that reads a CSV tab is `relix:input` alone. |
| RQ2 | Per-step row counts (R8): from the engine's events or by count queries? | **Decided: start with count queries on demand** (`γ COUNT(*)` over the step's prefix, run when the user asks for a step's count), and use the event feed's row metrics where they exist. Ask Relix for per-operator counts (Q1 item 6). |
| RQ3 | Decimals that do not fit a double in a result: text column (this document) or a decimal column in D2? | **Decided: text column with `origin` in v1**; a `dec` column only if users hit it. |
| RQ4 | Fragment parsing uses wrapper templates (§4.2). Acceptable until Relix has public fragment parsers? | **Decided: yes.** The templates are tested per shape (R5a); the ask is Q1 item 2. |
| RQ5 | Slots for `FIX` and `ITERATE`: names and the pipe rule | **Decided: slots `base` and `step`; the data above may feed `base` only; the `step` lane is always explicit and starts with `relix:recur`.** This replaces the first draft of RECIPES-1.2, which had left FIX and ITERATE out of the format. RECIPES-1.2 §4 and its Q5 specify it. |
| RQ6 | Does "include data" in View as Relix belong in v1? | **Decided: yes, with a 200-row cap per table** (proposal): it makes the text runnable in JVM Relix for small examples. |
| RQ7 | The seeded-random limit (T11): fix now? | **Decided: fix `nextInt(bound)` and `Collections.shuffle` in the supplement** when R1b next touches it; SP6's probes suggest it is small (size S, estimate). T11 allows deferring it. |
| RQ8 | A "try" form that turns an FL error into NULL? | **Decided: not in v1.** If wanted, a parallel family `fl.try.<vocab>.<word>` generated from the same list. |

### 14.1 Questions raised by the build (open, for the owner)

These came out of the Done notes of §15. None was decided at Gate T1, and the build chose the behaviour shown. **They are for the owner.**

| ID | Question | The build, and the options |
|---|---|---|
| RQ9 | **Should an op with a `bytes` parameter be exposed as an `fl.*` function?** §6.3 rule 3 does not list `bytes`, so R9a excludes such ops (four ops, five parameters: `gost3410:sign`, `gost3410:verify`, `sm2:decrypt`, `sm2:encrypt`). The parameters are keys, but their type is `bytes`, not the `key` type that rule 3 refuses. | Built as the rule is written: excluded, listed in `gen/fl-exposure.json` with reason `param-type`. Option: allow `bytes` (a value would cross as the tagged struct of §5.1, TOOLKIT Q3), but then a key written in a Relix expression travels in a share link, which is why `key` is refused. Option: keep them out and say so in the help. |
| RQ10 | **Should an FL parameter with a default be optional in a `fl.*` call?** §6.3 says `Arity.between(required, total)`. The engine shim registers one fixed argument list per name, so every parameter is required (R9a, R9b). | Built: all parameters required; the function records `required` and `total`. Option: ask `relix-web` for a range registration (R1a follow-up), or keep the limit and document it in the help of each `fl.*` function. |
| RQ11 | **When does the pack move from `internal` to `stable`?** R13 left `channel` at `internal` because R3's words and a compiling `relix.fth` did not exist yet. R3 has landed, and the manifest still said `internal`. A stable pack enters the committed registries and the production build. | **Decided 2026-12-07 (owner): `stable`** (work package rx8). `"channel": "stable"` in `manifest.json` and `npm run packs:gen`; the pack is in the production build, off by default, and the user enables it in the pack manager (PACKS.md §2.5). Before 2026-12-07 it was `internal`. |

**Follow-ups that are not questions.** The four follow-ups listed here until 2026-12-06 were closed on 2026-12-07 (work packages rx1 to rx5; each owner decision is dated the same day):

- **Main line announcement (RELIX-LANES.md §3.2): done (rx5).** The string now says "The result is unchanged" only when the steps that move into the slot begin with a source, and otherwise "The steps that were above now read the X data, so the result may change."
- **Run warning "decimal precision kept as text" (§5.1): done page-side (rx5).** There is still no run warning channel and `packages/*` did not change; the table viewer and the "Data here" line show the note from a `str` column with `origin` `NUMBER`.
- **`tab` leaves bound to input tabs (R3): done (rx1).** Free names in `relix:parse` and `fromText` are bound at run, schema and count (§3, §7.4). **Known limit:** names inside clauses, such as an `IN` subquery, are not found.
- **Two-group listing of a binary step's inputs, and columns of a `relation` input (R5b): done (rx2).** The field lists both inputs under their sources, and a relation input lists its columns. The check of a binary step stays syntax only.
- **The Tree's per-node schema and count line (R8): done (rx3).** Each node shows its schema line and the result node a row count, with **Count rows** for relation steps (UI-TOOLKIT.md §4.6.1). **Known limit:** a table step in the middle of a pipeline shows no row count, because `StepOutputInfo` has none and `packages/*` is frozen.
- **`use-when`, examples and `see-also` of pack words (§10.2): done (rx4).** **Examples (ex2, 2026-12-07):** see §10.2: 47 examples on 46 words show.

---

## 15. Work packages

These refine TOOLKIT §13.6's R-rows. Ids keep the TOOLKIT number and add a letter where a row splits. Files are proposals; the brief of each WP fixes them. Sizes are relative estimates. Agents: **So** (Sonnet) for spec-critical work, **Ha** (Haiku) for well-specified work. All of Phase T4 waits for Gate T1 (and X1, D2, X5 where listed). `relix-web/*` paths are in the `DarkCollective/relix-web` repository (T16).

| WP | Scope | Files (proposal) | Depends on | Size | Agent | Done when |
|---|---|---|---|---|---|---|
| R1a | Session shim: register tables once, run with an `ExecutionContext` carrying the §8 limits and poll, terminals (`explain`, `optimized`, `schema`, JSON forms), structured diagnostics, fragment check (§2.3.1), print and normalise (§9.1), `decompose` (§9.2), the `fl` cache library (§6.5), version string | `relix-web/shim/*` | R0, Gate T1 | L | So | Every entry point has JVM and browser tests; the version examples leave the expected-differences list; limits fire with their codes |
| R1b | Build: patch series check per Relix release, supplements module, ES-module wrapper, hashed artifact, size gate, NOTICE | `relix-web/scripts/*`, `relix-web/patches/*`, `relix-web/classlib/*` | R0 | M | So | A clean build from a published engine produces the module; patches apply or the job fails; size at most 3 MB gzip |
| R2a | `operators.json` and its schema, first drafted by script from `RelNode` and the reference, then completed by hand (help lines, shapes, categories) | `packs/relix/gen/operators.json`, `operators.schema.json` | SP6 | M | So | All 52 rows of §4; the coverage, spelling and reference tests of §12.2 pass |
| R2b | Generator: `.fth` with `META:`, printer table, help source; `--check` mode; it copies the hand-written `gen/words.fth` (§4.8) into the file | `packs/relix/gen/*.mjs`, `packs/relix/vocab/relix.fth` | R2a | M | Ha | Generated output committed; `gen:relix --check` in CI; the round-trip test of §12.2 passes. **Done 2026-11-30 (r2b):** `gen/generate.mjs` (plain JavaScript: no TypeScript runner is a dependency, and CI runs Node 22) writes `vocab/relix.fth` (52 generated operator words plus the 13 sources and terminals copied from `gen/words.fth`), `gen/printer-table.json` and `gen/help-source.json`; `gen:relix -- --check` runs in CI; the round trip that needs no engine passes, and the engine round trip waits for R3. |
| R3 | `relation` and `relix-expr` kinds (payload, text, equality, `sizeOf` with conformance tests, viewer data); sources and terminals (`relix:input` is FL over the core `input:tab`, which RECIPES-1.2 RW5 delivers); `_node` primitive | `packs/relix/src/kinds/*`, `packs/relix/gen/words.fth` (the sources and terminals, copied into `vocab/relix.fth` by R2b's generator), `packs/relix/prims/relix.ts` | R1a, R2b, X1, D2, RW5 | L | So | Vectors of §12.3 for every source and terminal pass; X1's kind conformance passes for both kinds **Done 2026-11-30 (r3):** both kinds pass X1's `kindConformance`. `relation` is an immutable tree (`src/kinds/relation/node.ts`) with its size, node count and table names worked out when a node is built (so `sizeOf` is one read); equality is structural; `src/kinds/relation/print.ts` writes the Relix text (a writer for each of the 52 rows, each checked against the engine's `print`). `relix-expr` is the tier-1 shape check (`shape.ts`, imports nothing) and `fromText` is that check. Fixed arity: `relix:_node ( args:list name:str -- ext{relation} )` takes the relations and parameters packed in one list, and each source and terminal has its own primitive (`_from _inline _generate _unit _empty _recur`, `_run _explain _optimized _schema _text _parse`); only the terminals carry `hardKill`. `relix:input` is FL over `input:tab` and the core table parsers. A bare `any` in a header is an anonymous input that stays on the stack, so a source starts with `drop`. `vocab/relix.test.json` holds 35 vectors for the sources and terminals (every one but `relix:recur`, which only a step slot may hold). Not yet: the `origin` and `json` table columns (a result's dates, structs and arrays are `str` columns; R4), `tab` leaves bound to input tabs, and the `optional` operator parameters, which the generated headers still require. The pack stays `internal`. **Done 2026-12-07 (rx1):** `tab` leaves bound to input tabs: free names in `relix:parse` and `fromText` are kept on the `text` leaf and bound at run, schema and count (§3, §7.4). |
| R4 | Table interchange (§5.3) with `origin` and `json` columns; implicit lift and run inserted by the compiler (§2.4); end-of-pipeline run | `packs/relix/src/interchange/*`, the conversion declarations in the manifest; the compiler side is RECIPES-1.2 RW3 (§6.9) | R3, D2, RW3 | M | So | Every column type and nulls round-trip; the trace shows `relation -> table` **Done 2026-11-30 (r4):** the `table` kind (core, additive) takes an `origin` on any column and the `json` type (a `str` column of canonical JSON text; the text form is `{"name","type":"json","origin"}`, the viewer type is `json`, and `table:to-json` embeds the value); equality and `sizeOf` count both. `src/interchange/to-engine.ts` and `from-engine.ts` are the mapping of §5.1 to §5.3, with the column table in each header comment; every value kind and nulls round-trip through a query (`test/interchange.test.ts`). A cell that does not parse under its `origin` is `E_COERCE` with `detail.column` and `detail.row`. The worker now hands the conversions of the loaded packs to `buildCatalogue` (the pack loader's bundle carries them, from the generated worker registry), so a real run inserts `relix:from` and `relix:run` marked `implicit`, and `StepReport.implicit` shows `table -> relation` and `relation -> table`, the end-of-pipeline run included. Not done: the run warning "decimal precision kept as text" (a primitive has no warning channel; `origin` `NUMBER` on the `str` column is the mark) and `tab` leaves. The pack stays `internal`. **Done 2026-12-07 (rx5, rx1):** the page shows the decimal note itself (§5.1), and free names in `relix:parse` are bound to input tabs (§3, §7.4). |
| R5a | Tier-1 shape check module; the wrapper templates of §4.2, tested per shape | `packs/relix/src/expr-check/*` | R1a | S | So | Each shape: valid samples pass, invalid ones report the right column **Done 2026-11-30 (r5a).** Tier 1 is `packs/relix/src/kinds/relix-expr/shape.ts` (no imports, one pass; it also reads the engine lexer's comments, refuses a `;` and an unclosed block comment, and points at the first wrong code point, which for an overlong clause is the first excess one). The templates are `packs/relix/src/fragments/` (`templates.ts`: the 14 shapes in a `statement` form for the engine's fragment check and a `script` form for `schema`/`run`; `positions.ts`: UTF-16 to code point positions and mapping back from the wrapper; `lookup.ts`: `(op, param)` to shape), not `expr-check/`. Tests (`test/expr-shape.test.ts`, `test/fragments.test.ts`) parse wrapped samples with the real engine and hold both forms to the same mapped position. The engine counts columns in UTF-16 units, so R5b maps them with `fromFragmentAnswer`/`fromScriptError`. |
| R5b | Tier-2 check through the Worker (`ext.check`), completion from schema and catalogue, the field UI | `packs/relix/ui/*` | R5a, X3, X5 | M | So | A bad expression shows its position before the run; completion offers columns and `fl.*` names **Done 2026-11-30 (r5b).** Tier 2 is the generic `ext.check` request of the run Worker (`ClientMessage` `ext.check`, answered by `ext.checked`; protocol 2, additive; `Baker.extCheck`, `WorkerPackHost.onExtCheck`). The pack registers `checkRelixExpr` (`src/ui/check.ts`): the engine's `checkFragment` for syntax, then, for the unary operators and the shapes that read only the input's columns, `schema` over an empty stand-in table, an analysis error being shown only when the engine points inside the clause. It never loads the engine: with none loaded the answer is `unavailable` and the page asks again after the next run; a run that is running or paused answers `busy`. Completion (`src/ui/complete.ts`) offers the columns of `HelperContext.inputs` (backticked when not an identifier), the 138 functions of `relix.functions` (`src/ui/functions.ts`, held equal to the engine by a test), and `fl.*` names from `HelperContext.flFunctions`, which no page supplies until R9a. The field is in `apps/web/src/params` (`forge-param-form.ts`, `ext-columns.ts`): combobox, Columns button, the two messages, and the 600 ms announcement of a failure in a hidden live region. The files are `packs/relix/src/ui/*` (the build roots at `src/`), not `packs/relix/ui/*`. Not done: the two-group listing of a binary step's inputs, and columns of a `relation` input (R8 gives it a schema); the check of a binary step is syntax only. **Done 2026-12-07 (rx2):** the field lists both inputs of a binary step in two headed groups ("Left: from step 3", "Right: customers.csv"), and a relation input lists its columns; the check of a binary step stays syntax only. |
| R6 | Nested-lane UI | as RELIX-LANES §11 | RW1, RW3, R3 | as RELIX-LANES | So | as TOOLKIT |
| R7a | View as Relix (§9.1), both spellings, lost-content list, include-data option | `packs/relix/src/view/*`, `apps/web` view hook | R1a, R3 | M | So | Golden texts for the example pipelines; the lost-content list is shown **Done 2026-12-01 (r7a):** `packs/relix/src/view/` prints the pipeline as Relix text. `build.ts` walks the pipeline JSON statically (no run, no data): each `relix:` step is a node, a slot lane a child (`pipe: "right"` swaps the sides, `fix` and `iterate` take base and step), the table above the first Relix step is a leaf named after the `input:tab` tab, a `relix:input` tab or the active tab, and a register that holds a relation prints as a view. `index.ts` writes the script with `planScript` and hands it to the engine's `print` (`mode: "script"`, either spelling), so the text is the engine's own normal form; `viewAsRelix` never throws. **Lost-content list** (shown under the text, with step paths): byte and text steps before the first Relix step ("3 steps before `orders` are not Relix"); steps after the Relix part; terminals (`relix:run`, `explain`, `optimized`, `schema`, `>text`, `parse`); comments, disabled steps, breakpoints, notes and hash pins; registers that hold no relation; parameters that read a register; a tab name that had to become an identifier. `fl.*` calls stay, and a `--` header comment names them. **Include data** (RQ6, yes): a `relix:input` tab is written as `name := csv[ ... ];` with at most 200 rows (csv, tsv, json and ndjson read as `relix:input` reads them; a cap is listed); a table that byte steps produce, or a tab that does not read, is listed as not included. CSV is the inline form because the engine's Markdown table has no escape for a bar in a cell. **Dialog:** the "View as text" dialog (`recipe/forge-fl-dialog.ts`) gains a tab for each text form that an enabled pack used by the pipeline prints (`PagePack.textViews`, loaded on first use through `packs/text-views.ts`; RL6 adds the JSON tab beside it); the pipeline pane shows a "View as text" button only for such a pipeline, and a pipeline with no Relix step leaves the app as it was. **Engine:** the page holds none. The dialog sends the pipeline, the options and, for include data, the text of the tabs (each at most 512 KiB, all at most 2 MiB) to the run Worker as an `ext.view` request, an additive pair in the style of `ext.check` and `ext.count` (`WorkerPackHost.onExtView`, `Baker.extView`, the port and client, `BakeController.extView`; the payload is bounded at 4 Mi units). The Worker prints with its own, lazily loaded engine (`view/worker-view.ts`), never competes with a run (`unavailable` with reason `busy`) and waits behind an `init`; the dialog then says the pipeline is running. Goldens: `packs/relix/test/view/*.relix` (four pipelines, both spellings, one with data), tests `test/view.test.ts`; e2e `e2e/relix-view-packs.spec.ts` (axe in three themes). |
| R7b | Import (§9.2) with the statement check and binding dialog | `packs/relix/src/import/*`, `apps/web` dialog | R7a | M | So | The round-trip identity of §9.2 holds on the golden list; refused statements are listed with positions **Done 2026-12-01 (r7b):** `packs/relix/src/import/` reads a `.relix` script into pipeline steps. **The engine runs in the Worker only:** the page sends the text as an `ext.view` request of kind `relix-import` (the generic request of R7a, so no new protocol message; `worker-import.ts` is registered with `onExtView`), and the answer's text is JSON, an analysis or the steps. `decompose.ts` reads the engine's `decompose` JSON and checks every field it reads. `resolve.ts` is one walk that writes the steps of a query and collects what the dialog asks about it, so what is shown and what is built cannot differ. **Build rules (section 9.2, step 4):** at a binary node the left child continues the main line (`pipe: "left"`) and the right child is a slot lane; at `fix` and `iterate` the base child continues the main line (`pipe: "base"`) and the step child is the `step` lane; a unary node adds its step; parameters are written as the operator header types them (an optional parameter with no default is text, empty for absent), and a parameter equal to its default is left out. A named relation is written out where it is used, so one used twice is duplicated and the dialog says so (a saved relation is not made); an inline table is `relix:inline`, a `source ... from generator` is `relix:generate`, `UNIT` and `EMPTY` are `relix:unit` and `relix:empty`, a name that is not defined is `relix:input` of the tab it is bound to; `optimize` and `cover exact` are steps with a note that they fail when run. **Statement check (step 3):** the engine's list of refused statements is shown with positions in script order: `connection`, `source` from anything but a generator, `import`, `def` (both forms), `relate`, `namespace`, and `assignment`; `env` and a few other statements are not in the browser's grammar, so they are a syntax error with a position and nothing is imported. A refused statement is listed and left out, and the button then reads "Import without N refused". An expression that has no step (a function call, `empty-relation`, a lateral call, a parameter the operator has no field for such as `UNNEST ... OUTER`, or a node a later engine adds) blocks its query, with the position of the node. **Binding dialog** (`apps/web/src/recipe/forge-import-dialog.ts`, a dialog of its own, not a tab of the FL dialog): paste or open a file (at most 1,000,000 characters), the text is checked after a pause; a query is chosen when there are several (the last by default); each name that the script does not define is bound to an input tab, a new input tab of that name, or a saved relation, with a format for a tab (csv, tsv, json, ndjson); a name that the script reads from a source the browser cannot open (a file, a database) has no choice made and the button stays off until the person chooses; the steps replace the pipeline (Undo brings it back) or are added after it. **Entry point:** the "Import text" button of the pipeline pane appears only for an enabled pack whose page entry holds a `textImporters` entry (`packs/importers.ts` reads the page entry once, when the pane first sees the pack on); with the pack off the app is as it was. **Round trip** (`test/import.test.ts`, 115 cases in all): `import(view(r))` equals `r` in the normal form of section 9.2 (`test/import-helpers.ts`: every binary step piped on the left, defaults left out) for the three pipelines of R7a, the 64 operator vectors of the reference (every operator but `optimize`), the 22 of those with a right side again with the data above feeding the right, and seven pipelines with recursions, generators, `UNIT`, `EMPTY`, nested lanes and two inputs; a second pass is a fixed point on each (the text of every clause is the engine's own, so a clause in another spelling comes back in the engine's: `status = 'paid'` as `status = "paid"`). All 388 examples of the reference corpus are read as a user's script: 320 import and read back to themselves, 62 have refused statements, 18 are blocked. **Outside the identity:** the format and header of a `relix:input` tab are not in the text, so the dialog asks; a CSV inline table imports with its CSV body. (This note once said that View printed it through `relix:inline` with a Markdown body, as `[ body ]`; R14 fixed the printer, which keeps the `csv[ ... ]` form again, with a View, Import, View round trip in `test/import.test.ts`.) Tests: `test/import.test.ts`, `apps/web/src/packs/importers.test.ts`; e2e `e2e/relix-import-packs.spec.ts` (axe in three themes, with the result and the error). |
| R8 | Per-step schema (from analysis) and on-demand counts (RQ2) | `packs/relix/ui/*` | R3, X5 | S | Ha | Schema on every Relix step; a count on request **Done 2026-12-01 (r8).** Schema: the `relation` kind has a `schema(payload)` (`src/kinds/relation/columns.ts`: a per-node cache, read in O(1), never loading anything), so a step that leaves a relation reports its columns in `StepReport.out` and `dataInfo` through the channel that tables use, and R5b's Columns line and completion work after a Relix step. The columns come from the engine's `schema` over the leaf tables registered with their columns and no rows (`session.prepareColumns`), so nothing is read or run; types are the table kind's names where they say the same thing (`num`, `str`, `bool`; other engine types lower-cased, so an integer column reads `num`). The analysis is made by a new optional pack hook, `WorkerPackHost.onStepOutput(kind, prepare)`, which the worker awaits before it takes the step's output information (outside the step's timing): the engine is loaded there, and only when a step has left a relation, so a run with no relation never fetches it (`test/r8.test.ts`; `e2e/relix-schema.spec.ts`; `test/lazy-load.mjs`). The last step of a pipeline leaves a table, because the implicit run comes first. A relation that cannot be analysed (an unknown name, an input tab that is not bound) has no schema, and the field says so. Count (RQ2): a generic `ext.count` request and `ext.counted` answer (protocol 2, additive; `Baker.extCount`, `BakerClient.extCount`, `WorkerPackHost.onExtCount`) asks for the rows of the relation a step left in the last run; the pack remembers the relations of the last run by step path and forgets them when the next run starts. The count is `γ COUNT(*) → n` over the relation (`session.countRows`), run under the limits of section 8.1 for an untrusted run (cells, materialised and processed rows, fixpoint rounds) and the time limit of one (10 s), stopped through a per-request shared flag when the page aborts it, and the client ends a worker that does not stop within the cancel grace or answer within the time limit plus its grace. It never competes with a run: a run that starts stops a count, and a count while one runs is `busy`. The page offers it as a **Count rows** button beside the Columns line of a step whose data comes from a query (`apps/web/src/params`), with a Cancel button while it runs; it is made only on a click, and a new run forgets the result. Not done: the per-node schema and count line of the Tree (UI-TOOLKIT.md section 4.6, which does not exist yet); the count of a step inside a slot lane or a container is by path and works for whatever path the run reported, but the field offers it only for the step that feeds the one being edited; the count of the last step is its table's rows. **Done 2026-12-07 (rx3):** the Tree shows a schema line on each step node and a row count on the result node, with Count rows for relation steps (UI-TOOLKIT.md §4.6.1); a table step in the middle of a pipeline shows no row count, because `StepOutputInfo` has none. |
| R9a | `fl` exposure rules (§6.3), names (§6.2), value mapping both ways (§5) | `packs/relix/src/fl-bridge/map.ts`, `exposure.ts` | R1a, R4 | M | So | The property tests of §12.4 pass; the exposure report lists every excluded op and why **Done 2026-12-01 (r9a).** Exposure (`src/fl-bridge/exposure.ts`): `computeExposure` reads the catalogue and decides op by op by the rules of section 6.3, listing every reason that applies (`name`, `input-type`, `input-needs-symbolic`, `param-key`, `param-type`, `output-type`, `effect-random`, `effect-time`); two exposed ops with one name fail the generating build. Of the 534 ops of core and the relix pack, 382 are exposed and 152 are excluded (65 of them the `relix:` operators; core alone is 469 ops, 382 exposed, 87 excluded); `gen/fl-exposure.json` is the report, and `src/fl-bridge/names.generated.ts` holds the 382 names. Both are written by `RELIX_UPDATE_FL=1 npx vitest run test/fl-exposure.test.ts` (from `packs/relix`) and held by that test. Mapping (`src/fl-bridge/map.ts`, `exact-json.ts`): the tables of sections 5.1 and 5.2 as `relixArgToFl`, `flResultToRelix`, `relixJsonToFl`, `flToRelixJson` and `fillValueText`, with nested numbers kept exactly (`RelixDecimal`) and STRUCTs as ordered `Map`s, so integer-like keys keep their place. `rat` goes through a `RatCodec` the symbolic pack supplies (none exists yet: without one a `rat` slot or result is `E_COERCE`). Wiring: the relix-expr helper completes `fl.*` from `HelperContext.flFunctions` when a page supplies it and otherwise from the generated names (`src/page.ts`); no file of `apps/web` changed. Also fixed: `plainDecimal` dropped the leading zeros of a value below 1 with more fraction digits than digits (`2.5e-12`). Tests: `test/fl-map.test.ts` (the property tests of section 12.4 for the value mapping and NULL, and one identity call through the real engine) and `test/fl-exposure.test.ts`. Not done (R9b): the discover, batch and replay loop. The engine shim registers one fixed argument list per name, so an FL parameter with a default cannot yet be left off; the function records `required` and `total` for when it can. |
| R9b | Discover, batch, replay loop (§6.5), errors (§7.5), limits | `packs/relix/src/fl-bridge/batch.ts` | R9a | M | So | The batching tests of §12.4 pass; a query over 10,000 rows calls an FL op once per distinct value **Done 2026-12-01 (r9b).** The loop of section 6.5 is `packs/relix/src/fl-bridge/batch.ts` (`discoverBatchReplay`, `makeResolver`), wired into `relix:run` and the on-demand count by `session.ts`: a query with `fl.*` calls declares the functions it names (`declareFl`), runs, collects the misses, calls each distinct tuple once through `ForgeRuntime.call` (the worker hands over its runtime in `activate`), fills the cache and runs again, up to `maxRounds` 8 fill rounds (nested calls resolve one level per round: depth d is d rounds and d + 1 runs) and `maxFlCalls` 200,000 (the engine refuses the tuple past it). A run keeps what it has called, so a second query over the same values calls nothing. Errors: an FL error is stored for its tuple and fails the run only when the final run reads it, with the FL code, `detail.via`, `function` and `arguments`, at the step whose clause holds the call (`origins.ts`: the first node in printing order whose clause calls the function, with the step that built the node from `onStepOutput`; the worker's `core.ts` takes the step from `detail.stepPath`, which is the one additive change outside the pack). A NULL argument calls nothing. The stop is checked before each engine run and each FL call (`E_ABORTED`, `E_LIMIT_TIME`); the FL runs take the run's signal and flag and share its step budget (`E_LIMIT_STEPS`). Tests: `test/fl-batch.test.ts` (through the real runner: depth 1 to 3, deduplication, 10,000 rows with 300 distinct values calling the op 300 times and 10,000 distinct values 10,000 times, NULL, errors and their path, both limits, the flag and the deadline), `test/fl-loop.test.ts` (the loop alone, with the stop set inside a batch) and three vectors in `vocab/relix.test.json`. Not done: an FL parameter with a default still cannot be left off (the engine shim registers one fixed argument list per name); the calls are made one `ForgeRuntime.call` per distinct tuple rather than one VM run mapped over the column. |
| R10 | `relix-reference.json` and help generation (§10) | `packs/relix/gen/reference.mjs` (first proposed as `relix-web/scripts/reference.*`; see R10's note), `packs/relix/gen/help-*` | R2b | S | Ha | Every row has `doc` and `use-when` from the reference; the help dialog shows the page as plain text **Done 2026-12-06 (r10).** `packs/relix/gen/reference.mjs` (`npm run gen:relix:reference`, optionally `-- --core <dir>`, default `$RELIX_CORE` or `/home/user/darkcollective/relix-core`) reads the pinned relix-core tree (it refuses any commit but `1758be6`, v1.0.0-rc13) and writes the committed `packs/relix/gen/relix-reference.json`: for each of the 53 pages the 52 operator rows cite, the page as plain text split into its own `# Name:`, `# Syntax:`, `# Description:`... sections (text unchanged, a heading inside a code fence is not a section), the question lines of `operators-by-task.md`, the word to doc-key map, and the relix-core version, tag and commit. **Placement deviation:** the extractor is in Forge, not in `relix-web/scripts/reference.*`, so that this session could write it; it moves to relix-web unchanged, and Forge then commits the file it writes. `gen:relix` and `--check` read the committed file and never the tree. Every row's `doc` is the first paragraph of its page's Description, cut at a sentence end to 2,000 code points. `use-when` is the page's task line (28 rows; at most 160 code points, cut at its first colon when longer); the other 24 rows (`select`, `project`, `join`... , which the task list does not name) keep the Forge-written line of the table, as 10.2 allows. `help-source.json` records which source each word used, and the version and commit. **Help dialog:** the page entry exports `helpPages` (PagePack, optional); `src/files.ts`, the one module that may `fetch`, names `gen/relix-reference.json` with `new URL`, so it is a hashed asset (406 kB, about 117 kB gzip) and not a chunk: it is fetched when help for a `relix:` word is first opened, and the page chunk (9.95 kB of 60) and the pack total (1412.8 kB of 1500) are as before. The dialog (`forge-op-help.ts`) shows each section as a heading and a pre-wrapped text block (`textContent`, nothing rendered) with the reference's version, commit and licence under it; words with no page (the 13 hand-written sources and terminals) show their own doc only. Not done: `use-when` and the generated examples are not shown for pack words, because the app has never loaded a pack's help fragment (only the core `help.json`); `see-also` is still the table's, not read from the page's See Also; `param` help is the table's, as 10.2 says. **Done 2026-12-07 (rx4):** the help fragments of a pack load lazily, so `use-when` and examples are shown for pack words, and `see-also` is read from the page's See Also links (§10.2); no word had an `example` vector then (ex2, 2026-12-07: the sessionize example now shows, see §10.2). `NOTICE` names the pages and their licence. Tests: `packages/packs/test/relix-gen.test.ts`, `packs/relix/test/help-pages.test.ts`, `apps/web/src/packs/help-pages.test.ts`, `e2e/relix-help-packs.spec.ts`. |
| R11 | Conformance harness and expected-differences gate (§12.1); vectors generated from the reference (§12.3) | `relix-web/harness/*`, `packs/relix/test/*` | R1a, R1b, RW8 (the vector format) | M | Ha | The pass rate is reported against T12; a change in the differences list fails the job **Done 2026-11-30 (r11):** first, optional operator parameters: the 25 optional parameters without a default are written in the header as text with the default `""` (`str`, with a digits pattern for an `int` or `num`), because the VM never supplies an argument, `relix-expr` refuses empty text and a number has no value that means absent; `_node` reads empty text as absent, leaves the parameter out of the node, and the printer writes no clause for it. Seeds are `min` 0 because the engine's parser takes no sign. The conditioned joins are written `R <join> <condition> S`. Then the gate: `test/conformance.test.ts` runs the 388 examples of the reference corpus (`test/corpus/reference-corpus.json`, imported by `gen/import-corpus.mjs` from relix-web's JVM runs) through the pack's engine in Node and compares them with the JVM string for string: 257 of 258 deterministic valid examples are identical (99.6%, threshold 95%), all 69 decimal, 38 date and time and 10 regex examples are identical, and the 49 invalid examples are refused with the same message; the one difference is on `test/corpus/expected-differences.json` (`language/collate.md#2`, patch 0001) and the test fails on an unlisted difference and on a listed one that no longer differs. `vocab/relix-ops.test.json` holds 64 vectors generated from the reference (`test/conformance/ops-vectors.ts`, regenerated and compared by `test/ops-vectors.test.ts`; `RELIX_UPDATE_VECTORS=1` writes it) and `vocab/relix.test.json` 92 by hand; every operator row has at least one, `optimize` only an error vector (not in the browser). Not done: the other entry points of the corpus (decompose, print, schema, explain, optimized, compared with the JVM) and the nightly browser run, which stay in relix-web's harness. **ex2 (2026-12-07):** `ops-vectors.ts` marks the first vector of each word as a help example (46 of the 64), titled from the reference page's name; the hand-written sessionize vector with an FL call is an example too. See §10.2 for what reaches the help dialog. |
| R13 | Pack manifest `packs/relix/manifest.json` as PACKS.md §2.5 (with its budget and `externalCode`), lazy load in the run Worker, cancellation wiring (shared flag, poll, deadline) through the hook `WorkerPackHost.onBake` (PACKS.md §4.5), `needsHardKill` for engine-running words and the version rule (RECIPES-1.2 §19.1 a; PACKS.md §5.5) | `packs/relix/manifest.json`, `packs/relix/src/worker.ts`, the hook per P2b | R1a, P1a, P2b | M | So | Cancellation tests of §12.4 pass; the pack loads lazily under the production headers **Done 2026-11-30 (r13):** `packs/relix/manifest.json` is PACKS.md §2.5 with the real engine (`relix-web` `1.0.0-rc13+web.1`, SHA-256 `8f701e0d…715a`, 1,385,676 bytes gzip as copied; 1,315,059 as Vite bundles it) and a budget set from that build (total 1,500,000, worker 1,450,000, page 60,000). `src/engine.ts` is the one place that names the engine: `loadEngine()` is a dynamic `import()` of `engine/relix-web.mjs` on the first call, `beginBake` is the hook that `activate` gives `WorkerPackHost.onBake` (the run's shared flag goes to the engine's poll as soon as the engine is loaded, and is removed when the run ends), and `runLimits()` hands the time left of the run to a `run` as `timeoutMs`. `needsHardKill` is `PrimitiveDef.hardKill` (RECIPES-1.2 §19.1 a): `ENGINE_RUNNING_OPTIONS` (`hardKill: true` and the version) is for the primitive that runs the engine, `ENGINE_PRIMITIVE_OPTIONS` (the version alone) for the ones that only build a tree; every primitive of the pack carries `relix-web <externalCode.version>`, which is the version rule of PACKS.md §5.5. The §12.4 cancellation tests pass against the real engine in a worker thread (a 3000 x 3000 `Range` cross join grouped to a count, about 50 s unstopped): the flag set mid-run is `E_ABORTED` 1 to 3 ms later, a deadline is `E_LIMIT_TIME` at the deadline, and the thread answers the next call. `packs/relix/test/lazy-load.mjs` shows under `serve-prod.mjs` that start-up does not fetch the engine and the first engine call fetches it once, with no CSP violation. **The channel is `internal`, not the `stable` of §2.5:** R3's primitives and a compiling `relix.fth` do not exist yet, so a stable pack would enter the committed registries and the production build with a vocabulary that cannot assemble. Flip it to `stable` and run `npm run packs:gen` when R3 lands. The kinds and the page entry are placeholders that R3 replaces. The engine is now `1.0.0-rc13+web.2` (xl8): its PIVOT result takes its columns from the rows, where `+web.1` ran it with none. |
| R14 | Security tests (§11.2): injection, text rendering, refused statements | `packs/relix/test/security/*` | R3, R7b | S | Ha | Every case of §11.2 has a test **Done 2026-12-06 (r14):** `packs/relix/test/security/` holds 121 tests, one group for each row of §11.2, with the real engine and the real runner: `injection.test.ts` (clause breakout: layer 1 the shape check, layer 2 the engine's `checkFragment` for every shape and every operator parameter, layer 3 the statement check; hostile table, tab, recursion and column names, intervals, generator names; the runner end to end), `refused.test.ts` (`connection`, `source` from csv, json or http, `import`, `def`, `relate`, `namespace`, `env`: through import, `relix:parse`, fragments, inline tables and View as Relix, and the engine having no connector), `limits.test.ts` (§8: clause, node, parameter-text and result-row limits, an endless source), `words.test.ts` (`unknown-op`, `Unknown function`, the pack off), `fl.test.ts` (no `key`, `+random` or `+time` op is exposed; an unexposed name is an unknown function; an argument is a value), `rendering.test.ts` (the `relation` viewer over a recording `document`, no way to write markup in the pack's sources or the two dialogs, plain messages, no Markdown in metadata); the browser half is `apps/web/e2e/relix-security-packs.spec.ts` (markup in column names, cells, literals, tab names, engine messages, View as Relix and the import dialog). **Found and fixed** (all in `packs/relix/src`): the engine is loaded lazily, so a clause built before it is loaded had only the shape check, and an inline-table body that passed it (`'1`, `/*`) could end its table and add statements to the printed script, which ran and which View as Relix showed. New `guard.ts` (`assertStatements`): the engine's `decompose` must find exactly the declarations the printer wrote and then the one query, before `run`, `schema`, `explain`, `optimized`, `>text`, the per-step analysis and View as Relix. `_generate` wrote a generator name between quotes unchecked (now a bare word, and the printer checks the numbers of a Range); a `choice` parameter was not checked against its choices in `buildNode` (now `E_PARAM_INVALID`); a clause ending in a `--` comment swallowed the closing of its step in the printed script (the printer now ends such a clause on a line of its own). Also the print fix of R7b: a `csv[...]` inline table is printed as `csv[ ... ]` again, not `[ ... ]` (a body that starts with `|` is Markdown), with a View, Import, View round trip in `test/import.test.ts`. |

TOOLKIT's R12 (the TypeScript fallback engine) is dropped: R0 passed (T9).

Dependency sketch:

```
 R0 -> R1a, R1b
 R1a -> R2a -> R2b -> R3 -> R4 -> R9a -> R9b
 R1a -> R5a -> R5b (needs X3, X5)
 R3 -> R6, R7a -> R7b ; R3 -> R8 ; R2b -> R10 ; R1a, R1b -> R11 ; R1a -> R13 ; R3, R7b -> R14
```

---

## 16. Changes needed in other documents

This document does not edit them. The orchestrator applies or briefs these.

**TOOLKIT.md**

1. §8.1: `relix:why` is an operator (`WhyNode`, `Relation.why()`), not a terminal; the terminals are `run`, `explain`, `optimized`, `schema`, `>text`, `parse`. Add the sources `relix:input` (which parses), `relix:inline`, `relix:generate`, `relix:unit`, `relix:empty`, `relix:recur`, and the core bytes source `input:tab`. Implicit run is inserted by the compiler and triggered only by ops that take a table (RX5). "Parse-free" becomes a later optimisation (RX2).
2. §8.2: 52 operators: 29 unary, 21 binary, 2 base-and-step with slots `base` and `step`. Point to RELIX.md §4.
3. §8.3 and T11: the seeded forms are `ROLL`, `SHUFFLE`, `SAMPLE p` and `SAMPLE n ROWS`; SP6 probes show `ROLL` (uniform) and `SHUFFLE` differ, the others matched.
4. §8.4: library `fl`, naming decided (RX7); mapping table replaced by RELIX.md §5; the NULL rule is the bridge's (the engine passes NULL to functions); "planner hoists" replaced by discover, batch, replay (RX6); table-valued words through ARRAY and `μ`, because the SPI has no table-valued functions.
5. §14.2: Q2, Q3, Q5 decided; Q1, Q6, Q11 decided as in §14.
6. §13.3: SP6 done. §13.6: R-rows replaced by §15 (R1 split into R1a and R1b, R2 into R2a and R2b, R5, R7 and R9 split, R12 dropped, R13 and R14 added). §13.11's count changes accordingly.

**Other specifications**

7. **D2** (`table`): an optional `origin` annotation per column, and a `json` column kind (§2.1).
8. **X1**: nothing beyond T18 and T19. (The kind-to-kind lift is done by the compiler, not the VM.)
9. **X3 / X5**: the helper contract may return a promise; a generic `ext.check` request from the page to the run Worker; per-step input schema in the run result (already T20).
10. **SP2**: `ParamSpec` marking of slot parameters; slots `base`/`step` for `FIX`/`ITERATE` (RQ5); compiler insertion of `relix:from` and `relix:run` marked `implicit`; the `setup` field of op vectors and help examples (T22); `needsHardKill` for engine-running words; the 4,096-character limit for `relix-expr` text. **All answered in RECIPES-1.2 §19.1**, with the mechanism in its §4.5, §6.9 and §10.
11. **SP3 / UI.md**: the relation viewer (text, schema line), the help dialog's plain-text reference view, the "unavailable in the browser" badge for `optimize`. **Met by UI-TOOLKIT.md** §1.8 (the relation viewer), §9.1 (the plain-text reference view) and §9.2 (the "Not in the browser" badge). Item 9 adds: the generic `ext.check` request is a message of the run Worker that the page sends only when it is idle (UI-TOOLKIT.md §3.5).
12. **SP4 / PACKS.md**: a pack whose chunk is an ES module loaded inside the run Worker; the pack's `NOTICE`. **Answered in PACKS.md** §3.4 (chunks under the CSP), §4.5 (the worker entry and `WorkerPackHost.onBake`) and §2.3 (`notice`). The manifest of this pack is PACKS.md §2.5.
13. **SP1**: how FL holds JSON `null` (decides nested NULLs, §5.4). **Answered in LANGUAGE-0.3.md §7 (Q14, approved at Gate T1 on 2026-11-24): `ext{null}`.** Applied here in §5.1, §5.2 and §5.4.

**RELIX-LANES.md**

14. §2.1, §6, §9.1: the type of `relix:input` (RQ1). Done in the Gate T1 edit of RELIX-LANES.md. §2.1's v1 binary list stays a subset of §4.5. `lateral` has only the relation form.

**R0 result (a record, not to be edited)**: its criterion-8 note on NULL (§5.4) and its seeded-random list (§1.4) are superseded by this document.
