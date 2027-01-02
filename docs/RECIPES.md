# Pipelines, operations and the run host: Phase 2 specification, v1, v1.1 and v1.2

Status: v1 drafted 2026-11-09 and normative for Phase 2 (PLAN §7: WPs 2.1 to 2.5, Gate 2). Version 1.1 (`register` and `return`, Appendix A) was folded in by WP 6.41 on 2026-11-21 from [RECIPES-1.1.md](RECIPES-1.1.md), the approved proposal, which is now a historical note. Version 1.2 (the Relix wave: ext parameters, slots, named inputs, pack ops, pins across hash changes, vectors with setup steps, Appendix B) was folded in by work package RW9 on 2026-12-07 from [RECIPES-1.2.md](RECIPES-1.2.md), the approved proposal, which is likewise a historical note. Where a note and this file differ, this file describes the code. It builds on
[LANGUAGE.md](LANGUAGE.md) (FL v0.2, which is additive over the v0.1 that this document was written against) and the principles in [PLAN.md](PLAN.md) §1, §3.6, §4, §5 and §10.
Type contracts: `packages/ops/src/types.ts`, `packages/recipe/src/types.ts`, `packages/worker/src/types.ts`.

> **Supersedes.** This document replaces LANGUAGE.md §14 ("Pipeline compilation"), which is now a pointer here. Where the two
> differ (the header `( bytes -- any )`, the `recipe:as-bytes` normaliser, the compiled vocabulary), this document rules.

> **Names.** This document describes the pipeline format. The format, the files and the code still use the
> name "recipe" (the file names, `@forge/recipe`, the schema id, the identifiers) until a later rename.

> **Project rule.** Forge is an independent implementation. Every name, format and
> default in this document is Forge's own.

The key words MUST, MUST NOT, SHOULD and MAY are used as in RFC 2119.

## Contents

1. Overview and design decisions
2. Operations and the catalogue
3. Pipeline JSON v1.5
4. The `regex`, `recipe` and `magic` vocabularies
5. Pipeline to FL compilation
6. The canonical text form
7. Share URL
8. The run API (`@forge/worker`)
9. Op test vectors
10. Gate 2 and the seed operations
11. Work packages and file layout
12. Conformance examples
13. Appendix A: Changes in v1.1
14. Appendix B: Changes in v1.2
15. Appendix C: Changes in v1.3
16. Appendix D: Data into text
17. Appendix E: Changes in v1.4
18. Appendix F: Changes in v1.5

---

## 1. Overview and design decisions

Phase 2 turns the language into something a UI can drive:

```
 .fth + prims ──► runtime ──► catalogue.json ──► UI lists ops (no code loaded)
                     │
 recipe JSON ──► validate ──► compile ──► canonical FL text ──► load ──► run in a Worker ──► BakeResult
      ▲                                        │
      └──────── parse (restricted) ◄───────────┘          share URL = deflate(JSON)
```

Packages and who depends on whom (build order is also the root `build` script order):

| package | role | depends on |
|---|---|---|
| `@forge/lang` | FL runtime (Phase 1) | none |
| `@forge/ops` | vocabularies (`.fth` + TS primitives), catalogue, bundle loading | lang |
| `@forge/recipe` | pipeline model, validation, compiler, text form, share URL. **Pure functions; it never creates an FL runtime** (it uses only `read` from `@forge/lang`, at run time, to tokenise literals) | lang |
| `@forge/worker` | `Baker`, the Worker protocol, client, watchdog, test-vector runner | lang, ops, recipe |
| `@forge/web` | the UI (Phase 3) | all |

`@forge/recipe` never creates a runtime. It works on the **catalogue** (JSON), which is how the UI can validate and
compile without loading any operation code.

### 1.1 Design decisions

| # | Decision | Why |
|---|---|---|
| R1 | A pipeline is a **tree of steps discriminated by `kind`** (`op`, `fork`, `subsection`, `if`, `repeat`, `comment`). Objects are closed: unknown fields are errors. | Structural flow control (PLAN §3.6). A `kind` tag gives exhaustive TypeScript unions and a simple JSON Schema. Strictness makes hostile input easy to reject. |
| R2 | The seed encodings are **per-format vocabularies**: `base64:decode`, `base64:encode`, `hex:decode`, `hex:encode`. There is no `encoding` vocabulary. | `base64:decode` reads as a sentence and a pipeline step reads like the FL it compiles to. A vocabulary is a namespace, not a UI category: the UI groups by `category` (`"Encodings"`), so a small vocabulary per format costs nothing. Names stay free of "from/to", which flips meaning with the point of view. |
| R3 | The compiled pipeline word is `: main ( bytes -- any )`. Input is always `bytes`; the output is whatever the last step leaves. **Container steps (`fork`, `subsection`, `repeat`) work on and return `bytes`**; they begin with `recipe:as-bytes`. `if` returns what its branch returns. | Bytes are canonical (PLAN §1). Text is UTF-8 encoded exactly once, at the boundary, and the op's own declared input type (`str`, `bytes`) decides further coercion. |
| R4 | **One text, two roles.** The compiler's output *is* the canonical text form and the parser's input. Disabled steps are commented-out lines; breakpoints, notes and pins ride in `\ @…` trailing comments. The FL reader ignores comments, so the text still runs. | Round trip without a second format. |
| R5 | **FL text from a user is never loaded.** It is parsed by a restricted line parser into pipeline JSON, validated, and recompiled. Only compiler output reaches `runtime.load`. | Pasted text and links cannot smuggle definitions or code (PLAN §5). |
| R6 | A `{value, enc}` renders as **a bare string (`utf8`), `#[ … ]` (`hex`), or a string followed by `recipe:latin1` / `recipe:base64`.** | The encoding survives the round trip, and the FL is explicit and runs without coercion records. |
| R7 | The compiler takes parameter **defaults from the catalogue** (`ParamSpec.default`). Two normal forms exist: `normalise` (catalogue-free, compact, used for URLs) and `canonical = normalise ∘ resolve` (all parameters explicit, used for text). | Defaults are metadata only (LANGUAGE §5.4). Links stay short; text is complete; identity is stated on the canonical form. |
| R8 | **Pinning**: an op step may carry the op's `hash`. A mismatch is a *warning* by default (`pins: "warn"`), an error under `"strict"`. | Meaning cannot drift silently (PLAN §3.3), but a rebuilt app must still open old links. |
| R9 | The **catalogue is derived from the loaded runtime's `WordMeta`**, with the op rule in §2.2. Its `version` is a content id (16 hex digits of SHA-256), never bumped by hand. | No hand-maintained registry. One metadata record per word (PLAN §1). |
| R10 | Vocabulary sources are **found by pattern** (`vocab/*.fth`, `src/prims/*.ts`), never listed. Node reads the file system; Vite uses `import.meta.glob`; both feed one scanner. **No Vite plugin is needed in v1.** A build script writes `dist/catalogue.json`. The Node loader is `loadBundleNode` (`@forge/ops/node`), the Vite loader `loadBundleVite` (`@forge/ops/vite`); the `@forge/ops` main entry has neither, so it stays free of `node:fs`. | Parallel WPs add files without touching a shared file. The same logic runs in Node tests, worker threads and the browser. |
| R11 | **Regexes use ECMAScript `RegExp` (always the `u` flag), with a hard time box: the Worker is killed by the watchdog.** There is no in-VM time-boxing in v1; untrusted pipelines that use a regex run only on a runner with `hardKill`. Whether an op uses a regex is **computed from the loaded runtime** (`CatalogueOp.needsHardKill`), not listed by hand. All regex code goes through one seam (`regex-engine.ts`) so Phase 5 can swap in a bounded engine. | A synchronous `RegExp.test` cannot be interrupted (LANGUAGE §10.7). Linting for catastrophic patterns is unreliable and rejects legitimate ones. |
| R12 | Errors are attributed to pipeline steps from **`ForgeError.frames`** (which keeps the outermost frames, where the pipeline word is, LANGUAGE §11) and the step→ip map; coercions by VM step ordering. Progress, timing and breakpoints use `RunOptions.breakpoints` at each step's first instruction and the instruction after its last. | Negligible overhead (one hook call per step start/end, none per instruction); no instrumentation words in the compiled FL. |
| R13 | Share fragment: `#v=1&r=<m><payload>&i=<m><payload>&ie=<enc>`; `<m>` is `1` (deflate-raw) or `0` (stored); payload is base64url without padding. Limits on length and **inflated** size. | Short links stay short; a hostile fragment cannot expand without bound. |
| R14 | One run at a time per `Baker`. Cancellation = `AbortController` (message) plus a per-run `SharedArrayBuffer` flag when `crossOriginIsolated`; the **client watchdog terminates the Worker** after a grace period. | VM polling cannot stop a synchronous primitive (LANGUAGE §10.7); only termination can. |
| R15 | Runs default to `trust: "untrusted"` with `UNTRUSTED_LIMITS`. Callers can only lower limits. | PLAN §5. Tests and the CLI opt into `"trusted"`. |
| R16 | Test vectors are JSON beside the vocabulary; the **runner lives in `@forge/worker`** (it needs the Runner, which depends on ops). The expectation form gains `{json}` for non-byte outputs (bool, list, record). | The Runner is downstream of ops in the build order. `regex:test` and `regex:find-all` cannot be expressed as bytes. |
| R17 | Run errors reuse FL `ErrorCode`s. Four codes are added: `E_RECIPE_INVALID`, `E_NOT_READY`, `E_UNSAFE_HOST`, `E_PROTOCOL`. Cancellation is `E_ABORTED`; a watchdog kill is `E_ABORTED` or `E_LIMIT_TIME` with `terminated: true`. | Fewer concepts for the UI to render. |
| R18 | The `recipe` support vocabulary ships in **`@forge/ops`** (it needs the regex primitives) and is **internal**: it is never in the catalogue (`INTERNAL_VOCABS`). | `@forge/recipe` stays runtime-free. |
| R19 | `@forge/ops` gets a third type contract (`src/types.ts`) beyond the two the brief asked for. | Four WPs need `Catalogue` and `VocabBundle` on day one. |
| R20 | Gate 2's browser half is a Vite **harness page driven by Playwright** (added as a dev dependency by WP 2.4), plus a Node `worker_threads` run of the *same worker core*. | PLAN §6 introduces Playwright in Phase 3; Gate 2 needs a real Web Worker earlier. The harness is also usable by hand in the Browser pane. |
| R21 | Generic words (`disabled`, `breakpoint`, `fork`, `subsection`, `note`) and the four text encodings of `toggle`/`key` (`utf8 hex latin1 base64`) are kept: they are standard vocabulary, not names or formats specific to any other tool. | Avoiding every shared English word would make Forge worse, not more original. |
| R22 | PLAN §3.6's "words hand-written outside the canonical subset appear as a single opaque step" is **done by an operation**, `fl:run` (§4.5), whose parameter is the code. There is no step kind for it, and text outside the canonical subset is still a parse error. | The parser must never run arbitrary FL (R5). As a parameter the code is saved, shared, shown and attributed like any other, and it runs inside the run of the pipeline, under its limits. |
| R23 | Compiled pipelines are loaded into the internal vocabulary **`bake`** (word `bake:main`), never into `user`. User units cannot define into bundled or internal vocabularies (`E_READONLY`). | A user word can never collide with, shadow or replace the pipeline word or an op. |
| R24 | `@forge/ops` exports no loader from its main entry. `createBakerCore` **requires** a `loadBundle`, so the same core runs in Node and in the browser. | No hidden `node:fs` in a browser bundle; no hidden default. |
| R25 | **Register is a container step whose children compute a value from a copy of the data**; any op chain can produce it. | One concept covers slices, decoded fields and predicate results; no new primitive; no regex needed for slicing. |
| R26 | A **reference is `{ "ref": name }`**, allowed in op and op-test parameters of any type, checked statically for scope and at run time by the word-entry checks. | No string escaping; constraints stay in one place (the op's header). |
| R27 | Registers are **lexical**, compile to **`$name` locals** bound by `:>`, and a visible name cannot be bound again. | FL's own scoping gives per-piece and per-iteration binding for free; `$` keeps names clear of every word. |
| R28 | **Return ends the whole pipeline** and is valid only at the root and in `if` branches, compiled to `core:exit` in a lowered `if`. | It is where FL can jump; a scoped return needs an FL change. |
| R29 | `forge` stays 1; a v1 reader rejects the new kinds. | Goldens keep their meaning; the schema stays one file. |
| R30 | The step to ip map uses **line membership**, not monotonic lines. | Lowered `if` code is not in line order. |
| R31 | `forge` stays 1 for v1.2 too: slots, ext parameters, named inputs and pack ops are additive, and an older reader fails closed with `unknown-field`, `unknown-op` or `bad-value`. | The test of R29 (does any older pipeline change meaning, and does an old reader fail closed) holds for each item (Appendix B.1). |
| R32 | **A slot is a named lane on an op step.** A binary op has the slots `left` and `right`, a base-and-step op `base` and `step`. `pipe` names the slot that the data above feeds, and that slot is absent. The catalogue says which op has slots (`CatalogueOp.slot`), derived from its header. | One step kind covers joins, unions and `FIX`/`ITERATE` without a second path through every consumer (§3.2, §4.5). |
| R33 | **An ext parameter is a JSON string** holding the text form of a value of an ext kind. `@forge/recipe` never parses it: the runner coerces it with the kind's `fromText`. | The pipeline layer stays kind-blind (§3.4). |
| R34 | **A pipeline names a pack op by its qualified name.** There is no `pack` field. `PackIndex` tells the validator which vocabularies belong to a pack that is off (`pack-not-enabled`), and a link that needs a pack is a `packs-needed` failure that carries the pipeline. | The vocabulary already identifies the pack; a header list would be a second source of truth (§8.2, §7.3). |
| R36 | **A reference may carry a path**, `{ "ref": name, "path": text }`, and `forge` stays 1. The path is the one of `value:get`, checked statically against its grammar, and the reference compiles to `$name "path" "error" "" value:get`, made text with `value:to-text` for a text parameter. | A register can hold a record (`subsolve:solve`) or a list; a path reaches one field without an op step of its own, and the grammar is the one the `value` vocabulary already documents (§3.4.1, Appendix C). |
| R37 | **The compiler writes a number, a bool, a record or a list as text** before a step that takes `str` or `bytes` and before a container, by the internal word `recipe:as-data`, marked `@implicit`; a `str`, `bytes` or other value passes through unchanged. | A text op after `value:get` or a solver result should just work. A relation before a generic op is run by the same kind of line (D.4). A VM coercion cannot do it (`@forge/lang` coerces only `str` and `bytes`), and a word in the text is visible and debuggable like the Relix conversions (R35). It uses the same code as `value:to-text` (`json:compact`), so a reference path and this rule give the same text (§5.3, Appendix D). |
| R38 | **A register reference gives an ext parameter what it would give a `str` parameter.** Every reference to an ext parameter, with or without a path, is followed by the internal word `recipe:as-param`: `bytes` become `str` (strict UTF-8), a number, a bool, a record or a list becomes the text of `value:to-text`, and a `str` or an ext value passes unchanged. Data inputs are left out: a kind's text may be a program, such as a Relix expression, and data must never be read as one. The text parser also reads a reference without the word, the form written before it. | A parameter can change from `str` to `ext{kind}` without breaking a pipeline, and a register of the raw input can be given to it. The VM coercion table is unchanged, so `bytes` into an `ext` slot stays `E_TYPE`. `value:to-text` cannot be used: it would write an ext value of the register as text (§3.4, §5.2). |
| R35 | **The compiler inserts the conversions between ext kinds** that the catalogue declares (`relix:from`, `relix:run`), writes them as lines marked `@implicit`, and the parser drops them. | A conversion that is a word in the text is visible and debuggable; the VM cannot await (§5.3). |

---

## 2. Operations and the catalogue

### 2.1 Words, ops, vocabularies

A **vocabulary** is a wordlist (LANGUAGE §6). In `@forge/ops` each vocabulary is made of up to two files:

- `packages/ops/vocab/<vocab>.fth`, **one source unit**, optional. It starts with `IN: <vocab>`. It holds FL words
  (colon definitions) and `META:` blocks, including `META:` blocks that add parameter help to primitives.
- `packages/ops/src/prims/<vocab>.ts`, **TypeScript primitives**, optional. It exports `primitives: PrimitiveDef[]`.

A vocabulary needs at least one of the two. The vocabulary name is the file name without extension and MUST be a
`vocab-name` (LANGUAGE §2.11), not `core` and not `user`.

(v1.2) The **core vocabulary `input`** holds one op, `input:tab ( any tab:str -- bytes )`, which reads an input tab of the run as raw
bytes (§8.2). It lives in `packages/ops/vocab/input.fth` over one private primitive (`src/prims/input.ts`), works with no pack enabled,
and is a source (its data input is `any`). Pack vocabularies live in `packs/<name>/vocab/` and are named by the pack's manifest, and a
pack's vocabulary names are unique across core and packs (PACKS.md).

### 2.2 What makes an FL word an operation

`WordMeta.op` is true for a public colon word or primitive outside `core` with at least one input, unless it is marked `helper` (LANGUAGE §5.7, §5.9).
**A word is listed in the catalogue** (it is an *op* as far as pipelines and the UI are concerned) iff all of these hold:

1. `meta.op` is true, and `meta.exported` is true (so it is public). A word marked `helper` in its `META:` block (LANGUAGE §5.9) has `meta.op` false although it is public and has inputs, so it is not an op: a shared word can be public, callable from every vocabulary and absent from the catalogue.
2. `meta.vocab` is not in `INTERNAL_VOCABS` (`packages/ops/src/types.ts`). The constant holds eight vocabularies: `recipe` (the words compiled pipelines call, §4.3), `bake` (where the runner loads the compiled pipeline word, R23), `util` (shared FL helpers of the op vocabularies), `blockmode` (the block cipher modes and PKCS#7 padding), `random` (the host CSPRNG words), `list` (the shared sort and shuffle words), `json` (the shared JSON reader and writer) and `asn1` (the shared DER, OID and PEM words). The constant is the authority: if this list and the constant differ, the constant wins. `clock` is not internal, because its one word with no input is never an op. There is no `raise` vocabulary: the typed failure words are in `core` (LANGUAGE.md §13.6).
3. `meta.kind` is `"fl"` or `"primitive"`.
4. Every parameter has a type in `UI_PARAM_TYPES`: `bytes str int num number bool choice toggle regex charset key ext`.
   (No `any list quot record file` parameters.) A parameter of type `ext` counts only when its kind is registered **with a `fromText`**: a kind with no faithful text form cannot be a parameter, and an op that has one fails this rule and is not an op (§3.4).
5. The effect is checked and has exactly one output: `outputs.length === 1`, `unchecked === false`,
   `variadicInput === false`.
6. It is the canonical entry: `meta.qname === vocab + ":" + meta.name`. Aliases (extra names for the same entry)
   are listed under `aliases` and never as ops of their own.

**Chainable** (defined once, used everywhere): an op is *chainable* iff it is a catalogue op. A pipeline `op` step or op test may name only chainable ops. The `magic` vocabulary (§4.4) follows the rule unchanged: `magic:identify` and `magic:is-format` are ordinary catalogue ops (bytes in, one output, a `choice` parameter), and `magic:is-format`, whose output is `bool`, is a predicate.

A word that fails 2 to 5 is simply not an op; that is not an error (except the missing `doc`/`category` case of §2.4). The pipeline words (`recipe:section`, which takes a
`quot`) fail rule 2 and rule 4.

The **data input** of an op is `effect.inputs[0]`; parameters are the remaining inputs (`meta.params`). A pipeline step
supplies the data from the previous step and the parameters as literals. An op whose data input is `any` is a **source**: it ignores the data above it (`input:tab`, `relix:input`, `relix:recur`; §8.2). A catalogue op needs at least one input, which is why a source declares `any` rather than none.

### 2.3 The catalogue

`dist/catalogue.json` is generated at build time from the **loaded runtime**, so it cannot disagree with the code.
Types: `Catalogue` and `CatalogueOp` in `packages/ops/src/types.ts`.

```jsonc
{
  "format": 1,
  "version": "5b1c9e7f02a4d3c8",      // see below
  "vocabs": ["base64", "classical", "hex", "regex", "text"],
  "ops": [
    {
      "qname": "classical:rot",
      "name": "rot",
      "vocab": "classical",
      "category": "Classical ciphers",
      "doc": "Rotate each ASCII letter by a fixed amount; other bytes pass through.",
      "aliases": ["rot13"],
      "seeAlso": ["classical:atbash"],
      "input": "bytes",
      "output": "bytes",
      "effect": "( bytes amount:int[0..25]=13 -- bytes )",
      "params": [
        { "name": "amount", "type": "int", "index": 1, "required": false,
          "constraint": { "min": 0, "max": 25 }, "default": 13, "doc": "Shift (13 = ROT13)" }
      ],
      "effects": [],
      "version": "1",
      "hash": "<64 lowercase hex digits>",
      "needsHardKill": false
    }
  ],
  "conversions": [ { "from": "table", "to": "relation", "op": "relix:from" } ]   // optional, see below
}
```

An `ext` input or output also carries its kind: `inputKind` follows `input` and `outputKind` follows `output`, both
present only when the type is `ext` (`"table"` for `ext{table}`). An op may further have `previousHashes` (after `hash`)
and `slot` (last). The key order of `CatalogueOp` is `qname name vocab category doc aliases seeAlso input inputKind output
outputKind effect params effects version hash previousHashes needsHardKill slot`; the optional keys are omitted when
they do not apply, so an op that has none of them serialises as it always did.

Rules:

- `ops` is sorted by `qname` in code-point order, `vocabs` likewise. Key order inside an op is exactly the order of
  `CatalogueOp`. `params` is `WordMeta.params`, then, for a user word, what it asks for while it runs, each marked `asked: true` (`AskedParam`, UI.md §5.7). `input`/`output` are `inputs[0].type` / `outputs[0].type`.
- `vocabs` lists exactly the vocabularies that have at least one entry in `ops`.
- `needsHardKill` (R11) is computed by `buildCatalogue`: it is true iff the op, or any word reachable from it through
  `CompiledWord.deps` (transitively, FL words only), is a regex-engine primitive (`isRegexPrimitive(qname)`, §4.1) **or a
  primitive that declares `hardKill: true`** in its `PrimitiveDef` (an optional field). The Relix pack declares it on each
  primitive that runs the engine (the terminals and the FL batch loop), and may drop the declaration where its
  cancellation works through the shared flag. An untrusted run without `hardKill` refuses a pipeline that reaches such an
  op, as it does for a regex (§4.1, §8.6). The compiler appends `relix:run` to a pipeline that ends in a relation, so
  `recipeNeedsHardKill` counts that implicit word as a step (§5.3). `input:tab` and `relix:input` need no hard kill.
- `slot` is the name of the **slot parameter** (§3.2, `op` slots; R32). `buildCatalogue` sets it iff the op's data input
  and its **first parameter** both have type `ext` with a kind in `SLOT_KINDS` (`["relation"]`); that first parameter is
  then the slot parameter. Its **name selects the family** (`SLOT_FAMILIES`, in `@forge/ops` and `@forge/recipe`):

  | slot parameter | slots | pipeable | the data input is |
  |---|---|---|---|
  | `right` | `left`, `right` | both | `left` |
  | `step` | `base`, `step` | `base` | `base` |

  A slot parameter with any other name is a **build error** in `buildCatalogue` (it names the op and the two accepted
  names): the op is a pack bug, not an op that quietly has no slots. The slot parameter is never in a pipeline's `params`
  (its value is the lane, §3.2) and it must be the first parameter, so that the compiled code can evaluate the lanes
  before it pushes any literal (§5.3). Every op with a relation data input and a relation first parameter is a slot op:
  there is no unary operator that takes a relation as its first parameter. `@forge/recipe` reads `slot` and nothing about
  kinds (`CatalogueOpView.slot`), so it stays kind-blind.
- `previousHashes` lists earlier hashes that still count for a pin (§3.10): at most 4, newest first, each
  `^[0-9a-f]{64}$`, none equal to `hash`. `buildCatalogue` reads them from `vocab/pins-compat.json` (`{ "<qname>": ["<hash>", …] }`,
  shipped as `{}`) through `BuildCatalogueOptions.pinsCompat`; an entry for an op that is not in the catalogue is ignored.
  The script that writes the file is `npm run pins:compat` (§3.10). The schema bounds the list (`maxItems: 4`, 64 hex digits
  each); that no entry equals `hash` is checked by `catalogueIssues`, since a schema cannot compare two fields.
- `inputKind` and `outputKind` are the kind of an `ext` data input or output, and are what `planConversions` compares (§5.3).
- `conversions` (optional, on `Catalogue`) declares the implicit conversions between ext kinds (§5.3):

  ```ts
  interface CatalogueConversion {
    readonly from: string;   // an ext kind name, or a tag
    readonly to: string;
    readonly op: string;     // the qualified name of the word that converts
    readonly atEnd?: true;   // also apply it to the value that the recipe ends with
  }
  ```

  The pack's manifest declares them and `buildCatalogue` copies them in. `op` must be a catalogue op whose data input is the
  `from` kind and whose output is the `to` kind, and all of whose parameters have defaults. For the Relix pack:
  `table` to `relation` by `relix:from`, and `relation` to `table` by `relix:run` with `atEnd`. The list is **not** part of
  `version` (which hashes `ops` only), and `@forge/recipe` reads it as `CatalogueView.conversions`.
- `version` is the first 16 hex digits of `sha256(JSON.stringify(ops))` (the `sha256` exported by `@forge/lang`, UTF-8).
  Changing any op's name, doc, signature or hash changes it, and so does adding `slot` to an op. An op's `previousHashes` is left out of the hashed text, so adding or changing it does not change `version`: the list comes from `vocab/pins-compat.json`, which only the build of `catalogue.json` reads (§3.10), while the help and checks documents and the baker's skew check build a catalogue without it and must arrive at the same `version`. Pipelines
  record it as `catalogue` (§3.1). With packs, the merged catalogue has a different `version` for each set of enabled packs, so a
  pipeline's stamp is the **core** version, never the merged one (§3.1, §7.3).
- The catalogue does **not** contain source text or `source`. It is a projection of `WordMeta`, not a copy. In particular it carries no `discovery` metadata (`use-when`, `link`, `inverse`, option help): those, and the examples, are in the separate help document (§2.7), so that the catalogue, which every page loads and whose `version` every pipeline records, does not grow and its `version` does not change when help text does. A shared `choice<…>` type (LANGUAGE §5.12) is expanded in `effect` and `params`, which are therefore identical to those of a word with the same inline `choice{…}` list.

`buildCatalogue(runtime, { bundleVocabs?, warn? }): Catalogue` algorithm: for each vocabulary in `runtime.dictionary.vocabs()` other
than `core` and `INTERNAL_VOCABS` (these are skipped outright, never inspected); for each name in `listWords(runtime.dictionary, vocab)`; let
`meta = runtime.meta(vocab + ":" + name)`; keep it iff §2.2 holds; if it lacks `doc` or `category`, **throw** when `vocab` is a
bundle vocabulary, otherwise (a user unit) skip it and call `warn`; compute `needsHardKill`; project; sort; hash. The function works on any
runtime, so Phase 3 can rebuild a catalogue after the user defines a word in `user` (a promoted pipeline appears like
any other op).

**JSON Schema** (`packages/ops/src/catalogue.schema.json`, draft 2020-12). It references the `WordMeta` schema
(`WORD_META_SCHEMA` from `@forge/lang`, which MUST be added to the Ajv instance first):

```json
{
  "$schema": "https://json-schema.org/draft/2020-12/schema",
  "$id": "urn:forge:schema:catalogue:1",
  "title": "Forge operation catalogue, format 1",
  "type": "object",
  "properties": {
    "format": { "const": 1 },
    "version": { "type": "string", "pattern": "^[0-9a-f]{16}$" },
    "vocabs": {
      "type": "array",
      "items": { "type": "string", "pattern": "^[A-Za-z][A-Za-z0-9_-]{0,63}$" },
      "uniqueItems": true
    },
    "ops": { "type": "array", "items": { "$ref": "#/$defs/op" } },
    "conversions": { "type": "array", "items": { "$ref": "#/$defs/conversion" } }
  },
  "required": ["format", "version", "vocabs", "ops"],
  "additionalProperties": false,
  "$defs": {
    "conversion": {
      "type": "object",
      "properties": {
        "from": { "type": "string", "pattern": "^[a-z][a-z0-9-]{0,63}$" },
        "to": { "type": "string", "pattern": "^[a-z][a-z0-9-]{0,63}$" },
        "op": {
          "$ref": "https://forge.darkcollective.com/schemas/word-meta.schema.json#/$defs/qname"
        },
        "atEnd": { "const": true }
      },
      "required": ["from", "to", "op"],
      "additionalProperties": false
    },
    "op": {
      "type": "object",
      "properties": {
        "qname": {
          "$ref": "https://forge.darkcollective.com/schemas/word-meta.schema.json#/$defs/qname"
        },
        "name": {
          "$ref": "https://forge.darkcollective.com/schemas/word-meta.schema.json#/$defs/wordName"
        },
        "vocab": {
          "$ref": "https://forge.darkcollective.com/schemas/word-meta.schema.json#/$defs/vocabName"
        },
        "category": { "type": ["string", "null"], "maxLength": 200 },
        "doc": { "type": ["string", "null"], "maxLength": 2000 },
        "aliases": {
          "type": "array",
          "items": {
            "$ref": "https://forge.darkcollective.com/schemas/word-meta.schema.json#/$defs/wordName"
          },
          "uniqueItems": true
        },
        "seeAlso": {
          "type": "array",
          "items": {
            "$ref": "https://forge.darkcollective.com/schemas/word-meta.schema.json#/$defs/qname"
          },
          "uniqueItems": true
        },
        "input": {
          "$ref": "https://forge.darkcollective.com/schemas/word-meta.schema.json#/$defs/paramType"
        },
        "inputKind": { "type": "string", "pattern": "^[a-z][a-z0-9-]{0,63}$" },
        "output": {
          "$ref": "https://forge.darkcollective.com/schemas/word-meta.schema.json#/$defs/paramType"
        },
        "outputKind": { "type": "string", "pattern": "^[a-z][a-z0-9-]{0,63}$" },
        "effect": { "type": "string", "maxLength": 4000 },
        "params": {
          "type": "array",
          "items": {
            "$ref": "https://forge.darkcollective.com/schemas/word-meta.schema.json#/$defs/param"
          }
        },
        "effects": {
          "type": "array",
          "items": { "enum": ["+async", "+random", "+time", "+media"] },
          "uniqueItems": true
        },
        "version": { "type": "string", "maxLength": 200 },
        "hash": { "type": "string", "pattern": "^[0-9a-f]{64}$" },
        "previousHashes": {
          "type": "array",
          "items": { "type": "string", "pattern": "^[0-9a-f]{64}$" },
          "maxItems": 4,
          "uniqueItems": true
        },
        "needsHardKill": { "type": "boolean" },
        "slot": { "enum": ["right", "step"] }
      },
      "required": [
        "qname",
        "name",
        "vocab",
        "category",
        "doc",
        "aliases",
        "seeAlso",
        "input",
        "output",
        "effect",
        "params",
        "effects",
        "version",
        "hash",
        "needsHardKill"
      ],
      "additionalProperties": false
    }
  }
}
```

### 2.4 Vocabulary sources: layout, rules, scanner

**`.fth` rules.** Each unit:

1. contains exactly one `IN:` and it names the file's vocabulary; it contains no `VOCAB`;
2. does not use `PRIMITIVE` (all primitives of the bundle are already bound by `createRuntime`, LANGUAGE §5.11);
3. is definitions only (LANGUAGE §9);
4. reaches other vocabularies by `USING:` or `vocab:word` only, never by loading order assumptions;
5. gives every public word a header, and (outside internal vocabularies) a `doc` and a `category`; `buildCatalogue`
   throws for a bundle op that lacks either (and only warns for user vocabularies);
6. uses `META:` for `param` help, `alias` and `see-also`, and for the discovery clauses `use-when`, `link`, `inverse` and `helper` (LANGUAGE §5.9). `inverse` names a word of the same vocabulary only, because a `META:` clause is token text like any other and a cross-vocabulary `inverse` would create the dependency cycles that `see-also` already causes; `checks` is reserved.

**Primitive modules.** `src/prims/<vocab>.ts` has `export const primitives: readonly PrimitiveDef[]`. Every def has
`vocab` equal to the file name. Rules:

- Follow LANGUAGE §10.5 (pure: never mutate an argument, never return an alias of one) and §4.4 (plain JS payloads).
  A primitive whose output slot is `list` returns an array of **tagged `Value`s** (build them with `valueHelpers` from
  `@forge/lang`: a record element is `{ tag: "record", v: Map }`), and a `record` output is a `Map<string, Value>`.
- Always give `doc` and `category`. Param help comes from `META:` in the `.fth` (a `PrimitiveDef` has no per-param doc).
- Bump `version` (default `"1"`) when behaviour changes. The hash of a primitive covers its header and `version` only,
  **not** its TypeScript body (LANGUAGE §12.4), so the version is what makes pins notice a behaviour change.
- Failures: a decoding failure is `ForgeError` `E_COERCE` (the precedent is `hex>bytes`, LANGUAGE §13.5); a bad
  argument value is `E_RANGE`; oversize results are checked by the VM.
- No imports of Node or DOM APIs. Heavy dependencies sit behind dynamic `import()` inside the module (PLAN §3.5).

**Scanner** (`scanVocab`, a pure function over `SourceFile[]` and the list of primitive-module names, in `src/scan.ts`):

1. For each `*.fth`: strip nothing; call `read(source)` from `@forge/lang` (a lexical error fails the scan with the
   file name). Check the rules above that are checkable from tokens (1, 2, and that every `qword`/`USING:` vocabulary
   exists).
2. `deps(unit)` = (names listed in `USING:` forms) ∪ (the `vocab` of every `qword` token) ∪ (the `vocab` of every qualified shared-type reference `name:choice<vocab:type>` found in a `header` token), minus `core` and the unit's own
   vocabulary, sorted by code point. A header is one raw token, so the scanner reads those references out of the header text (string literals removed first); an unqualified `choice<type>` names the unit's own vocabulary or one of its `USING:` vocabularies and adds nothing. A dependency MUST be a vocabulary that has a `.fth` or a primitive module,
   else the scan fails (`unknown vocabulary 'x' used by y.fth`).
3. Order the units by dependency (Kahn's algorithm, ties broken by vocabulary name in code-point order). A cycle fails
   the scan and the message lists the cycle.
4. Vocabularies that have only a primitive module need no ordering: all primitives are bound before any unit loads.

**Providers.** `VocabSourceProvider` (types.ts) finds the files:

- `src/sources-node.ts` (entry `@forge/ops/node`; exports `createNodeProvider(root?)` and `loadBundleNode`): lists
  `vocab/*.fth` with `node:fs`, and loads primitive modules by dynamic `import()` of the files in the `prims/` directory next to
  the module. **Which extension:** the provider looks at the extension of its own `import.meta.url`: `.ts` (running from `src/`
  under Vitest) selects `prims/*.ts`; `.js` (running from `dist/`) selects `prims/*.js`. Files matching `*.d.ts` and
  `*.test.*` are always excluded. `root` defaults to the package root (`..` from `src/` or `dist/`).
- `src/sources-vite.ts` (entry `@forge/ops/vite`; exports `createViteProvider()` and `loadBundleVite`):
  `import.meta.glob("../vocab/*.fth", { query: "?raw", import: "default", eager: true })` and the lazy
  `import.meta.glob(["./prims/*.{ts,js}", "!./prims/*.d.ts", "!./prims/*.test.*"])`. Primitive modules therefore become lazy chunks
  (PLAN §4: op modules are lazy). The globs list both extensions so the same file works whether Vite reads `src/` or `dist/`;
  both vocab and prims paths are relative to the file, which sits next to `vocab/` (one level up) in both trees.
  **Making it work from the pre-built package:** `package.json` maps `"./vite"` to the **built** file `./dist/sources-vite.js`
  (types: `./dist/sources-vite.d.ts`) and `files` ships `src`, `dist` and `vocab`. Vite treats a workspace-linked package as source,
  so `import.meta.glob` (left intact by `tsc`) is transformed by Vite itself and the globs resolve against `dist/prims/*.js`. It must
  not map to `src/`: the primitive modules would then import `src/regex-engine.ts`, a second copy of the module whose registry
  of regex primitives (`needsHardKill`) `dist/catalogue.js` never sees, and the browser catalogue (and its `version`) would differ
  from the build-time one. The Gate 2 browser harness is the
  test that this works in a real Vite build (G2-5), and a unit test imports `@forge/ops/vite` under Vitest.

`createBundleLoader(provider)` returns `loadBundle(names?)`: it scans once, then returns, for the requested
vocabularies plus their transitive dependencies, a `VocabBundle`: names sorted, units in dependency order, and the
primitives of every included vocabulary (primitive modules are imported on demand, so asking for `["hex"]` never
loads the regex engine). Asking for the `recipe` vocabulary brings `regex` and `base64` with it, because `recipe.fth`
references them. **The Runner always requests `recipe`** in addition to what the caller asked for (§8.2), so
`InitInfo.vocabs` is the full closure.

### 2.5 Runtime assembly

`assembleRuntime(bundle, options?)`:

1. `rt = createRuntime({ primitives: bundle.primitives, limits: options.limits })`. This binds every primitive into
   its vocabulary (creating it) and `core` (the FL prelude of LANGUAGE §13.8 included).
2. For each `unit` of `bundle.units`, in order: `rt.load(unit.source, { unit: unit.name, trusted: false })`. A
   `ForgeError` is rethrown with the unit name prefixed to the message; assembly is all-or-nothing from the caller's
   point of view.
3. For each extra unit (`options.units`, user vocabularies), the same, `trusted: false`, but **first** the unit's source is read
   with `read()` and every `IN:` form is checked: if it names a bundle vocabulary, an internal vocabulary or `core`, assembly
   fails with a `ForgeError` `E_READONLY` (`detail.vocab`) before the unit is loaded (R23). A unit may define into `user` or a
   new vocabulary. (A user unit cannot hide an `IN:` from this check: `IN:` is a reserved word token.)

**Load order and dependencies.** Primitives first, then units by dependency order. A unit may therefore call any
primitive of any bundled vocabulary and any word of a unit that precedes it.

`trusted: false` everywhere: bundled `.fth` units need no `PRIMITIVE` and no write to `core`, and the same code path
loads user units.

### 2.6 Build

`npm run build -w @forge/ops` = `tsc -p tsconfig.build.json`, then `tsc -p tsconfig.scripts.json`, then
`node dist-scripts/catalogue.js`, which: creates `createNodeProvider()`, calls `loadBundleNode("all")`, `assembleRuntime`,
`buildCatalogue`, validates the result against `catalogue.schema.json`, and writes `dist/catalogue.json` and a copy of the
schema; then `node dist-scripts/help.js`, which writes the help document (§2.7). Failures (scan errors, a `.fth` that does not compile, schema violations) fail the build with a message that
names the file. `package.json` exports `.`, `./node`, `./vite`, `./catalogue.json`, `./catalogue.schema.json`, `./help.json` and `./help.schema.json`; `files` is
`["dist", "src", "vocab"]`.

The UI imports the catalogue as an asset (`import url from "@forge/ops/catalogue.json?url"`, fetched lazily; allowed by
`connect-src 'self'`, PLAN §10) and lists ops from it without loading any vocabulary code.

### 2.7 The help document

`dist/help.json` holds what a help page knows about an operation and the operations list does not need: a "use when" line, links to the standard or article that defines the format, the op that undoes it, the help of the options of a shared `choice` type, and worked examples chosen from the test vectors. It is a second file, loaded lazily, because `catalogue.json` is read at start-up and its `version` is stored in every pipeline (§2.3, `catalogue`): bulk added to it would cost every page load and invalidate every stored pipeline. The catalogue is **not** changed by the help document: `CatalogueOp`, `Catalogue.format` (1) and `Catalogue.version` are exactly what they would be without it.

**Shape.** Types: `HelpDoc`, `HelpOp`, `HelpExample`, `HelpLink` and `VectorFile` in `packages/ops/src/types.ts`; schema `packages/ops/src/help.schema.json` (draft 2020-12, `$id: urn:forge:schema:help:1`, `additionalProperties: false` throughout, copied to `dist/`).

```jsonc
{
  "format": 1,                       // HELP_FORMAT
  "catalogue": "dc2ccf85cbd779d4",   // Catalogue.version this document was built against
  "version": "2f3d67907b65cdc0",     // first 16 hex digits of SHA-256 over JSON.stringify(ops)
  "ops": [                           // sorted by qname; only ops that have something to say
    {
      "qname": "base64:decode",
      "useWhen": "Text that looks like letters, digits, plus and slash, ending in = signs.",   // or null
      "links": [ { "url": "https://www.rfc-editor.org/rfc/rfc4648#section-4", "label": "RFC 4648, section 4" } ],
      "inverse": "base64:encode",    // after the symmetric closure, or null
      "optionDocs": { "padding": { "none": "No padding." } },   // omitted when empty
      "examples": [
        {
          "title": "Decode plain text",
          "note": "…",                // or null
          "ref": "RFC 4648 §10",      // the vector's ref, or null
          "params": {},               // the vector's params as written; omitted ones take the catalogue defaults
          "input": { "value": "Zm9vYmFy", "enc": "utf8" },
          "expect": { "value": "foobar", "enc": "utf8" }   // as written: a value, an { error } or a { json }
        }
      ]
    }
  ]
}
```

(The values shown are illustrative; the key order inside a `HelpOp` is the order above, so the file is deterministic and `version` is a content id like the catalogue's.)

**`buildHelp(runtime, catalogue, vectorFiles): HelpDoc`** (`packages/ops/src/help.ts`, pure; the caller reads the vector files) throws an `Error` that names the file and vector index, or the words, on a violation:

1. The catalogue MUST have been built from this runtime (the catalogue is rebuilt and its `version` compared), else the build fails.
2. For each catalogue op, `useWhen`, `links` and `optionDocs` are copied from `runtime.meta(qname).discovery`.
3. `inverse` is the **symmetric closure** of the declared `inverse` clauses of catalogue ops (LANGUAGE §5.9). A declared target that is not a catalogue op is an error (`a: inverse b is not an operation`). If `A` declares `B` and `B` declares nothing, `B` gets `A`; if `B` declares `A` too, nothing changes; if `B` declares some `C` other than `A`, or two words declare the same target that declares nothing, the build fails and names the words. Declarations win over implied entries; a word that declares itself keeps itself.
4. `examples` come from the vectors that carry the `example` key (§9.1), grouped by the canonical op (an alias is resolved through the catalogue). Rules: the vector's `op` is a catalogue op; `title` is a non-empty string; at most **3** examples per op; titles unique within an op; `input.value`, each encoded parameter value and `expect.value` at most **2048** code points. Order is the order in the vector files.
5. An op is kept iff it has a `useWhen`, a link, an `inverse`, `optionDocs` or an example. The ops are sorted by `qname` in code-point order.

**Examples with setup steps.** A vector that carries `setup`, `finish`, `inputs` or slot fields (§9.1) may carry `example` too. `buildHelp` copies those fields, as written, into the help example: `HelpExample` gains the optional `setup`, `finish`, `inputs`, `pipe`, `left`, `right`, `base` and `step`, omitted when the vector has none, so an example of an older vector is unchanged. A copied step must be an `op` step of the catalogue (an alias resolves) and a lane must be an object with `steps`; anything else fails the build and names the file and the vector. The help dialog is to show the steps before and after the op in plain words ("Start with: Parse CSV"; UI.md §2.3 says that it does not yet: the fields are in `help.json` and the dialog ignores them). The example is still one op on one input.

**Build.** `scripts/help.ts` (compiled to `dist-scripts/help.js`, run by `npm run build -w @forge/ops` after the catalogue step) loads the whole bundle, builds the catalogue, reads `vocab/*.test.json`, runs `buildHelp`, validates the result against `help.schema.json` with Ajv, fails above the size budget `HELP_MAX_BYTES` (1 572 864 bytes, 1.5 MiB raw) and writes `dist/help.json` and `dist/help.schema.json`. `@forge/ops/help.json` and `@forge/ops/help.schema.json` are in `exports`; the main entry exports `buildHelp`, `HELP_FORMAT`, `HELP_MAX_BYTES` and the types. At the time of writing the file has 135 operations and about 283 KB.

**Lazy load and the catalogue-version rule.** A consumer must not import the document at start-up. The web app makes a dynamic `import("@forge/ops/help.json")` the first time the help dialog opens (its own chunk), caches the load, does not cache a failure, and applies **the catalogue-version rule** (`apps/web/src/ops/help-data.ts`; UI.md, the operations help dialog). `help.catalogue` is the version of the catalogue the document was built against, and the catalogue the pane shows can differ from it for one benign reason: user words (vocabulary `user`) change the version of the whole catalogue but not one bundled op. So:

- the versions are equal: every op of the document that the catalogue has is used;
- they differ and the catalogue has no user words: the document belongs to another build and is ignored altogether (wrong examples are worse than none);
- they differ and the catalogue has user words: the version of the bundled catalogue (the static file the app loaded at start) is read; if it equals `help.catalogue` the document is used for every op that is not a user word, otherwise (or if it cannot be read) it is ignored.

A user word never gets help from the document, whatever its name. Help from user units is not built into `help.json` at all: it is built from the bundle only, so the `link` clauses of a user's own words never reach it.

---

## 3. Pipeline JSON v1.5

Types: `packages/recipe/src/types.ts`. The accept/reject behaviour of the JSON Schema in §3.9 and of the reference
validator (§3.7) MUST agree on every structural question; the validator additionally knows the catalogue and
produces precise issues.

Version 1.1 adds two step kinds, `register` and `return` (§3.2), and the register reference `{ "ref": … }` as a
parameter value (§3.4), with their issues (§3.7), limits (§3.8) and schema (§3.9). It is additive: a pipeline that uses
none of them is a v1 pipeline, with the same canonical JSON, text and share fragment (CR124 and the goldens of §12). `forge`
stays `1` for both (R29), so a v1 reader rejects a v1.1 pipeline with an error rather than misreading it (Appendix A.11).
The compiled FL of the new constructs is in §5, and their text form in §6.

Version 1.2 (the Relix wave, Appendix B) adds, on the `op` step, the **slots** `pipe`, `left`, `right`, `base` and `step` (§3.2), the **`ext` parameter type** (§3.4), and the issue codes `bad-slot`, `missing-slot`, `unused-pipe` and `pack-not-enabled` (§3.7). It is additive in the same way: a pipeline that uses none of them is a v1 or v1.1 pipeline, with the same canonical JSON, text and share fragment (CR231 and the goldens of §12), and `forge` stays `1` (R31), so an older reader rejects a v1.2 pipeline with `unknown-field`, `unknown-op` or `bad-value` and never misreads it (Appendix B.11). A pipeline also names packs' ops by their qualified names and carries no list of packs (§8.2, R34).

Version 1.3 (Appendix C) lets a register reference carry a **path**, `{ "ref": "solved", "path": "key" }`: the part of the register's value at that path, in the grammar of `value:get` (§3.4.1). It is additive in the same way: a pipeline without a path is a v1.2 pipeline, with the same canonical JSON, text and share fragment, and `forge` stays `1` (R36), so an older reader rejects a pipeline that has a path with `unknown-field` at the `path` member and never misreads it (Appendix C.9).

Version 1.4 (Appendix E) adds the top-level, optional **`options`**: the pipeline options that packs declare (the modes of the math packs, MATH.md §4.4), `{ "options": { "math.angle": "deg" } }` (§3.1). It is additive in the same way: a pipeline without `options` is a v1.3 pipeline, with the same canonical JSON, text and share fragment, and `forge` stays `1`, so an older reader rejects a pipeline that has `options` with `unknown-field` at `/options` and never misreads it (Appendix E.8). It adds the issue codes `unknown-option` and `bad-option` (§3.7).

### 3.1 The document

```jsonc
{
  "forge": 1,                      // recipe format version. Required. Must be the integer 1.
  "name": "Decode blob",           // optional, at most 120 characters
  "description": "…",              // optional, at most 2000 characters
  "catalogue": "5b1c9e7f02a4d3c8", // optional: Catalogue.version the recipe was created with
  "options": { "math.angle": "deg" }, // optional (v1.4): pipeline options, see below
  "steps": [ /* Step[] */ ]        // required
}
```

No other keys. `name`, `description` and `catalogue` are metadata and never affect running. A pipeline with a different
`catalogue` than the one in use is valid and produces a `catalogue-mismatch` warning; the real safeguard is per-step
pinning (§3.10). The `forge` field is `1` for every version of the format, v1 to v1.5.

**`options`** (v1.4). An object of **scalar** values (a string of at most 64 code points, a finite number or a boolean), at most 32 entries (`RECIPE_LIMITS.maxOptions`). A key is `<pack-id>.<name>`, both lower-kebab-case, at most 64 characters (`OPTION_KEY_RE`). A pack declares the options it understands in its manifest: key, label, type (`choice` or `toggle`), the choices of a choice, and the default (PACKS.md §2.2). The options change what a **kind method or a pack word** does and never what a core word does on plain numbers (MATH.md §4.4). At run time they become `RunOptions.options`, which a primitive reads with `ctx.option(key)` (§8.2: `BakeOptions.options` is applied over the pipeline's `options`). FL code cannot set an option. Rules:

- *Structure* (with or without a catalogue): the value of `options` is an object (`type`), at most 32 entries (`limit`), each key matches `OPTION_KEY_RE` (`bad-value`), each value is a scalar (`type`; a string over 64 code points or with a lone surrogate is `bad-value`).
- *Against the catalogue* (the page gives the validator `CatalogueView.options`, the options of the **enabled** packs, and `ValidateOptions.packs.options`, the key to pack map of **every** pack of the build): a key that an enabled pack declares is checked against its declaration, and a wrong type or a value outside the choices is `bad-option`; a key that a known pack declares while the pack is off is `pack-not-enabled` (an error, as for an op of a pack that is off, §8.2, so a share link asks to enable the pack: `packs-needed`); a key that no known pack declares is `unknown-option`. Without a catalogue only the structure is checked.
- *Canonical form*: keys sorted, and an option equal to the **default** that the manifest declares is omitted, so equal pipelines have equal canonical text (`canonicalRecipe` and `resolveRecipe` need the catalogue for this; `normaliseRecipe` does not know defaults and keeps every option). An option that the catalogue does not declare is kept as written. `options` is omitted when empty. The order of the keys of a pipeline is `forge name description catalogue options steps`.
- *A default never changes after release*: a changed behaviour is a new key.

**`catalogue` and packs.** With packs, the merged catalogue differs in `version` for each set of enabled packs, so a `catalogue` stamp taken from it would raise `catalogue-mismatch` for every reader with another set. The rule: **`recipe.catalogue` is the core catalogue version, or it is absent.** The page keeps the merged catalogue for the operations pane, the forms and `fit`, and passes the pipeline layer (`validateRecipe`, `encodeShare`, `compileRecipe` and every stamp) a view of it whose `version` is the core version. A pipeline with no pack op is therefore compared against the core version whatever packs are on. For a pipeline that has at least one op in a pack vocabulary (which needs `packs`, §8.2) the validator does not raise `catalogue-mismatch`, `encodeShare` omits `catalogue`, and the page never stamps it. The runner drops `catalogue-mismatch` from the warnings it returns: under closure loading its catalogue is partial (neither the core version nor the merged one), the page validated the pipeline against the full catalogue and owns that warning, and the per-step pins are the safeguard.

### 3.2 Steps

Every step is an object with a string `kind`. Common optional fields on every kind except `comment`:
`disabled` (boolean), `breakpoint` (boolean), `note` (string, at most 500 characters).

**`op`** — run one operation.

```jsonc
{ "kind": "op", "op": "classical:rot", "params": { "amount": 13 }, "hash": "<64 hex>",
  "disabled": false, "breakpoint": false, "note": "…" }
```

`op` is the canonical qualified name (§2.3); an alias is accepted by the validator with an `alias-used` warning and
rewritten by `resolve`. `params` maps parameter names (`^[a-z][a-z0-9-]{0,63}$`) to values (§3.4); omitted parameters
take the catalogue default (§3.5). `hash` is the pin (§3.10).

**Slots on an `op` step** (v1.2). A *binary* op (a join, a union) takes two relations, and a *base-and-step* op (`relix:fix`,
`relix:iterate`) takes a base and a step. The pipeline says where the second input comes from with **slots**: named inputs of
the step that hold a *lane*, a list of steps like a `fork`'s `steps`. The pipeline's own `steps` is the *main line*. A slot
op is a catalogue op with a `slot` (§2.3): `right` gives the slots `left` and `right`, `step` gives `base` and `step`.
The data input of the op is its first slot (`left` or `base`); the slot parameter is its second (`right` or `step`).

> **The pipe rule.** Every step reads the output of the step above it. A slot step records which slot that data feeds, as
> `"pipe": "left"`, `"pipe": "right"` or `"pipe": "base"`. The slot that `pipe` names is **absent**. Every other slot holds
> a lane. A slot step with no `pipe` has a lane in every slot, and the data above is not used.

| family | `pipe` | `left` | `right` | the data above feeds | meaning |
|---|---|---|---|---|---|
| binary | `"left"` | absent | lane | the left input (the op's data input) | the usual form: the pipeline is on the left |
| binary | `"right"` | lane | absent | the right input (the slot parameter) | the main line is on the right; for a left join or a difference this is a different query from `"left"` |
| binary | absent | lane | lane | nothing | both inputs are lanes; the data above is dropped |

| family | `pipe` | `base` | `step` | the data above feeds | meaning |
|---|---|---|---|---|---|
| base-and-step | `"base"` | absent | lane | the base (the op's data input) | the usual form; the `step` lane is always explicit |
| base-and-step | absent | lane | lane | nothing | both are lanes; the data above is dropped |

`"pipe": "step"` does not exist (`bad-value`): inside the `step` lane the data is the accumulator, which the source op
`relix:recur` reads, never the data from above. A slot is a **lane object**, `{ "steps": [ … ] }`, closed, so that it can
carry fields later without a format change. A slot step stays `"kind": "op"` and keeps `params`, `hash`, `disabled`,
`breakpoint` and `note`. The slot parameter is **never** in `params` (`bad-slot`, `slot-in-params`), and `resolve` makes
every parameter explicit except it.

```json
{ "kind": "op", "op": "relix:theta-join", "params": { "on": "customer_id = id" }, "pipe": "left",
  "right": { "steps": [
    { "kind": "op", "op": "relix:input", "params": { "tab": "customers.csv" } },
    { "kind": "op", "op": "relix:select", "params": { "cond": "country = 'NZ'" } } ] } }
```

*What a lane computes.* A lane is a scope with the semantics of a `register`'s children. It runs on **a copy of the data
that enters the slot step**, in document order (`left` before `right`, `base` before `step`, whatever the order of keys in the
JSON), and the value its last step leaves is the input of the op for that side. The data entering the slot step is
unchanged by the lane. A lane that starts with a source op (`relix:input`, `input:tab`, `relix:recur` and the other sources,
§2.2) ignores the data it is given; a lane that starts with byte steps works on that copy, so the format does not require a
source and there is no "lane with no data" case. The step then has the stack effect `( x -- y )` like every step. A failing
lane fails the pipeline at its own path. Orders of evaluation matter only for effects and errors.

*Registers, `return` and references.* A register defined earlier in the list that holds the slot step is visible in the
step's own `params` and in the steps of both lanes. A register defined in a lane is bound in that lane only, so two lanes may
use the same name, and a name visible at the step cannot be bound again. A register at the top of a lane takes the copy of
the data that entered the step. **`return`** is valid only in the root list and in the branches of an `if` in a valid position
(above), so a `return` in a lane, or in an `if` inside a lane, is `bad-position` with `detail.slot`; one after the slot step,
in the main line, is valid. A register cannot be a slot's source (a reference is accepted in `params` only, §3.4): to use
one sub-expression twice, save a relation and read it with a source op in both lanes. A `relix:recur` is valid only inside a
`step` lane, at any depth (§3.7).

*What is format and what is editor.* The format checks the two tables above (`bad-slot`, `missing-slot`, and the schema).
It does **not** require that a first step has no `pipe`: a `pipe` on a first step is valid, and feeds a copy of the data that
entered the list (on the main line that is the input bytes, so the run fails with `E_TYPE` at that step; in a lane it is the
data that entered the outer slot step). A step after the first with no `pipe` is valid and warns (`unused-pipe`). The
**editor's normal form** is stricter, and applied after every edit by `apps/web/src/state/slot-normal.ts`: (1) a first step
has no `pipe`, so the piped slot becomes a lane; (2) a later step with no `pipe` takes the pipe on its first empty pipeable
slot (for a base-and-step op, `base`); (3) the piped slot is absent; (4) every other slot exists, as an empty lane
(`{ "steps": [] }`) when the user has not filled it, which the validator reports as `missing-slot` (`empty`) until the lane has
a step. `normalise` is catalogue-free and adds nothing: it applies none of these rules. *Swap sides* flips a binary step
between `pipe: "left"` and `pipe: "right"` and moves the lane to the other key, and *Main line* moves steps between a lane
and a slot; neither needs a rule in the format, since the result is an ordinary pipeline whose paths have changed.

**`fork`** — split the data, run the children on each piece, join the results.

```jsonc
{ "kind": "fork", "split": { "value": "\n", "enc": "utf8" }, "join": { "value": "0a", "enc": "hex" },
  "steps": [ /* Step[] */ ] }
```

`split` and `join` are `{value, enc}` (no string shorthand). Semantics are exactly those of the core `fork`
combinator (LANGUAGE §8): `split` MUST decode to a non-empty byte string (else `bad-value`), empty data gives one empty
piece, a trailing separator gives a trailing empty piece. Each piece goes through the children in order and the result
(coerced to `bytes`) is joined with `join`.

**`subsection`** — run the children only on the regex matches; leave the rest of the data alone.

```jsonc
{ "kind": "subsection", "pattern": "[a-z]+", "flags": "i", "encoding": "utf8", "steps": [ /* Step[] */ ] }
```

`pattern` is an ECMAScript regex (§4.1), at most 1024 code points. `flags` is any of `i`, `m`, `s` (default none).
`encoding` is `utf8` (default; the data must be well-formed UTF-8, else `E_COERCE`) or `latin1` (each byte is one
character, never fails). Matches are found left to right and do not overlap. **Empty matches are skipped** (left
untouched, never passed to the children). Each non-empty match, as bytes, goes through the children and the result
(coerced to `bytes`) replaces it; the text between matches is copied unchanged. The step returns `bytes`.

**`if`** — branch on the current data.

```jsonc
{ "kind": "if", "test": { "kind": "regex", "pattern": "^o", "flags": "", "encoding": "utf8" },
  "then": [ /* Step[] */ ], "else": [ /* Step[] */ ] }
{ "kind": "if", "test": { "kind": "op", "op": "regex:test", "params": { "pattern": "^o" } }, "then": [ … ] }
{ "kind": "if", "test": { "kind": "op", "op": "magic:is-format", "params": { "format": "gzip" } },
  "then": [ { "kind": "op", "op": "gzip:decompress" } ] }
```

The test sees a copy of the data and leaves it unchanged. A **regex test** is true iff the pattern matches anywhere in
the data (read as `encoding`). An **op test** runs a *predicate op*: an op whose `output` is `bool` (otherwise
`not-predicate`) and that is chainable (§2.2). `else` may be omitted (the data passes through unchanged). The step
returns whatever the chosen branch returns, which may be any type. An op test needs no new field: any chainable predicate
op is a test as it stands, so a pipeline branches on what the data is (the third example, `magic:is-format`, §4.4) with the
step and the JSON Schema unchanged.

**`repeat`** — run the children several times, feeding each result to the next iteration.

```jsonc
{ "kind": "repeat", "times": 3, "steps": [ … ] }
{ "kind": "repeat", "until": "stable", "max": 50, "steps": [ … ] }
```

Exactly one of `times` (integer 1 to 1000) and `until` (`"stable"`) is present. `max` (1 to 1000, default 100) goes with
`until` only. `times: n` runs the children `n` times. `until: "stable"` runs the children, and stops when the result
equals its input (bytes equality) or after `max` iterations; the result of the last iteration is the output. The step
returns `bytes`. The caps are hard limits (`RECIPE_LIMITS.maxRepeat`).

**`comment`** — a note in the pipeline. `{ "kind": "comment", "text": "…" }` (at most 2000 characters). No other fields.
It compiles to a comment line (§5) and has no effect.

**`register`** (v1.1): compute a value from a copy of the data and bind it to a name.

```jsonc
{ "kind": "register", "name": "iv", "steps": [ /* Step[] */ ], "disabled": false, "breakpoint": false, "note": "…" }
```

`name` matches `^[a-z][a-z0-9-]{0,31}$`, or since v1.5 `^\p{L}[\p{L}\p{N}_]{0,31}$` (at most 32 characters; `bad-value` otherwise).
With `"keep": true` (v1.5, Appendix F) the value is stored as a variable of the browser and binds nothing. The children run on a copy of the
data, in order, as the children of any container do, with one difference: the first child receives the data with its
own tag. There is no `recipe:as-bytes` in front, so a `str` stays a `str`, and an op coerces at its own word boundary as
always (§3.3). The value the last child leaves is bound to `name`, whatever its tag. The data leaving the step is the
data that entered it, so a register has the stack effect `( x -- x )` and may stand between any two steps. A register
with no children binds the data itself. A failing child fails the pipeline at its own path, and nothing is bound.

Scope is lexical, and every step list is a scope (R27). A register is visible to the later steps of its own list and to
everything nested in them, including the `test` of an `if` that follows it. A register in the `steps` of a `fork`,
`subsection` or `repeat` is bound afresh for each piece, match or iteration, and no value survives to the steps after the
container. A register in a branch of an `if` is visible in that branch only. A register is not visible inside its own
children (`unknown-register`, `not-yet-defined`). A name that is visible at a `register` step cannot be bound again
(`duplicate-register`, at the name); two sibling scopes may use the same name. The validator's view of disabled steps is
in §3.7: an enabled step sees only enabled definitions, a disabled step sees all of them, and duplicates are checked among
the enabled ones. A disabled `register` defines nothing in the text. The reason is FL's own rule for `:>` (LANGUAGE §7.1):
the compiled text does not load otherwise.

**`return`** (v1.1): stop here, and give the current data as the output.

```jsonc
{ "kind": "return", "disabled": false, "breakpoint": false, "note": "…" }
```

A leaf with no fields besides the common three. It ends the **whole pipeline**: the current data is the output, whatever its
tag, and no later step runs. It is valid in the root `steps` list and in the `then` and `else` lists of an `if` that is
itself in a valid position, to any depth of `if`. In the children of a `fork`, `subsection`, `repeat` or `register` it is
`bad-position` (§3.7). An enabled step after an enabled `return` in the same list is `unreachable-step`, a warning; a branch
that ends in a `return` does not make the steps after its `if` unreachable, because the warning does not look through an
`if`. An `if` with a return in a branch:

```json
{ "kind": "if", "test": { "kind": "op", "op": "magic:is-format", "params": { "format": "gzip" } },
  "then": [ { "kind": "op", "op": "gzip:decompress" }, { "kind": "return" } ] }
```

A scoped return, which ends only the current piece, match or iteration, would need a quotation-level exit in FL, and FL
has none that compiles inside `fork`, `map` or `times` (LANGUAGE §8). That is a possible later change, and would only
widen the valid positions; the step and its JSON would not change.

Disabled steps: `disabled: true` on a container disables all its children too. A disabled step still has to be valid
(§3.7), and keeps its position in the tree so JSON-pointer paths do not move.

### 3.3 Data flow

The first step receives the input as `bytes`. Each step receives the value the previous step left (any tag) and the
runtime coerces it to the op's declared data-input type at the word boundary (LANGUAGE §4: `str`↔`bytes` only). So
`hex:encode` (returns `str`) can feed `classical:rot` (takes `bytes`). A tag with no coercion path is a runtime `E_TYPE`
at that step, not a validation error, **with one exception**: before a step whose data input is `str` or `bytes`, and before
a container step, the compiler converts an `int`, `num`, `bool`, `record` or `list` to its JSON text (§5.3, "Data into
text"; Appendix D). So `subsolve:solve` (a `record`), then `value:get` with the path `plaintext` (an `any`), then `text:lower`
works, and `value:get` of a `num` followed by `text:upper` gives the number's text. A `str` or `bytes` value is never changed
by it. Container steps convert their input with `recipe:as-bytes` (R3), after that conversion: a `list` or `record` entering a
`fork`, `subsection`, `repeat` or `if` becomes its compact JSON text, which `recipe:as-bytes` encodes as UTF-8. A value that
has no JSON text (a quotation, a file, an ext value) is still an `E_TYPE` at the step.

An op used as a step MUST be chainable (§2.2: a catalogue op). The validator sees only the catalogue, so any other name
(an internal word, an unknown word, a word that fails a rule of §2.2) is `unknown-op`.

### 3.4 Parameter values

The JSON value of a parameter depends on its `ParamSpec.type`:

| type | JSON value | notes |
|---|---|---|
| `int` | a safe integer, or a canonical decimal string `^-?(0\|[1-9][0-9]*)$` for larger values (no leading zeros, no `-0`, no `+`) | normal form is the number whenever it is a safe integer; `"007"` is `bad-param` |
| `num` | a finite number | FL gets a float literal |
| `number` | a finite number | an integer-valued JSON number is an `int` in FL, any other a `num` |
| `str` | a string | well-formed UTF-16 (no lone surrogates) |
| `bool` | `true` / `false` | |
| `choice` | one of `ParamSpec.options` | case-sensitive |
| `regex` | a string | at most 1024 code points; MUST compile as `new RegExp(source, "u")`; a violation is **`bad-regex`** (not `bad-param`) |
| `charset` | a string | non-empty, no repeated code point |
| `bytes` | a hex string: pairs of hex digits, whitespace allowed | normal form: lowercase, no whitespace |
| `toggle`, `key` | `{ "value": string, "enc": "utf8" \| "hex" \| "latin1" \| "base64" }` | `enc` MUST be one of `ParamSpec.options` (bare `toggle`/`key` allow all four) |
| `ext` (v1.2) | a string | well-formed UTF-16; at most `RECIPE_LIMITS.maxExtChars` (4096) **code points**; **not normalised**: the text is kept exactly as written |

**Ext parameters** (v1.2). A parameter of type `ext{kind}` carries the **text form** of a value of that kind: for `relix-expr`,
Relix predicate or operand text. Its JSON value is a string, and a `{ "ref": name }` may supply it like any other type.

```json
{ "forge": 1, "steps": [
  { "kind": "op", "op": "csv:parse" },
  { "kind": "op", "op": "table:filter", "params": { "expr": "age > 30 and name <> \"Bob\"" } } ] }
```

(`csv:parse` and `table:filter` are illustrative names; the shipped Relix words are in RELIX.md.) `@forge/recipe` stays
**kind-blind**: it has no kind registry and never calls `fromText` (a test greps the source for one). Who checks what:

| check | where | result |
|---|---|---|
| the value is a string, well formed, within 4096 code points | `validateRecipe` | `bad-param` with `reason`, and for the length `constraint: "length <= 4096"` (a lone surrogate gets the code and message of a `str` parameter) |
| the text is valid for the kind | the runner, at word entry (the VM coerces `str` to `ext{kind}` with the kind's `fromText`) | `E_COERCE`, with the step path and the kind's position in the message ("expected a value at column 6") |
| a name or type the text uses exists (an unknown column) | the word itself | `E_PARAM_INVALID` with `detail.param` |
| live feedback while the user types | the page, with the kind's parser module (shared with the worker) | advisory only; the run decides |

`validateRecipe` never reports a grammar error in an ext string: a pipeline whose `expr` is `"age >>"` is valid and fails when it
runs (CR225). This is the rule for `pattern` constraints: nothing that runs kind code runs on the main thread inside the
validator. The coercion row of the table below says what a register may hold. An ext parameter is **not secret**: `encodeShare`
raises no `secret-in-url` for it, and a kind that holds secrets is not supported.

**Encoded values** (`{value, enc}`; also `split`/`join` of a fork):

| `enc` | `value` is | normal form |
|---|---|---|
| `utf8` | any well-formed string | unchanged |
| `hex` | hex digit pairs; ASCII whitespace ignored | lowercase, no whitespace |
| `latin1` | a string of code points ≤ U+00FF | unchanged |
| `base64` | standard base64 (RFC 4648 §4), padding optional, whitespace ignored | padded, no whitespace |

An invalid `value` for its `enc` is `bad-encoding`, at the path of `value`. An encoded value decodes to bytes by the
obvious rule (`utf8` = UTF-8 encoding). Constraints (`min`, `max`, `oneOf`, the length forms) are checked
statically against the *decoded* value: byte length for `bytes`/`toggle`/`key`, code points for `str`/`charset`. A
violation is `bad-param` with `detail.constraint` the canonical constraint text (e.g. `"[0..25]"`). `pattern`
constraints are **not** checked statically (a regex on untrusted text could be slow on the main thread); the VM
checks them in the Worker.

Key parameters (`type: "key"`) hold secrets; **`toggle` is not secret**. The validator treats both alike; `encodeShare` warns about
`key` values (§7.4). **UI contract:** the input, `toggle` values and `key` literals are written in the clear into share links
(§7) and into the text form (§6); the UI must say so before creating either.

**Register references** (v1.1). A parameter value MAY be `{ "ref": "<name>" }` (`RegisterRef`) instead of a literal. It is
accepted in the `params` of an `op` step and of an `op` test of an `if`, for any parameter type (`bool` and `choice`
included, see Q7 of RECIPES-1.1.md). It fills a required parameter, so `missing-param` is not raised for it. It is not accepted in `fork.split`
or `fork.join`, `subsection.pattern` or `flags`, the regex test of an `if`, or `repeat.times` and `repeat.max`: there it
is `bad-value` with `constraint: "register references go in op parameters"`, and the schema rejects it too (§3.9). The name
MUST be visible at the step (§3.7). A reference is in normal form already: `normalise` copies it, `resolve` keeps it as
given (it neither adds the default nor normalises it by type), and `canonical` keeps it. In the text form it is the local
`$name` (§5.2, §6.2).

The value is checked when the pipeline runs, by the word-entry sequence of LANGUAGE §10.5, exactly as a literal is. The
pipeline layer adds no conversion of its own, except for an `ext` parameter (R38, the last row), and the register must hold a tag that the parameter type accepts:

| parameter type | runtime tag | a register of tag … is accepted | otherwise |
|---|---|---|---|
| `bytes`, `toggle`, `key` | `bytes` | `bytes`; `str` (UTF-8 encoded) | `E_COERCE` (a lone surrogate), `E_TYPE` (any other tag); the byte-length constraint is `E_PARAM_INVALID` |
| `str`, `charset`, `regex`, `choice` | `str` | `str`; `bytes` (strict UTF-8 decoding) | `E_COERCE` (not UTF-8), `E_TYPE`; length, `charset` shape, regex compile and option membership are `E_PARAM_INVALID` |
| `int` | `int` | `int`; `num` that is integral | `E_COERCE` (not integral), `E_TYPE`; the range is `E_PARAM_INVALID` |
| `num` | `num` | `num`; `int` that fits | `E_COERCE`, `E_TYPE`; the range is `E_PARAM_INVALID` |
| `number` | `int` or `num` | either | `E_TYPE` |
| `bool` | `bool` | `bool` | `E_TYPE` |
| `ext{kind}` | `ext` of that kind, or `str` | `ext` of the same kind; `str`, converted by the kind's `fromText`; and, made `str` first by `recipe:as-param` (§5.2), `bytes` (strict UTF-8 decoding) and `int`, `num`, `bool`, `list`, `record` (the text of `value:to-text`) | `E_COERCE` (not UTF-8, or not a valid text of the kind), `E_TYPE` (any other tag or kind) |

The `{ value, enc }` of a `toggle` or `key` is not involved: the encoding is how a literal is typed, and a register holds
bytes already decoded. If the data holds a key as hex text, the register's children decode it (`hex:decode` as the last
child).

The validator checks only the reference itself (shape, name, scope). It skips the constraint, the option list, the regex
compile and the hex digits of a referenced value, and these are checked in the Worker at word entry. A failure is an
ordinary `BakeError`:

| failure | `error.code` | `error.detail` | `error.path` |
|---|---|---|---|
| constraint, option, regex does not compile | `E_PARAM_INVALID` | `param`, `constraint`, `value` (redacted for a `key` slot) | the op step |
| wrong tag | `E_TYPE` | `expected`, `actual`, `param` | the op step |
| not UTF-8, not integral | `E_COERCE` | as LANGUAGE §11 | the op step |
| op-specific check (for example an AES key length, `E_RANGE`) | `E_RANGE` | the op's own detail | the op step |

When `detail.param` names a parameter that the step supplies by reference, the runner adds `detail.register` (the name, never
a value) to the error (§8.2). An `E_RANGE` from a helper word of the op has no `detail.param`, so it gets no `detail.register`.

#### 3.4.1 References with a path (v1.3)

A reference MAY carry one more member, `path`: `{ "ref": "solved", "path": "key" }` is the part of the value of register
`solved` at the path `key`. A register often holds a record or a list (the result of `subsolve:solve` is a record of `key`,
`plaintext`, `score` and `seed`; `cbor:decode` and `value:from-json` give lists and records), and an op parameter wants one
field of it.

- **Shape.** `{ "ref": name }` or `{ "ref": name, "path": string }`; the object is closed (any other member is `unknown-field`).
  `RegisterRef` has the optional `path`, and `isRegisterRef` is true for both shapes. The path is a string of at most 4096 code
  points without lone surrogates (`maxLength` 4096 in the schema).
- **The grammar** is exactly that of the `path` parameter of `value:get` (packages/ops/README.md, "Structured values (WP V1:
  `value`)"): an optional leading `$`, then segments with no white space: `.name`, `[n]` (an integer, negative from the end),
  `["key"]` (a JSON string literal), and a bare `name` only as the first segment. The empty path and `$` are the whole value.
  `plaintext`, `$.rows[-1].id`, `items[0].name` and `a["odd key"][2]` are paths; `a b`, `[01]`, `a.` and `items[0]x` are not.
  `checkValuePath` in `valuepath.ts` is a small checker that follows the same steps as `value:get`, and a test holds the two
  together (CR317). It has no dependency, so `@forge/recipe` stays free of any runtime.
- **Validation.** A path that does not fit is `bad-value` at `<param>/path`, with `message` "bad path at position N: why" (N is the
  0-based position in code points; the end of the path when something is missing) and `detail` `{ constraint: "value:get path",
  position: N }`. The `ref` is checked as before, and scope is the same as for a reference without a path (§3.7): the issue
  `unknown-register` stays at `<param>/ref`. A step that already has an error gives that error only. Nothing is checked about
  the register's value: that a key exists, or that the value is a record, is known only when the pipeline runs, and `value:get`
  fails then (below).
- **Normal form.** `normalise`, `resolve` and `canonical` keep the path exactly as written: there is no rewriting (`$.a`, `.a`
  and `a` are three spellings of one path and stay three). The one rule is that **an empty path is not written**:
  `{ "ref": "r", "path": "" }` becomes `{ "ref": "r" }`, the same pipeline as without a path.
- **Compilation** (§5.2): `$name "path" "error" "" value:get`, then `value:to-text` when the parameter's type is `str`,
  `choice`, `regex` or `charset`, or `recipe:as-param` when it is `ext` (R38). The text of a path is an ordinary FL string literal.
- **What a parameter gets.** The value that `value:get` returns has the tag of the part of the register: `str`, `int`, `num`,
  `bool`, `bytes`, `list`, `record` or JSON null. For a text parameter `value:to-text` makes it text (an `int`, `num` or `bool`
  is written in its display form, a `record` or `list` is compact JSON, a `str` is unchanged). For every other type the value
  is passed as `value:get` leaves it, and the word-entry check of the table above applies to it: an `int` parameter takes an
  `int` (or an integral `num`), a `num`, `number` or `bool` parameter its own tag, so a `str` field into an `int` parameter is
  `E_TYPE` at run time. A `toggle`, `key` or `bytes` parameter also gets the value as it is (a `str` or `bytes` field is
  accepted as in the table; no `value:to-text`), so a numeric field into a key is `E_TYPE`; use a text field or decode it with
  the register's children. For an `ext` parameter the part is made text by `recipe:as-param`, as the whole value of a
  register is.
- **A path that reaches nothing** is an `E_RANGE` from `value:get` ("no key "plain" at $", "no element [2] at $.items (length 2)",
  a key on a list, an index on a record), with the step path of the op, as any failure of a word. The message names the part of
  the path, not the register or its value. `detail.param` and `detail.register` are added as for a reference without a path.
- **Secrets.** A reference with a path to a `key` parameter makes the register secret as a plain reference does
  (`registerInfo`); the register holds the whole value, and the path reads part of it.

```json
{ "forge": 1, "steps": [
  { "kind": "register", "name": "solved", "steps": [ { "kind": "op", "op": "subsolve:solve", "params": { "…": "…" } } ] },
  { "kind": "op", "op": "classical:substitute", "params": { "ciphertext": { "ref": "solved", "path": "key" } } } ] }
```

#### 3.4.2 References to kept variables (v1.5)

`{ "var": "A" }`, or `{ "var": "A", "path": "key" }`, reads the variable `A` of the browser (UI.md §5.6) where the step runs: what
this pipeline stored before it included. It is a reference in every respect of §3.4 and §3.4.1 but these: it has no scope, so the
validator does not know whether the variable exists; it compiles to `"A" var:rcl` in place of `$name`; and it makes nothing secret,
because a value that is a key cannot be stored. Appendix F has the rest.

### 3.5 Omitted parameters and defaults

A parameter missing from `params` takes `ParamSpec.default` from the catalogue **at compile or resolve time**. If it
has no default (`required: true`) the issue is `missing-param`, at the path where the parameter would be
(`/steps/0/params/pattern`). A name in `params` that is not a parameter of the op is `unknown-param`. `null` is never
a valid value. A reference (§3.4) fills a required parameter, so it never gives `missing-param`.

Defaults have exactly the JSON shape of §3.4 (`ParamDefault`): a `bytes` default is hex, a `toggle`/`key` default is
`{value, enc}`, a `choice` default is the option string, and an `ext` default is a string (not normalised). `resolve` writes
a default for an omitted ext parameter. The slot parameter of a slot op (§3.2) is the one parameter that `resolve` never
makes explicit: its value is the lane.

### 3.6 Normal forms

Three functions, all total on valid pipelines, pure, and idempotent:

**`normalise(recipe)`**, catalogue-free. Used before encoding a URL.

1. Keys are written in this order. Pipeline: `forge name description catalogue steps`. Steps: `kind` first, then
   `op params hash` (op), `split join steps` (fork), `pattern flags encoding steps` (subsection),
   `test then else` (if), `times until max steps` (repeat), `text` (comment), `name steps` (register), then `disabled breakpoint note` on
   every kind but `comment`. An op step with slots writes `kind op params hash pipe left right base step` and then `disabled breakpoint note`
   (the lane objects hold `steps` alone, and their steps are normalised in turn). Test objects: `kind op params hash` or `kind pattern flags encoding`. `params` keys are
   sorted by code point. Encoded objects: `value enc`. A reference: `ref` alone.
2. These are omitted: `disabled: false`, `breakpoint: false`, empty `note`, `name` or `description`, `params: {}`,
   `flags: ""`, `encoding: "utf8"` (of a subsection or a regex test), `else: []`, and `max` equal to 100.
3. `flags` is rewritten as the unique characters of `ims` in that order (`"mi"` becomes `"im"`).
4. Every `{value, enc}` object (recognised by shape, so also inside `params`) gets its `value` normalised per §3.4.

It adds nothing: `params` stay as the author wrote them, and **an ext string is kept as written**. Two texts that mean the same
(`age>30` and `age > 30`) are two pipelines with two share URLs, because canonicalising kind text needs the kind's `fromText` and
`toText` (CR230). A page action "tidy" may rewrite a string through the kind; that is UI work, not format. Slots are not touched
either: the pipe is not moved and no empty lane is added (the editor's normal form is in §3.2).

**`resolve(recipe, catalogue)`**:

1. `op` aliases are replaced by the canonical `qname` (also in `if` tests).
2. Every parameter of every op step and op test is made explicit: the given value, else the default. Values are
   normalised according to the **parameter's type** (a `bytes` hex string is normalised although it has no `enc`; an
   `int` given as a decimal string that fits a safe integer becomes a number). `params` keys end up in `ParamSpec`
   order, and `params` is present exactly when the op has parameters. A reference (§3.4) counts as a given value: it is kept as
   written, is not replaced by the default, and is not normalised by type.
3. Nothing else changes. In particular `hash` pins are kept (see `pinRecipe`).

**`canonical(recipe, catalogue) = resolve(normalise(recipe), catalogue)`**: all parameters explicit, in `ParamSpec`
order, everything else in `normalise` form. This is the form the text parser returns, and the form the identity of
§6.5 is stated on. It is idempotent.

`pinRecipe(recipe, catalogue)` sets `hash` on every op step and op test from the catalogue (overwriting). It recurses
into the children of `register` steps and into the lanes of slot steps. `normalise`, `resolve`, `registersInScope`,
`registerInfo`, `recipeNeedsHardKill` and the other walkers of child lists all learn the four slot names (§3.7, paths).

### 3.7 Issues and validation

`validateRecipe(input: unknown, catalogue?, { pins }) → { ok: true, recipe, issues } | { ok: false, issues }`. Never
throws, for any input. `ok` is true iff no issue has severity `error`; `recipe` is the input, typed.

**Traversal safety (untrusted input).** Every walk of the input is either iterative or bounded by an already-checked depth, and
limits are checked *before* any recursive walk:

1. An **iterative pre-walk** (explicit stack, no recursion) over the value counts nodes, string bytes and raw nesting depth with a
   budget. Exceeding `maxJsonBytes`, `maxSteps`-scale node counts, or `RECIPE_LIMITS.maxJsonDepth` (64) stops the pre-walk with one
   `limit` issue and nothing else is checked. Cycles and getters are handled by the same walk (an object seen twice on the
   current path is a `limit` issue; accessor properties are not invoked: only data properties are read, via
   `Object.getOwnPropertyDescriptor`).
2. Only then do the recursive checks run, bounded by `maxDepth` (8) container levels. (The raw depth cap 64 is above the 8 container
   levels × 3 JSON levels per level, plus params and tests.)
3. The same holds for `normalise`, `resolve`, `compile` and the text parser (the latter has an explicit stack, §6.3).

**Own-property rule.** Parameter, field and option lookups use `Object.hasOwn` (or copy into a `Map` first); never `in`, never
`obj[name]` on an unchecked name. `__proto__`, `constructor` and every key not matching the name patterns are rejected before use.

An **issue**: `{ code, severity, path, message, detail? }`. `path` is an RFC 6901 JSON pointer into the pipeline
(`~` is `~0`, `/` is `~1`); `""` is the root. It points at the offending value, or at where a missing value would
be (`required`, `missing-param`). Messages are plain text and MUST NOT include more than 80 characters of any
user-supplied value.

| code | severity | when | `detail` |
|---|---|---|---|
| `type` | error | wrong JSON type | `expected` |
| `required` | error | a required field is missing | `field` |
| `unknown-field` | error | a key the object does not have | `field` |
| `bad-version` | error | `forge` is not `1` | `value` |
| `bad-kind` | error | `kind` is missing or not one of the eight | `value` |
| `bad-value` | error | a structural constraint fails: enum, pattern, range, `maxLength`, an empty `split`, a lone surrogate, a `pipe` that is not `left`, `right` or `base` (`"step"` included) | `constraint` |
| `exclusive` | error | a `repeat` without exactly one of `times`/`until`, or `max` without `until` | |
| `limit` | error | `RECIPE_LIMITS` exceeded: too many steps, too deep, too much JSON | `limit`, `max` |
| `unknown-op` | error | `op` is not in the catalogue (also not as an alias), and is not a pack op of a pack that is off | `op` |
| `not-predicate` | error | an `if` op test whose `output` is not `bool` (for example `magic:identify`, which gives the format id as text; use `magic:is-format`) | `op`, `output` |
| `unknown-param` | error | a `params` key that is no parameter | `param` |
| `missing-param` | error | a required parameter is absent | `param` |
| `bad-param` | error | wrong shape for the type (an `ext` value that is not a string, is over 4096 code points, or has a lone surrogate), not an option, `enc` not allowed, or a constraint is violated | `param`, `reason`, `constraint?` |
| `bad-encoding` | error | an encoded `value` is invalid for its `enc` | `enc` |
| `bad-regex` | error | **any** regex: a `subsection`/`if` pattern or flags, or a parameter of type `regex`, that is too long (> 1024 code points), has bad flags, or does not compile | `reason` |
| `hash-mismatch` | warning (error if `pins: "strict"`) | a pin differs from the catalogue hash and is not one of its `previousHashes` (§3.10) | `expected`, `actual` |
| `alias-used` | warning | `op` is an alias | `op`, `canonical` |
| `catalogue-mismatch` | warning | `recipe.catalogue` is set and differs from `catalogue.version` | `recipe`, `current` |
| `secret-in-url` | warning | emitted only by `encodeShare` (§7.4): a `key` parameter would be put in a link | `param` |
| `unknown-register` | error | a reference whose name is not visible at its step (§3.2); the `ref` member | `register`, `reason`: `not-defined`, `not-yet-defined`, `out-of-scope` or `disabled` |
| `duplicate-register` | error | a `register` whose name is already visible among the enabled definitions; the `name` member | `register`, `first` (the path of the visible definition) |
| `bad-position` | error | a `return` that is not in the root or in `if` branches (§3.2); a `relix:recur` outside a `step` lane | `kind`, `container` (the nearest enclosing step that is not an `if`), `containerKind`, `slot?` (a `return` in a lane); for `relix:recur`: `kind: "relix:recur"`, `reason: "outside-step-slot"` |
| `unreachable-step` | warning | the first enabled step after an enabled `return` in the same list (one warning per list) | `after` (the path of the `return`) |
| `bad-slot` | error | a slot key on an op that has no slots; keys of both families; the keys of the other family; the piped slot also present; the slot parameter in `params` | `reason` (`not-slot-op`, `mixed-slots`, `wrong-slots`, `piped-slot-present`, `slot-in-params`), `op`, `slot?`, `expected?` |
| `missing-slot` | error | a slot that must be present is absent, a lane has no enabled step other than a comment, or a slot op has no slot keys | `slot?`, `reason` (`absent`, `empty`, `no-slots`), `op?` |
| `unused-pipe` | warning | a slot step with no `pipe` after other enabled steps of its list | `op` |
| `pack-not-enabled` | error | an op that is not in the catalogue, in a vocabulary of a known pack that is off (needs `ValidateOptions.packs`, §8.2); or (v1.4) an option that a known pack that is off declares (needs `ValidateOptions.packs.options`) | `op`, `vocab`, `pack`; for an option `option`, `pack` |
| `unknown-option` | error | (v1.4) a key of `options` that no pack of the build declares; checked only with a catalogue | `option` |
| `bad-option` | error | (v1.4) a declared option with a value of the wrong type (a text for a toggle, a boolean or a number for a choice) or outside its choices | `option`, `expected` (`"boolean"` or `"choice"`), `choices?` |

Limits are checked first, on the whole input, so a hostile document costs a bounded amount of work. Structural
checks run before catalogue checks, and catalogue checks only run on structurally valid steps. All issues of one
pass are reported (the validator does not stop at the first), up to 100; the 101st is a `limit` issue.

**Slot rules (v1.2).** The structural rules run without a catalogue and the rows marked "with a catalogue" only when
`validateRecipe` was given one and the op is known. An unknown op gets `unknown-op` and no slot checks, as it gets no parameter
checks. Here "the slots of the step" are the family of the catalogue entry (or, without one, the family that the step's own keys
name). For an op step at path `p`:

| rule | issue | path | `detail` |
|---|---|---|---|
| `pipe` is not `"left"`, `"right"` or `"base"` | `bad-value` | `p/pipe` | `constraint` |
| a slot is not an object with `steps` and no other key | `type`, `required`, `unknown-field` | the slot or key | as for any object |
| keys of both families are present | `bad-slot` | `p` | `reason: "mixed-slots"`, `op` |
| `pipe` names a slot that is also present | `bad-slot` | `p/<slot>` | `reason: "piped-slot-present"`, `slot`, `op` |
| `pipe` is absent and a slot of the family is absent; or `pipe` is set and the other slot is absent | `missing-slot` | `p/<slot>` | `slot`, `reason: "absent"` |
| with a catalogue: the op is not a slot op and one of the five keys is present | `bad-slot` | the first of `p/pipe`, `p/left`, `p/right`, `p/base`, `p/step` that is present | `reason: "not-slot-op"`, `op` |
| with a catalogue: the step uses the keys of the other family (`base` on a binary op, `left` on `relix:fix`, `pipe: "left"` on `relix:fix`, `pipe: "base"` on a binary op) | `bad-slot` | the first key of the wrong family, in the order `pipe left right base step` | `reason: "wrong-slots"`, `op`, `expected` (`"left,right"` or `"base,step"`) |
| with a catalogue: `params` has the key of the slot parameter | `bad-slot` | `p/params/<name>` | `reason: "slot-in-params"`, `op`, `slot` |
| with a catalogue: the op is a slot op and none of the five keys is present | `missing-slot` | `p` | `reason: "no-slots"`, `op` |
| a present lane has no enabled step other than a `comment` (no steps, or only comments and disabled steps) | `missing-slot` | `p/<slot>` | `slot`, `reason: "empty"` |
| no `pipe`, and an enabled earlier step of the same list other than a `comment` exists | `unused-pipe` (warning) | `p` | `op` |
| the op is `relix:recur` (`RECUR_OP`) and no enclosing slot lane is a `step` lane | `bad-position` | `p` | `kind: "relix:recur"`, `reason: "outside-step-slot"` |

`bad-slot` and `missing-slot` are errors, and a disabled slot step still reports them ("a disabled step still has to be valid",
§3.2). They take no part in the scope pass. A step with `mixed-slots` or `wrong-slots` reports no further slot issue
(`missing-slot`, `unused-pipe`), because the family it meant is not known. `unused-pipe` is a warning because a slot step with a
lane in every slot is a legal way to start over: it looks at siblings in the same list only, and a slot step that is first in
its list never warns. The validator tracks no value types, so "a lane ends in a table or relation" is not a validator rule: the
editor's `fit` shows it, and `E_TYPE` at run time is attributed to the step. A `pipe` on a first step is accepted (§3.2).

**`relix:recur`.** The rule is by name (`RECUR_OP`), as `NAMED_INPUT_OPS` is (§8.2), so it runs with or without a catalogue.
A `relix:recur` is valid anywhere inside a `step` lane, at any depth: in a nested lane of a binary step, in a `fork`, in an
`if` branch. It is `bad-position` in the main line and in any lane that is not inside a `step` lane (a `base`, `left` or
`right` lane of a step that is not itself inside a `step` lane). A disabled `relix:recur` is still checked. That its `name`
equals the `name` of an enclosing `relix:fix` or `relix:iterate` is **not** checked here: it is a parameter rule of the pack,
reported at build time as `E_PARAM_INVALID`.

**Paths.** A slot adds one segment to a path, the slot's name, and then `steps` for a step inside it:

```text
/steps/3                      the slot step
/steps/3/right                the right slot (a lane object)
/steps/3/right/steps          the lane's list
/steps/3/right/steps/1        its second step
/steps/1/step/steps/0         the first step of the step lane of a base-and-step op
/steps/1/base/steps/2         the third step of a base lane
```

The four slot names are one more kind of child list, next to `steps` of a `fork`, `subsection`, `repeat` and `register`, and
`then` and `else` of an `if`. Issue paths, the failing-step path of a `BakeError` and `StepReport.path` are matched to cards by
prefix, so a step inside a lane highlights its own card and the slot step's card. `registersInScope(pipeline,
"/steps/3/right/steps/1", catalogue?)` returns the registers visible there, and a path that ends at a lane
(`/steps/3/right/steps`) means the position after the lane's last step.

**Pack ops (v1.2).** The validator is pure and cannot read a manifest, so it takes one as an option: `ValidateOptions.packs`
and `DecodeShareOptions.packs` are a `PackIndex` (§8.2). With `packs` given, an op that is not in the catalogue and whose
vocabulary belongs to a pack that is not enabled is `pack-not-enabled` (at the `op` field), not `unknown-op`; no parameter or
slot checks run on that step. Without `packs`, it is `unknown-op`. The runner, which does not know disabled packs, always says
`unknown-op`.

**Scope pass (v1.1).** After the structural and catalogue checks, one iterative walk checks every reference against the
registers in scope. It keeps a stack of the names defined in each open step list (at most 8 lists and 64 names), so its
cost is linear in the number of steps. The same view is available for one step as `registersInScope` (`registers.ts`). A
step that already has an error of its own is skipped, so a reference inside a step with an unknown op gives `unknown-op`
only. The `reason` of `unknown-register` says why the name is not visible: `not-defined` (no register of that name
anywhere), `not-yet-defined` (defined later in the same or an enclosing list, or the register being defined), `out-of-scope`
(defined in a closed scope that does not contain the reference) or `disabled` (defined only by disabled steps). A `register`
beyond `RECIPE_LIMITS.maxRegisters` is a `limit` issue (`limit: "maxRegisters"`, `max: 64`). The other existing codes cover the
rest: `bad-value` for a malformed name or reference, `type` and `unknown-field` for the shape of a reference (`ref` that is not
a string, or a second key), and `bad-kind` for an unknown kind. A reference where a parameter is required gives no
`missing-param`, and a reference is never a `bad-param` or a `bad-regex` (its value is checked at run time, §3.4).

### 3.8 Limits (`RECIPE_LIMITS`)

| limit | value |
|---|---|
| steps in the whole tree (`register` and `return` count as steps) | 500 |
| container nesting depth (defined below) | 8 |
| raw JSON nesting depth (pre-walk) | 64 |
| JSON size (UTF-8 bytes of `JSON.stringify`) | 262 144 |
| params per step | 32 |
| `name` / `description` / `note` / comment `text` | 120 / 2000 / 500 / 2000 characters |
| regex source | 1024 code points |
| `repeat.times` and `repeat.max` | 1000 (default `max` 100) |
| `register` steps in the whole tree, enabled or not | 64 (`RECIPE_LIMITS.maxRegisters`; the 65th is a `limit` issue) |
| register name | 32 characters (`RECIPE_LIMITS.maxRegisterNameChars`, with the name pattern of §3.2) |
| ext parameter string (v1.2) | 4096 code points (`RECIPE_LIMITS.maxExtChars`; counted in code points, so 4097 astral characters is 4097, not 8194) |

A **lane** counts as a container level, as the children of a `fork` do. Steps in lanes count toward the 500 of the whole tree;
a slot step adds one to the container depth for its lanes. The root list is depth 1, so **seven nested slot steps are valid**
(the innermost lane's step is at depth 8) and eight are a `limit` with `limit: "maxDepth"` (CR216; the proposal said eight, counting
the root list). A lane adds three levels of raw JSON depth (the step object, the slot object, the `steps` array) against two for a
`fork`, so seven nested slot steps use 21 of the 64. There is no limit on the number of slot steps of its own: a hostile
pipeline is bounded by the step and size limits.

### 3.9 JSON Schema

`packages/recipe/src/recipe.schema.json` (draft 2020-12). **Use Ajv as `import Ajv2020 from "ajv/dist/2020"`** (plain `ajv` is
draft-07), with `strict: true`. Ajv is **test-only**: it compiles schemas with `new Function`, which the production CSP
forbids (PLAN §10), so the runtime validator is hand-written and the schema is its executable specification (§11.3 item 5).

What is in the schema and what is validator-only:

| in the schema | validator-only |
|---|---|
| shape and types; `kind` discrimination; closed objects; required fields | lone surrogates in any string |
| `forge` const; `repeat` exactly-one-of `times`/`until` and `max` needs `until` | `{value, enc}` syntax per `enc` (hex digits, base64, latin1 range) |
| string `maxLength`s; the `flags` pattern `^[ims]*$`; `hash` pattern; name patterns; `params` key pattern | `split` decoding to non-empty bytes (the schema only requires `split.value` to have `minLength: 1`) |
| `steps` `maxItems` 500; `repeat` ranges 1 to 1000; `split.value` `minLength: 1` | total step count, container depth, JSON size, raw depth |
| | regexes compile (`bad-regex`); parameter checks against the catalogue; ops exist; pins; aliases |

A document the schema rejects, the validator rejects. The converse is not required (the validator is stricter).

For v1.2 the schema gains the `slot` definition and the shape of `opStep` below: the properties `pipe` (`left`, `right` or `base`),
`left`, `right`, `base` and `step`, and one `if`/`then` that, when any of the five keys is present, requires exactly one of five
alternatives, the rows of the two tables of §3.2 (the helpers `hasPipe`, `hasLeft`, `hasRight`, `hasBase` and `hasStep` test for a
key). The alternatives are mutually exclusive, so exactly one can match. The `if` has no `else`: an op step with none of the five keys is
valid, because the schema cannot tell whether its op has slots. Which ops may have slots, and which family an op has, is a
catalogue question, so it is the validator's (`bad-slot`, `missing-slot`, `unused-pipe`). Slots are not accepted in the `test` of an
`if`: the `ifTest` op shape is closed, so it is `unknown-field`. An `ext` parameter needs no schema change (it is a string).

For v1.3 the `ref` definition gains the optional member `path`, `{ "type": "string", "maxLength": 4096 }`; the object stays closed. The grammar of the path is validator-only (`checkValuePath`, §3.4.1): the schema cannot express it in a form that agrees with `value:get`, so a document with `"path": "a b"` is schema-valid and a validator error (`bad-value`).

For v1.1 the schema gains the `ref`, `registerStep` and `returnStep` definitions below, and the two step kinds in `step`.
The validator-only checks added are: the scope and existence of references, `duplicate-register`, `bad-position`,
`unreachable-step`, the register count, and the rule that a reference is not a `fork` separator. The schema rejects that
last one too, and the validator reports it as `bad-value` with the more specific constraint (CR113).

**Depth, defined.** The *depth* of a step is the number of step lists it is inside: a step in the root `steps` list has depth 1; a child of
that step's `steps` (or `then`/`else`) has depth 2, and so on. `maxDepth` is the largest allowed depth of any step: 8. Example: in
`steps[0].steps[0].steps[0]` the innermost step has depth 3.

```json
{
  "$schema": "https://json-schema.org/draft/2020-12/schema",
  "$id": "urn:forge:schema:recipe:1",
  "title": "Forge recipe, version 1",
  "type": "object",
  "properties": {
    "forge": { "const": 1 },
    "name": { "type": "string", "maxLength": 120 },
    "description": { "type": "string", "maxLength": 2000 },
    "catalogue": { "type": "string", "pattern": "^[0-9a-f]{16}$" },
    "steps": { "$ref": "#/$defs/steps" }
  },
  "required": ["forge", "steps"],
  "additionalProperties": false,
  "$defs": {
    "steps": { "type": "array", "maxItems": 500, "items": { "$ref": "#/$defs/step" } },
    "step": {
      "type": "object",
      "oneOf": [
        { "$ref": "#/$defs/opStep" },
        { "$ref": "#/$defs/forkStep" },
        { "$ref": "#/$defs/subsectionStep" },
        { "$ref": "#/$defs/ifStep" },
        { "$ref": "#/$defs/repeatStep" },
        { "$ref": "#/$defs/commentStep" },
        { "$ref": "#/$defs/registerStep" },
        { "$ref": "#/$defs/returnStep" }
      ]
    },
    "common": {
      "type": "object",
      "properties": {
        "disabled": { "type": "boolean" },
        "breakpoint": { "type": "boolean" },
        "note": { "type": "string", "maxLength": 500 }
      }
    },
    "qname": {
      "type": "string",
      "maxLength": 193,
      "pattern": "^[A-Za-z][A-Za-z0-9_-]{0,63}:[^\\s:]{1,128}$"
    },
    "hash": { "type": "string", "pattern": "^[0-9a-f]{64}$" },
    "encoding": { "enum": ["utf8", "hex", "latin1", "base64"] },
    "encoded": {
      "type": "object",
      "properties": { "value": { "type": "string" }, "enc": { "$ref": "#/$defs/encoding" } },
      "required": ["value", "enc"],
      "additionalProperties": false
    },
    "paramValue": {
      "oneOf": [
        { "type": "number" },
        { "type": "string" },
        { "type": "boolean" },
        { "$ref": "#/$defs/encoded" },
        { "$ref": "#/$defs/ref" }
      ]
    },
    "ref": {
      "type": "object",
      "properties": {
        "ref": { "type": "string", "pattern": "^[a-z][a-z0-9-]{0,31}$" },
        "path": { "type": "string", "maxLength": 4096 }
      },
      "required": ["ref"],
      "additionalProperties": false
    },
    "registerStep": {
      "type": "object",
      "allOf": [{ "$ref": "#/$defs/common" }],
      "properties": {
        "kind": { "const": "register" },
        "name": { "type": "string", "pattern": "^[a-z][a-z0-9-]{0,31}$" },
        "steps": { "$ref": "#/$defs/steps" },
        "disabled": true,
        "breakpoint": true,
        "note": true
      },
      "required": ["kind", "name", "steps"],
      "additionalProperties": false
    },
    "returnStep": {
      "type": "object",
      "allOf": [{ "$ref": "#/$defs/common" }],
      "properties": {
        "kind": { "const": "return" },
        "disabled": true,
        "breakpoint": true,
        "note": true
      },
      "required": ["kind"],
      "additionalProperties": false
    },
    "params": {
      "type": "object",
      "maxProperties": 32,
      "propertyNames": { "pattern": "^[a-z][a-z0-9-]{0,63}$" },
      "additionalProperties": { "$ref": "#/$defs/paramValue" }
    },
    "regexSource": { "type": "string", "maxLength": 1024 },
    "regexFlags": { "type": "string", "maxLength": 3, "pattern": "^[ims]*$" },
    "sectionEncoding": { "enum": ["utf8", "latin1"] },
    "slot": {
      "type": "object",
      "properties": {
        "steps": {
          "$ref": "#/$defs/steps"
        }
      },
      "required": [
        "steps"
      ],
      "additionalProperties": false
    },
    "opStep": {
      "type": "object",
      "allOf": [
        {
          "$ref": "#/$defs/common"
        },
        {
          "if": {
            "anyOf": [
              {
                "$ref": "#/$defs/hasPipe"
              },
              {
                "$ref": "#/$defs/hasLeft"
              },
              {
                "$ref": "#/$defs/hasRight"
              },
              {
                "$ref": "#/$defs/hasBase"
              },
              {
                "$ref": "#/$defs/hasStep"
              }
            ]
          },
          "then": {
            "oneOf": [
              {
                "properties": {
                  "pipe": {
                    "const": "left"
                  },
                  "left": true,
                  "right": true,
                  "base": true,
                  "step": true
                },
                "required": [
                  "pipe",
                  "right"
                ],
                "not": {
                  "anyOf": [
                    {
                      "$ref": "#/$defs/hasLeft"
                    },
                    {
                      "$ref": "#/$defs/hasBase"
                    },
                    {
                      "$ref": "#/$defs/hasStep"
                    }
                  ]
                },
                "type": "object"
              },
              {
                "properties": {
                  "pipe": {
                    "const": "right"
                  },
                  "left": true,
                  "right": true,
                  "base": true,
                  "step": true
                },
                "required": [
                  "pipe",
                  "left"
                ],
                "not": {
                  "anyOf": [
                    {
                      "$ref": "#/$defs/hasRight"
                    },
                    {
                      "$ref": "#/$defs/hasBase"
                    },
                    {
                      "$ref": "#/$defs/hasStep"
                    }
                  ]
                },
                "type": "object"
              },
              {
                "properties": {
                  "pipe": true,
                  "left": true,
                  "right": true,
                  "base": true,
                  "step": true
                },
                "required": [
                  "left",
                  "right"
                ],
                "not": {
                  "anyOf": [
                    {
                      "$ref": "#/$defs/hasPipe"
                    },
                    {
                      "$ref": "#/$defs/hasBase"
                    },
                    {
                      "$ref": "#/$defs/hasStep"
                    }
                  ]
                },
                "type": "object"
              },
              {
                "properties": {
                  "pipe": {
                    "const": "base"
                  },
                  "left": true,
                  "right": true,
                  "base": true,
                  "step": true
                },
                "required": [
                  "pipe",
                  "step"
                ],
                "not": {
                  "anyOf": [
                    {
                      "$ref": "#/$defs/hasBase"
                    },
                    {
                      "$ref": "#/$defs/hasLeft"
                    },
                    {
                      "$ref": "#/$defs/hasRight"
                    }
                  ]
                },
                "type": "object"
              },
              {
                "properties": {
                  "pipe": true,
                  "left": true,
                  "right": true,
                  "base": true,
                  "step": true
                },
                "required": [
                  "base",
                  "step"
                ],
                "not": {
                  "anyOf": [
                    {
                      "$ref": "#/$defs/hasPipe"
                    },
                    {
                      "$ref": "#/$defs/hasLeft"
                    },
                    {
                      "$ref": "#/$defs/hasRight"
                    }
                  ]
                },
                "type": "object"
              }
            ]
          }
        }
      ],
      "properties": {
        "kind": {
          "const": "op"
        },
        "op": {
          "$ref": "#/$defs/qname"
        },
        "params": {
          "$ref": "#/$defs/params"
        },
        "hash": {
          "$ref": "#/$defs/hash"
        },
        "pipe": {
          "enum": [
            "left",
            "right",
            "base"
          ]
        },
        "left": {
          "$ref": "#/$defs/slot"
        },
        "right": {
          "$ref": "#/$defs/slot"
        },
        "base": {
          "$ref": "#/$defs/slot"
        },
        "step": {
          "$ref": "#/$defs/slot"
        },
        "disabled": true,
        "breakpoint": true,
        "note": true
      },
      "required": [
        "kind",
        "op"
      ],
      "additionalProperties": false
    },
    "forkStep": {
      "type": "object",
      "allOf": [{ "$ref": "#/$defs/common" }],
      "properties": {
        "kind": { "const": "fork" },
        "split": { "$ref": "#/$defs/encodedNonEmpty" },
        "join": { "$ref": "#/$defs/encoded" },
        "steps": { "$ref": "#/$defs/steps" },
        "disabled": true,
        "breakpoint": true,
        "note": true
      },
      "required": ["kind", "split", "join", "steps"],
      "additionalProperties": false
    },
    "subsectionStep": {
      "type": "object",
      "allOf": [{ "$ref": "#/$defs/common" }],
      "properties": {
        "kind": { "const": "subsection" },
        "pattern": { "$ref": "#/$defs/regexSource" },
        "flags": { "$ref": "#/$defs/regexFlags" },
        "encoding": { "$ref": "#/$defs/sectionEncoding" },
        "steps": { "$ref": "#/$defs/steps" },
        "disabled": true,
        "breakpoint": true,
        "note": true
      },
      "required": ["kind", "pattern", "steps"],
      "additionalProperties": false
    },
    "ifTest": {
      "oneOf": [
        {
          "type": "object",
          "properties": {
            "kind": { "const": "regex" },
            "pattern": { "$ref": "#/$defs/regexSource" },
            "flags": { "$ref": "#/$defs/regexFlags" },
            "encoding": { "$ref": "#/$defs/sectionEncoding" }
          },
          "required": ["kind", "pattern"],
          "additionalProperties": false
        },
        {
          "type": "object",
          "properties": {
            "kind": { "const": "op" },
            "op": { "$ref": "#/$defs/qname" },
            "params": { "$ref": "#/$defs/params" },
            "hash": { "$ref": "#/$defs/hash" }
          },
          "required": ["kind", "op"],
          "additionalProperties": false
        }
      ]
    },
    "ifStep": {
      "type": "object",
      "allOf": [{ "$ref": "#/$defs/common" }],
      "properties": {
        "kind": { "const": "if" },
        "test": { "$ref": "#/$defs/ifTest" },
        "then": { "$ref": "#/$defs/steps" },
        "else": { "$ref": "#/$defs/steps" },
        "disabled": true,
        "breakpoint": true,
        "note": true
      },
      "required": ["kind", "test", "then"],
      "additionalProperties": false
    },
    "repeatStep": {
      "type": "object",
      "allOf": [{ "$ref": "#/$defs/common" }],
      "properties": {
        "kind": { "const": "repeat" },
        "times": { "type": "integer", "minimum": 1, "maximum": 1000 },
        "until": { "const": "stable" },
        "max": { "type": "integer", "minimum": 1, "maximum": 1000 },
        "steps": { "$ref": "#/$defs/steps" },
        "disabled": true,
        "breakpoint": true,
        "note": true
      },
      "required": ["kind", "steps"],
      "oneOf": [
        { "type": "object", "properties": { "times": true }, "required": ["times"] },
        { "type": "object", "properties": { "until": true }, "required": ["until"] }
      ],
      "dependentSchemas": {
        "max": { "type": "object", "properties": { "until": true }, "required": ["until"] }
      },
      "additionalProperties": false
    },
    "commentStep": {
      "type": "object",
      "properties": {
        "kind": { "const": "comment" },
        "text": { "type": "string", "maxLength": 2000 }
      },
      "required": ["kind", "text"],
      "additionalProperties": false
    },
    "encodedNonEmpty": {
      "type": "object",
      "properties": {
        "value": { "type": "string", "minLength": 1 },
        "enc": { "$ref": "#/$defs/encoding" }
      },
      "required": ["value", "enc"],
      "additionalProperties": false
    },
    "hasPipe": {
      "type": "object",
      "properties": {
        "pipe": true
      },
      "required": [
        "pipe"
      ]
    },
    "hasLeft": {
      "type": "object",
      "properties": {
        "left": true
      },
      "required": [
        "left"
      ]
    },
    "hasRight": {
      "type": "object",
      "properties": {
        "right": true
      },
      "required": [
        "right"
      ]
    },
    "hasBase": {
      "type": "object",
      "properties": {
        "base": true
      },
      "required": [
        "base"
      ]
    },
    "hasStep": {
      "type": "object",
      "properties": {
        "step": true
      },
      "required": [
        "step"
      ]
    }
  }
}
```

### 3.10 Pinning

An op step (or op test) MAY carry `hash`, the op's `hash` from the catalogue at authoring time. It identifies the op's
definition and everything it calls (LANGUAGE §12.4), and for a primitive its header and `version`.

When the step's `hash` differs from the catalogue's hash for that op:

| policy | result |
|---|---|
| `"ignore"` | nothing |
| `"warn"` (default) | `hash-mismatch` warning; the pipeline still compiles and runs with the *current* op |
| `"strict"` | `hash-mismatch` error; nothing runs |

A step without `hash` is never a mismatch. `encodeShare` pins when it is given a catalogue (§7.4); the UI offers "update
pins" (`pinRecipe`) after the user has looked at a warning. A pin never selects an old implementation: Forge ships one
version of each op.

`pinRecipe` and the pinning of `encodeShare` recurse into the children of `register` steps (v1.1) and into the lanes of slot steps
(v1.2). A reference has no `hash`.

**Pins across hash changes (v1.2).** An op's `hash` covers its source and everything it calls, so a sweep that rewrites many
words at once (the FL v0.2 migration) changes every hash, and every pinned link would show one `hash-mismatch` for every op,
true for an op whose behaviour changed and false for one that only changed its spelling. A catalogue op may therefore list
**earlier hashes that still count** (`previousHashes`, §2.3): the pin check passes when the pin equals `hash` **or** any entry of
`previousHashes`, under all three policies, and gives **no issue**. A pin that matches neither is `hash-mismatch` as above.
`pinRecipe` sets the current `hash`, so the next save carries the new pin, and **the spelling of a pin does not change**
(pipelines, goldens and links are untouched; changing the spelling or the computation of a pin would invalidate every stored pin,
so it was rejected).

`npm run pins:compat -w @forge/ops -- --previous <catalogue.json> [--previous-vocab <dir>] [--write]` makes the list. At a release
that changes hashes it takes the catalogue of the previous release (built from its git tag) and the new one. For each op present
in both it records the old hash as a previous hash **iff** the op's vectors are identical in both releases (same JSON entries in
the vector file), its `effect` text is equal, and it has at least one vector (an empty vector set asserts nothing); it also keeps
the op's own earlier previous hashes, up to the cap of 4. The result is `packages/ops/vocab/pins-compat.json`, read by
`buildCatalogue`. An op whose vectors changed, or that is new, or whose header changed, gets none, and its old pins warn, which is
the information a pin exists to give. The script does not run the vectors: `npm test` must be green on the committed tree. **What
this asserts** is that no vector of the op changed, not that no behaviour changed; the authoring rules of §9.2 are what make the
assertion worth having. The list does not select an old implementation (a pin never does). `pins-compat.json` is shipped as `{}`
until the first real run, which needs the catalogue and vocabulary of the pre-sweep tag.

A pack op is pinned like any other (§8.2), with one requirement: a pack whose op calls code that its FL does not hash (an engine
compiled to JavaScript, for `relix`) MUST make the hash change when that code's behaviour changes. A primitive's hash covers
its header and its `version`, so the pack includes the engine's version in the `version` of each of its primitives.

---

## 4. The `regex`, `recipe` and `magic` vocabularies

All three ship in `@forge/ops`. `regex` is a normal vocabulary (its words are catalogue ops, category
`"Regular expressions"`). `recipe` is internal (R18). `magic` is a normal vocabulary (§4.4).

### 4.1 Regex semantics (shared)

- Engine: JavaScript `RegExp`, **always with the `u` flag** (code-point matching, no legacy quirks). User flags are a subset
  of `ims` (the primitives add `g` or `y` themselves). Syntax is ECMAScript with the `u` flag; named groups are allowed.
- **Offsets and lengths are in code points**, to agree with FL (`len`, `slice`). A match never splits a surrogate pair.
- Matches are found left to right and do not overlap. After an **empty** match the search position advances by one
  code point.
- Limits, applied by every regex primitive before and during the search (`REGEX_LIMITS` in `src/regex-engine.ts`):
  at most 4 194 304 UTF-16 code units of input and 100 000 matches; beyond that the primitive raises
  `E_LIMIT_VALUE` with `detail.limit` `"regexInput"` or `"regexMatches"`. The pattern is already validated by the VM as a
  `regex` parameter (length ≤ `limits.maxRegexLength`, compiles).
- **Result size.** A primitive that builds a result larger than its input (`find-all`, `replace`, `split`) checks
  `ctx.limits.maxValueBytes` (LANGUAGE §10.8 sizes) **before** allocating and while accumulating: it adds up the size of the
  result as it goes and raises `E_LIMIT_VALUE` (`detail.limit: "maxValueBytes"`) the moment the sum would exceed it, instead of building
  the value for the VM to reject afterwards. `find-all` computes all code-point offsets in **one pass** (a running code-point
  counter advanced between matches), never by re-counting from the start of the text per match.
- **Time-boxing (R11).** A synchronous `RegExp` call cannot be interrupted by the VM (LANGUAGE §10.7). The box is
  the **hard kill**: runs run in a terminable Worker and the client watchdog terminates it (§8.5). Consequently:
  a pipeline that contains an enabled regex-using step *needs a hard kill*: a `subsection`, an `if` with a regex test, or an op (or op
  test) whose catalogue entry has `needsHardKill: true`. That flag is **computed from the loaded runtime** (§2.3): `buildCatalogue`
  walks `CompiledWord.deps` transitively from each op, and the flag is true if it reaches a regex-engine primitive. A primitive is a
  regex-engine primitive iff its module wrapped its definition in `markRegexPrimitive(def)` (exported from `src/regex-engine.ts` with
  `isRegexPrimitive(qname)`); every primitive that calls `execAll` MUST be wrapped. So an FL op written in a user unit that
  calls `regex:replace` is flagged automatically.
  `recipeNeedsHardKill(recipe, catalogue)` (one signature, in `@forge/recipe`) applies these rules to enabled steps only. The
  Runner evaluates it against the catalogue **it built from its own runtime** at `init` (never the build-time JSON), so user
  units are covered. An *untrusted* run of such a pipeline on a runner whose `hardKill` is false fails with `E_UNSAFE_HOST` before anything
  runs (§8.6). There is no static "catastrophic pattern" check.
- **The seam.** Every regex primitive calls one module, `src/regex-engine.ts`:
  `execAll(pattern: string, flags: string, text: string): RegexMatch[]` where `RegexMatch = { index: number /* UTF-16 */, end: number, text: string, groups: (string | undefined)[] }`,
  enforcing the limits above, plus `markRegexPrimitive` / `isRegexPrimitive` and `REGEX_LIMITS`. Phase 5 can replace the engine with a bounded one
  (step budget, linear-time) without touching any caller.

### 4.2 The `regex` vocabulary (primitives, `src/prims/regex.ts`)

`flags` is declared `flags:str[0..3,/[ims]*/]=""`. Duplicate flag characters are ignored. Help text is added in
`vocab/regex.fth`.
The test is called `test`, not `match?`, to read like the JavaScript method and keep names free of punctuation.

| word | effect | behaviour |
|---|---|---|
| `regex:test` | `( str pattern:regex flags:str[0..3,/[ims]*/]="" -- bool )` | true iff the pattern matches anywhere (an unanchored search) |
| `regex:find-all` | `( str pattern:regex flags:str[0..3,/[ims]*/]="" -- list )` | one `record` per match, with keys in this order: `start` (`int`, code points), `end` (`int`, exclusive), `text` (`str`), `groups` (`list` of `str`; a group that did not take part is `""`). Empty matches are included. |
| `regex:replace` | `( str pattern:regex replacement:str flags:str[0..3,/[ims]*/]="" -- str )` | replaces **every** match. `replacement` follows ECMAScript's substitution rules: `$$`, `$&`, `` $` ``, `$'`, `$1` to `$99`, `$<name>`. |
| `regex:split` | `( str pattern:regex flags:str[0..3,/[ims]*/]="" -- list )` | the pieces between **non-empty** matches, as `str`s; empty matches never split; capture groups are not included. Like `split`: `""` gives `{ "" }`, a match at the end gives a trailing `""`. |

Examples (these are conformance vectors, §12.4):

| call (input; pattern; flags) | result |
|---|---|
| `"Hello"; "^h"; ""` `regex:test` | `false`; with flags `"i"`: `true` |
| `"a1b22"; "\\d+"` `regex:find-all` | `{ {start 1 end 2 text "1" groups {}} {start 3 end 5 text "22" groups {}} }` |
| `"😀a1"; "\\d"` `regex:find-all` | one match, `start` 2, `end` 3 (code points; UTF-16 would say 3 and 4) |
| `"John Smith"; "(\\w+) (\\w+)"; "$2, $1"` `regex:replace` | `"Smith, John"` |
| `"a-b"; "(?<x>-)"; "[$<x>$&$$]"` `regex:replace` | `"a[--$]b"` |
| `"a1b22c"; "\\d+"` `regex:split` | `{ "a" "b" "c" }` |
| `"a,b,,c"; ","` `regex:split` | `{ "a" "b" "" "c" }` |
| `"abc"; "x*"` `regex:split` | `{ "abc" }` |

### 4.3 The `recipe` vocabulary

The words below are what the compiler emits (§5). Source: `packages/ops/vocab/recipe.fth`, verbatim. **Why these are FL words:** a TypeScript primitive receives plain values and
cannot call a quotation (the VM runs quotations; LANGUAGE §4.4, §10.5), so everything that runs child steps (`section`, `branch`,
`repeat`, `settle`) is FL, built from `mapi`, `if`, `times` and recursion. Only the regex work itself is a primitive. The one
primitive it needs, `recipe:_split-matches`, is private (a leading `_`, LANGUAGE §5.7) and is in `src/prims/recipe.ts`.

```forth
\ recipe: the words that compiled recipes call. Internal: never listed in the catalogue.
\ Container steps work on bytes; every word here that takes data takes bytes, so a str is
\ UTF-8 encoded at the boundary.
IN: recipe

: as-bytes ( bytes -- bytes )
  "Normalise the data to bytes. A str becomes its UTF-8 bytes; other types are a type error." doc ;

: as-data ( v:any -- any )
  "The data as a compiled recipe hands it to a step that takes text or bytes. An int, a num, a bool, a record or a list (and JSON null) becomes the text that value:to-text gives (the FL display form of a number, compact JSON for a record or a list); every other value is left exactly as it is, so binary data is never read as text." doc
  v type :> t
  t "int" = t "num" = or t "bool" = or t "record" = or t "list" = or
  [ v json:compact ] [ v ] if ;

: as-param ( v:any -- any )
  "A register's value as a compiled recipe hands it to an ext parameter: bytes become str (strict UTF-8, E_COERCE otherwise), an int, a num, a bool, a record or a list becomes the text that value:to-text gives, and every other value (str, ext values) is left exactly as it is. For parameters only, never for the data." doc
  v type "bytes" = [ v bytes>str ] [ v as-data ] if ;

: latin1 ( str -- bytes )
  "Literal helper: a string whose code points are byte values 0 to 255." doc
  latin1>bytes ;

: base64 ( str -- bytes )
  "Literal helper: a string in standard base64." doc
  str>bytes "standard" base64:decode ;

: matches ( bytes pattern:regex flags:str encoding:choice{utf8|latin1}="utf8" -- bool )
  "True when the pattern matches somewhere in the data, which is read as utf8 or latin1." doc
  encoding "latin1" = [ bytes>latin1 ] [ bytes>str ] if
  pattern flags regex:test ;

: section ( bytes pattern:regex flags:str encoding:choice{utf8|latin1}="utf8" body:quot -- bytes )
  "Run body on every non-empty match; the bytes between matches are untouched." doc
  pattern flags encoding _split-matches
  [ 2 mod 1 = [ body call as-bytes ] when ] mapi
  #[ ] bjoin ;

: branch ( bytes test:quot then:quot else:quot -- any )
  "Run test on a copy of the data; then run then or else on the data." doc
  dup test call [ then call ] [ else call ] if ;

: repeat ( bytes n:int[1..1000] body:quot -- bytes )
  "Run body n times, feeding each result to the next." doc
  n [ body call as-bytes ] times ;

: settle ( bytes cap:int[1..1000] body:quot -- bytes )
  "Run body until its result equals its input, at most cap times." doc
  dup body call as-bytes
  dup2 = cap 1 = or
  [ nip ] [ nip cap 1 - body recurse ] if ;

: peek ( any body:quot -- any any )
  "Run body on a copy of the data; leave the data and push what body leaves." doc
  dup body call ;
```

Stack effects, for reference (all consume and produce exactly one value besides what they name):

| word | effect | meaning |
|---|---|---|
| `recipe:as-bytes` | `( bytes -- bytes )` | normalise to bytes. The empty body is deliberate: the word boundary coerces `str` to `bytes` (UTF-8, strict) and rejects other tags with `E_TYPE`. |
| `recipe:as-data` | `( v:any -- any )` | the word of an `@implicit` line before a text step or a container (§5.3, Appendix D): the text of `value:to-text` (`json:compact`) for an `int`, `num`, `bool`, `record` or `list`, every other value unchanged. |
| `recipe:as-param` | `( v:any -- any )` | the word after a register reference to an `ext` parameter (§5.2, R38): `bytes` decoded as strict UTF-8, `int`, `num`, `bool`, `record` and `list` as `recipe:as-data` writes them, a `str` or an ext value unchanged. It is part of an op line, never a line of its own, and is not in the catalogue. |
| `recipe:latin1` | `( str -- bytes )` | literal helper for `{enc: "latin1"}` |
| `recipe:base64` | `( str -- bytes )` | literal helper for `{enc: "base64"}` (standard alphabet) |
| `recipe:matches` | `( bytes pattern:regex flags:str encoding:choice{utf8\|latin1}="utf8" -- bool )` | regex test for `if` |
| `recipe:section` | `( bytes pattern:regex flags:str encoding:choice{utf8\|latin1}="utf8" body:quot -- bytes )` | `subsection` |
| `recipe:branch` | `( bytes test:quot then:quot else:quot -- any )` | `if`. `test` is `( bytes -- bool )`; `then` and `else` are `( bytes -- any )`. |
| `recipe:repeat` | `( bytes n:int[1..1000] body:quot -- bytes )` | `repeat` with `times` |
| `recipe:settle` | `( bytes cap:int[1..1000] body:quot -- bytes )` | `repeat` with `until: "stable"` (`cap` is `max`) |
| `recipe:peek` | `( any body:quot -- any any )` | the word of a `register` step (v1.1) and of every lane of a slot step (v1.2, §5.3): runs `body` on a copy of the data and leaves the data and what `body` leaves. Every step is `( x -- y )`, so `body` leaves one value. |

A quotation argument (`body`, `test`, `then`, `else`) MUST consume exactly the data value and leave exactly one value;
the combinators check this (`E_EFFECT`). The compiler guarantees it because every op step is `( x -- y )` (§3.3).

**`recipe:_split-matches`** — `( bytes pattern:regex flags:str encoding:choice{utf8|latin1} -- list )`. Decodes the
data as `encoding` (`utf8`: strict, `E_COERCE` if invalid; `latin1`: one character per byte), finds the **non-empty**
matches (§4.1), and returns a list of `2k + 1` `bytes` values: `gap₀ match₁ gap₁ … matchₖ gapₖ`, where the gaps (possibly
empty) are the text between matches, re-encoded in the same encoding. Concatenating the whole list gives back the
input exactly. Limits: §4.1.

---

### 4.4 The `magic` vocabulary (identification, `vocab/magic.fth`)

Three catalogue ops, category `"Forensics"`: two that say what the data is, and the report form of the Detect engine (`magic:magic`, below). The identification is `identifyData` of the content checks (`packages/ops/src/checks/identify.ts`): the Detect File Type signatures first, then the generic kinds (PEM, JSON, XML, Base64, hex, UTF-8 and ASCII text, random-looking bytes). Both are FL over one private primitive (`_identity`, `src/prims/magic.ts`) that calls it. `magic:identify` and `magic:is-format` are pure, look at a bounded prefix only, do no search and run no operation; neither reaches the regex engine, so neither needs a hard kill (`needsHardKill` is false). `magic:magic` is the exception on every count.

| op | signature | meaning |
|---|---|---|
| `magic:identify` | `( data:bytes -- str )` | the id of the most specific identification (`gzip`, `png`, `pem`, `json`, `utf8-text`, `base64`, `hex`, ...), or `"unknown"` when there is none. Not a predicate: as the test of an `if` it is `not-predicate`. |
| `magic:is-format` | `( data:bytes format:choice<magic-format> -- bool )` | true when the identification's id is `format` or its family is `format` (so `zip` is true for an OOXML file or a JAR, and `utf8-text` for plain ASCII text); false for unidentified data. A chainable predicate: the test of an `if` step (§3.2). |
| `magic:magic` | `( data:bytes depth:int[1..6]=3 intensive:bool=false crib:regex="" -- str )` | the report form of the Detect engine (§8.9), as an operation: a text report of the best candidates, or `"no candidate"`. Not a predicate (the output is `str`). `needsHardKill` is true. |

`format` is the shared `CHOICE: magic-format`, which lists every id of the Detect File Type table (`SIGNATURE_IDS`) and of the generic kinds (`GENERIC_IDS`), each once, in that order, with the display name as its help. A vocabulary test fails when the list and the two sources differ, so a stale or missing id is caught; an id outside the list is `bad-param` (§3.4). `"unknown"` is not an option: test for the formats you expect and let the `else` branch take the rest.

**`magic:magic` and the host dependency on the engine (WP 6.33).** The engine is in `@forge/worker` (§8.9), which depends on `@forge/ops`, so the operation cannot import it. It is FL over one private primitive, `magic:_search ( data:bytes depth:int crib:str intensive:bool -- list )` (`src/prims/magic.ts`, effect `+async`), which asks a **host** for the search: `magicHostFor(ctx.signal)` of `src/magic-host.ts`. The worker's runner core installs a host (`provideMagicHost(signal, host)`) for the duration of each run, keyed by the run's abort signal (the object the VM gives every primitive as `ctx.signal`), so the host is per run and nothing is global. A runtime with no such host (`@forge/ops` alone, or a run that no runner core drives) fails the operation with `E_PRIMITIVE`, `detail.reason` `"no-magic-host"`, and the message "magic:magic needs the Forge worker". The primitive is marked as a regex-engine primitive (`markRegexPrimitive`), because the candidates run operations that may use regular expressions, so `needsHardKill` is true: an untrusted run needs a runner with `hardKill`, as for any regex op (§8.2 step 3).

The report is FL (`_block`, `magic`): the candidates of the engine's `results` default (5), best first, one block per candidate, blocks separated by one blank line, and `"no candidate"` when there is none. A block is four lines: `recipe: ` and the qualified names of the operations in order, separated by a space (the pipeline as FL text: every operation runs on its defaults); `score: ` and the score with two decimals; `reasons: ` and the reasons joined with `"; "`; `output: ` and the first 80 characters of the output (UTF-8 decoded without failing, invalid bytes shown as U+FFFD, backslash as `\\`, line feed, carriage return and tab as `\n`, `\r`, `\t`, other controls as `\xNN`). The report is as deterministic as the engine (§8.9): the same data and parameters give the same text. `depth` is the most operations in a candidate (1 to 6, the engine's maximum). `crib` is the engine's crib (§8.9; it makes the search try the operations that show no evidence). `intensive` is accepted and passed on, and has no effect: the extensive mode belongs to WP 6.31, and the help of the parameter says so.

A pipeline that wants to act on what the data is does not use the report: it tests with `magic:identify` or `magic:is-format` and adds the steps by hand, since the engine only suggests.

### 4.5 The `fl` vocabulary (code as a step, `vocab/fl.fth`)

One catalogue op, category `"Programs"`: `fl:run ( any code:str="" takes:choice<takes>="text" -- any )`. The data goes on an empty stack, the code runs, and exactly one value has to be left.

- **What the code finds.** `takes: "text"` decodes `bytes` as UTF-8 and leaves every other value as it is; `"number"` reads a `str` or `bytes` as the prompt reads a number (`5` an `int`, `5.0` a `num`; anything else is `E_COERCE`); `"as-is"` changes nothing.
- **Names** are looked up as at the prompt of the console: the vocabulary `user` is the current one, and `var`, `ask` and `label` (`CONSOLE_VOCABS`) need no prefix. So a line from the console runs here unchanged.
- **Compilation.** A primitive cannot compile, so `fl:_quot` asks a host (`src/code-host.ts`), which the baker and the console install for a run as they do the variable host. The code becomes **one quotation**: before it is compiled its tokens are checked, and a `]` that closes nothing, a definition (`:`, `MEMO:`, `CHOICE:`, ...) or a change of scope (`IN:`, `USING:`) is `E_SYNTAX`. Hence nothing that the code says outlives the run, and nothing runs outside it.
- **Limits and effects.** The quotation is called by the VM of the run: its steps, its time, the abort flag and the denied effects are those of the run, so a link with code can do nothing that a link with operations cannot. What the code reaches is only known when it runs, so the op declares `hardKill`, and an untrusted run on a runner without one is `E_UNSAFE_HOST` (§4.1).
- **Errors** carry the place in the code (`line 2, column 3: ...`, `detail.line` and `detail.col`) when it does not compile, and the path of the step always. Leaving no value or more than one is `E_RANGE`.
- **Loading** (PACKS.md §4.4). The page adds the vocabularies that the code names, as it does for the user unit. A code that names a vocabulary the catalogue does not have (an internal one such as `matrix`, or a typing error), or that comes from a register or a variable, loads everything that is on.
- **In a container** the last step has to leave text, as every step there: `value:to-text` at the end of the code writes a number out.

## 5. Pipeline to FL compilation

`compileRecipe(recipe, catalogue, { word?, pins? })` validates (§3.7), then emits the canonical text (§6) for the
**canonical** pipeline (§3.6). It is a pure, deterministic function: the same `(recipe, catalogue)` always gives the
same text, byte for byte, and the text contains no timestamps, ids or randomness.

### 5.1 The compiled unit

```forth
\ forge-recipe 1
: main ( bytes -- any )
  <step lines>
;
```

The word is `bake:main`: the `word` option (any unreserved word name, default `main`) names the word and the `vocab` option
(default `bake`, an internal vocabulary, R23) only builds `CompileOutcome.word`. The Runner creates the vocabulary
(`runtime.setCurrentVocab("bake")`, then restores `user`) and loads the text with `scope: { current: "bake", using: [] }`, so the
word cannot collide with a user word. It is one colon definition and nothing else: no `IN:`, no `USING:`; **every word is written qualified**
(`base64:decode`, `recipe:section`, and core words such as `fork` unqualified, as they are `core`). The header is
`( bytes -- any )` (R3): input is the bytes of the input pane, output is whatever the last step leaves. An empty
pipeline compiles to a word with an empty body, which returns its input unchanged. Two words are not written as §5.1 says: `core:exit` (a `return` step) is always
qualified (LANGUAGE §8), and the core `if` of a lowered `if` (§5.3) is unqualified, as `fork` is.

The text ends with a newline. Lines end with `\n` (LF only). The unit is a valid FL source unit: it loads with
`runtime.load(text, { unit: "recipe", scope: { current: "bake", using: [] } })` and never needs `trusted`.

### 5.2 Literals

Each parameter, in `ParamSpec` order, becomes one **literal group**, pushed before the word is called:

| type | literal |
|---|---|
| `int` | decimal digits, `-` for negatives, no separators (a decimal string beyond the safe range prints as is) |
| `num` | a float literal: `String(x)` of the JS number, with `.0` appended when it has neither `.` nor `e` (so `2` is `2.0`, `1e21` is `1e+21`, `0.5` is `0.5`; negative zero is special-cased and written `-0.0`) |
| `number` | an `int` literal if the value is integral, else as `num` |
| `bool` | `true` / `false` |
| `str`, `choice`, `regex`, `charset` | a string literal (below) |
| `ext` (v1.2) | a string literal, as for `str` (the compiler's default branch; the text is kept exactly as written) |
| `bytes` | `#[` + bytes as lowercase hex pairs, each preceded by a space, + ` ]`; empty is `#[ ]` |
| `toggle`, `key`, and `split`/`join` of a fork (an `Encoded`) | by `enc`: `utf8` a string literal; `hex` the `#[ … ]` literal; `latin1` a string literal followed by ` recipe:latin1`; `base64` a string literal followed by ` recipe:base64` (value in normal form) |
| a reference, `{ "ref": name }`, in a parameter of any type (v1.1) | the local `$name`, in the position of the parameter; for `ext` also ` recipe:as-param` (R38) |
| a reference with a path, `{ "ref": name, "path": text }` (v1.3) | `$name "text" "error" "" value:get` (the path as a string literal, below); for `str`, `choice`, `regex` and `charset` also ` value:to-text`, for `ext` also ` recipe:as-param` |

**String literals.** `"` + the characters + `"`, where `\` is written `\\`, `"` is `\"`, U+0000 is `\0`, LF `\n`, CR `\r`,
tab `\t`, any other C0 or C1 control character (U+0001 to U+001F except those, and U+007F to U+009F) as `\xHH` with
two lowercase hex digits, and every other character as itself (U+2028 included: FL treats only LF, CRLF and CR as
line breaks, and none can appear raw). The result never contains a raw line break.

An op step's literal group is the groups of its parameters joined by one space, then one space, then the qualified
name: `13 classical:rot`, `"standard" base64:decode`, `"" "x" "i" regex:replace`. An op with no parameters is just its
name. Every parameter is written, as `resolve` makes them explicit: `relix:input` is `"customers.csv" "csv" true relix:input`
(`tab`, `format`, `header`), and `input:tab` has the one parameter, `"orders.b64" input:tab`. A slot op's literal group
leaves out the slot parameter, which has no literal (§5.3).

**What a word asks for** (UI.md §5.7). A parameter marked `asked` is not an input of the word. Its group is followed by
its name and `ask:as`, which answers beforehand, so nothing of it is on the stack when the word is called:
`2 60.0 "bill" ask:as 15.0 "rate" ask:as user:tip`. The text parser takes these groups in the same places, with the same
names, and nowhere else.

**References** (v1.1). The local `$name` is the register's name with a `$`, bound by the close line of its `register`
step (§5.3). No word of `core` or of a bundle begins with `$` (LANGUAGE §2.11), so a register cannot shadow a word. A
reference is never written inside a `{ }` list literal, and the compiler never emits one.

**A reference to an ext parameter** (R38) is followed by `recipe:as-param` (§4.3), with or without a path:
`$r recipe:as-param`. There is one form: the compiler does not look at what the register holds. The word is inside the op line,
so lines, `StepLine[]` and the step map are as before, a breakpoint on the step still stops before the reference is pushed, an
error is attributed to the step, pins (which cover the op's hash) do not change, and the per-step timing includes the call. It
records no coercion: the list of a run has the `str` to `ext` entry of the op, as for a `str` register. It costs VM steps (some
tens for each execution of the line), which count toward `maxSteps`, and two levels of return depth while it runs. No other
pipeline compiles or runs differently. A not UTF-8 register is `E_COERCE` from `core:bytes>str`, without `detail.param` and
`detail.register`. Secret bytes are decoded as for a `str` parameter.

**References with a path** (v1.3). The group of a reference with a non-empty path is five words, in this order: the local
`$name` (the register's value), the path as a string literal, `"error"` and `""` (the `missing` and `default` parameters of
`value:get`, which a call from FL writes in full), and `value:get`. For a parameter of type `str`, `choice`, `regex` or
`charset` the group ends with `value:to-text`: `$r "key" "error" "" value:get value:to-text`. For an `ext` parameter it ends
with `recipe:as-param`: `$r "key" "error" "" value:get recipe:as-param`. For any other type the group
ends at `value:get`: `$r "n" "error" "" value:get` for an `int`. `value:to-text` leaves a `str` unchanged, so a text field costs
nothing, and it writes an `int`, `num` or `bool` in the display form of LANGUAGE §3.3 and a `record` or `list` as compact JSON.
It is not written for `toggle`, `key`, `bytes` or the numeric and `bool` types, so the word boundary sees the tag that
`value:get` returned and checks it as for a plain reference (§3.4). `value:get` and `value:to-text` belong to the core
`value` vocabulary, which every runtime has, so no pack is involved (`opVocabs` does not list them). An empty path is no path:
`$name`.

### 5.3 Steps

Indentation: two spaces for the word body, plus two more per container nesting level. `⟨anns⟩` is the optional annotation
comment of §6.2. `⟨lits⟩` is a literal group.

| step | lines |
|---|---|
| `op` | `⟨lits⟩ qname⟨anns⟩` |
| `fork` | open: `recipe:as-bytes ⟨split⟩ ⟨join⟩ [⟨anns⟩`; the children, indented; close: `] fork` |
| `subsection` | open: `recipe:as-bytes ⟨pattern⟩ ⟨flags⟩ ⟨encoding⟩ [⟨anns⟩`; the children; close: `] recipe:section`. Flags and encoding are always written (`""`, `"utf8"` by default). |
| `if`, regex test | open: `recipe:as-bytes [ ⟨pattern⟩ ⟨flags⟩ ⟨encoding⟩ recipe:matches ] [⟨anns⟩`; the `then` children; `] [`; the `else` children; close: `] recipe:branch` |
| `if`, op test | open: `recipe:as-bytes [ ⟨lits⟩ qname ] [⟨anns⟩`; then as above. The `if` step has no pin of its own: a pin written on this line (`@pin=`) is the **predicate op's** `test.hash`. |
| `repeat`, `times` | open: `recipe:as-bytes ⟨n⟩ [⟨anns⟩`; the children; close: `] recipe:repeat` |
| `repeat`, `until` | open: `recipe:as-bytes ⟨max⟩ [⟨anns⟩` (`100` if omitted); the children; close: `] recipe:settle` |
| `comment` | `\ # ⟨json-string⟩` |
| `register` (v1.1) | open: `[⟨anns⟩`; the children, indented; close: `] recipe:peek :> $name` |
| `return` (v1.1) | `core:exit⟨anns⟩` |
| `op` with slots (v1.2) | the lanes, each `[`, its steps indented, then a closer line of the forms below, and then the op line `⟨lits⟩ qname⟨anns⟩` |
| `if`, lowered (v1.1), when the `if` is enabled and an enabled `return` is in its enabled subtree | open: `recipe:as-bytes dup ⟨test⟩ [⟨anns⟩`, where `⟨test⟩` is the regex or op test of the rows above without its brackets; then the `then` children; `] [`; the `else` children; close: `] if` |

The `else` part is always written (`] [` then `] recipe:branch`), empty if there are no `else` steps. In the `if`
lines the test is a quotation `( bytes -- bool )` on the first line; the `then` and `else` quotations span lines. A
container with no children has its open line immediately followed by its close line. `⟨json-string⟩` is a JSON string
literal (RFC 8259) in which only `"`, `\` and C0 controls are escaped (`\n`, `\r`, `\t`, `\b`, `\f`, `\u00XX`).

`fork` uses the **core combinator**: `⟨split⟩ ⟨join⟩ [ … ] fork` is `( data sep join quot -- data )` (LANGUAGE §8), and
`recipe:as-bytes` guarantees `data` is `bytes`, so the separators (strings are coerced to the tag of the data) are
bytes and the result is `bytes`.

**Lowered `if`** (v1.1). `core:exit` is valid only where FL compiles the enclosing `if` to a jump (LANGUAGE §8, Lowering).
So an `if` whose enabled subtree contains an enabled `return` (through `then`, `else` and nested `if`s) is compiled to the
lowered form, with its test written inline after a `dup` (it consumes a copy of the data, as `recipe:branch` does) and the
core `if` as the closer. Every other `if` keeps `recipe:branch`. An `if` inside a disabled step is commented out as a whole,
so it keeps `recipe:branch`. The line count of an `if` is the same in both forms, so enabling a `return` changes the text of
its `if` but no step line. A disabled `return` is `\ ~ core:exit`, and its `if` keeps `recipe:branch` (CR122). The example
is CR120 (§12.8.3).

**Slot steps** (v1.2). A slot step compiles to the lanes, then the op. No new FL word is needed: a lane is the quotation of the
v1.1 word `recipe:peek ( any body:quot -- any any )`, which runs `body` on a copy of the data and leaves the data and the
result. The op word needs its inputs in the order of its header, the data input, then the slot parameter, then the other
parameters, so the lanes are evaluated first, before any literal is pushed, which is why the slot parameter must be the first
parameter (§2.3). `⟨lits⟩` is the literal group of the op's other parameters, in `ParamSpec` order. The stack is written deepest
first, and `D` is the data entering the step.

| form (binary op) | text | stack |
|---|---|---|
| `pipe: "left"` | `[` right lane `] recipe:peek`, then `⟨lits⟩ qname` | `D`, then `D R`; the op consumes `D R ⟨lits⟩` |
| `pipe: "right"` | `[` left lane `] recipe:peek swap`, then `⟨lits⟩ qname` | `D L`, `swap`: `L D`; the op consumes `L D ⟨lits⟩` (the pipeline is the right input) |
| no `pipe` | `[` left lane `] recipe:peek swap`, `[` right lane `] recipe:peek nip`, then `⟨lits⟩ qname` | `D L`, `L D`, `L D R`, `nip`: `L R`; the op consumes `L R ⟨lits⟩` |

`swap` and `nip` are core words, written unqualified like `fork` and `if`. Each lane is a quotation `( x -- y )`, because every
step in it is, so the `E_EFFECT` check of `recipe:peek` holds. A **base-and-step op** (`relix:fix`, `relix:iterate`) uses the first
and third form with `base` for `left` and `step` for `right`; there is no `swap` form, because only `base` can be piped. Its
header is `( base:relation step:relation params… -- relation )`, so the base is below the step as the left is below the right,
and its text is the text of a binary step with the slots renamed. The family changes the names in the JSON and nothing in the
text: the parser tells them apart by the catalogue (§6.3).

| form (base-and-step op) | text | stack |
|---|---|---|
| `pipe: "base"` | `[` step lane `] recipe:peek`, then `⟨lits⟩ qname` | `D`, then `D S`; the op consumes `D S ⟨lits⟩` |
| no `pipe` | `[` base lane `] recipe:peek swap`, `[` step lane `] recipe:peek nip`, then `⟨lits⟩ qname` | `B S`; the op consumes `B S ⟨lits⟩` |

The orders pipeline of CR201 (an `input:tab` main line, a Parse CSV step, a `relix:theta-join` with the lane of `customers.csv`) compiles
to the text below. Two lines carry the annotation `@implicit`: they are the conversions that the compiler inserts (below), and
they are not steps of the pipeline.

```text
\ forge-recipe 1
\ name "Paid orders by region"
: main ( bytes -- any )
  "orders.b64" input:tab
  "standard" base64:decode
  csv:parse
  "" relix:from  \ @implicit
  "status = 'paid'" relix:select
  [
    "customers.csv" "csv" true relix:input
    "country = 'NZ'" relix:select
  ] recipe:peek
  "customer_id = id" relix:theta-join
  "region; sum(total) as revenue" relix:group
  "revenue desc" relix:sort
  0 relix:run  \ @implicit
;
```

With `pipe: "right"` the lines from `[` to `relix:theta-join` are the same except for the closer, `] recipe:peek swap`. With no
`pipe` the join is `[ … ] recipe:peek swap`, `[ … ] recipe:peek nip`, then the op. A `relix:fix` whose `step` lane holds a
`relix:recur` and an inner binary slot step compiles to a `[` lane inside a `[` lane, each closed by `] recipe:peek`. A pipeline
with no slot step and no conversion compiles to the text it has today, byte for byte (CR124 is the model, CR231 asserts it for
v1.2). The v1.1 runtime facts of the forms (the left form gives `"DR"`, the right form `"LD"`, the no-pipe form `"LR"`, a
register read inside a lane works, an empty lane leaves the copy, which is why the validator rejects it) were checked by
running the text with the core word `cat` as the binary op (CR232 to CR235); the base-and-step forms are run with the fixture
op `fx:then` (CR260).

**Implicit conversions between ext kinds** (v1.2). A pack can have words that hold values of two kinds, a table and a relation.
Joining them needs the lift from one to the other, and the compiler inserts it, as an ordinary line of text marked `@implicit`
(R35). `@forge/recipe` stays kind-blind: it compares kind names as strings and knows nothing about tables or relations; the pack
supplies the facts through `Catalogue.conversions` (§2.3). The planning function `planConversions(recipe, catalogue)`
returns the insertions with their positions, and the compiler, `recipeNeedsHardKill` (so the two cannot disagree) and the
editor's type badges all use it. The compiler tracks **the kind of the data** within one list, in order, over **enabled steps
only** (a disabled step gets none, and a conversion is never written as a disabled line):

- The data entering the main line is `bytes`. The data entering a slot lane is the data entering the slot step.
- After an op step the kind is that op's `outputKind` (when `output` is `ext`), else its `output` tag.
- A `register` or a `comment` leaves the kind unchanged. A `fork`, `subsection`, `repeat` or `if` leaves it **unknown**, and
  so does a `return`. With an unknown kind no conversion is inserted at the next step, and a mismatch is `E_TYPE` at run time.
- A source op (`input:tab`, `relix:input`, `relix:recur`) ignores the data above it, so no conversion is inserted before it. Any other op whose data input is `any` (a generic op) gets the conversion that the catalogue applies at the end of a recipe for the kind it receives (§5.3, "A relation before a generic op", Appendix D.4).

A conversion is inserted **before** an op step whose data input has a kind (`inputKind`) different from the current kind, when a
conversion `(from = current, to = inputKind)` exists. Before a slot step the same test is made for its data input, but **only
when `pipe` names a slot** (with no `pipe` the data above is dropped): against the data input kind or, for `pipe: "right"`, the
slot parameter's kind. At the end of a slot lane the test is made against the slot parameter's kind. At the end of the main
line, a conversion with `atEnd` whose `from` is the current kind is appended after the last enabled main-line step, so that the
output pane shows a table. Nothing is inserted when no conversion matches, so a pipeline in a catalogue with no `conversions`
compiles with no extra line, and the same pipeline fails with `E_TYPE` at the first step that gets the wrong kind (CR266). The word
is written with the defaults of its parameters in `ParamSpec` order, like any op line: `"" relix:from`, `0 relix:run`.
There is no conversion from `relation` to `bytes` or `str`; an op that takes those after a relation is `E_TYPE` at run time. The
conversion is in the compiler and not in the VM because a VM coercion is synchronous while a run may await a batch of FL calls, and
a conversion that is a word is visible and debuggable. The text round trip is unaffected: the parser drops the line (§6.3).

**Data into text** (R37, Appendix D). FL coerces only `str` and `bytes` into each other (LANGUAGE §4.2), so a text op that receives
a number, a bool, a record or a list is an `E_TYPE`. The compiler inserts the internal word `recipe:as-data ( any -- any )` as a
line of its own, marked `@implicit` like the Relix conversions (R35), and the parser drops it (§6.3). The word writes an `int`,
`num`, `bool`, `record` or `list` (and JSON null, a record underneath) by calling `json:compact`, the word that `value:to-text` calls for these tags, so its text is the same
as that of a register reference made text (R36): the FL display form of a number (`7`, `2.5`, `100.0`), `true`, compact JSON for a
record or a list (`{"a":[1,2]}`), `null`, and **returns every other value as it is**: a `str`, `bytes` (never read as
UTF-8, so binary data cannot fail here), a `quot`, a `file` and an ext value. A text op then coerces `str` and `bytes` as
before. `planConversions` plans it with the same walk, the same kind tracking and the same `Conversion` record
(`at: "before"`, `op: "recipe:as-data"`, `from` the kind tracked, `to: "str"`) as the catalogue conversions:

- **Where.** Before an enabled op step (a slot step with lanes is left out: its data input is an ext kind) whose data input is
  `str` or `bytes` (`CatalogueOp.input`; a refinement is listed with the tag of its runtime type), when the tracked kind is one
  of `int`, `num`, `bool`, `record`, `list` or `any`. Also before a `fork`, `subsection`, `repeat` and `if` step (not before
  `register`, `return` or a comment), which work on bytes (R3), under the same condition. The body of a register sees the kind
  of the data above it; the body of a `fork`, `subsection`, `repeat` or `if` starts with an unknown kind, so its first step
  gets none.
- **`any`.** After an op whose output is `any` (`value:get`, `value:from-json`) the word is inserted, because the kind is only
  known at run time. It leaves a `str` or `bytes` unchanged.
- **Nothing else.** A tracked kind of `str`, `bytes`, `quot`, `file`, an ext kind or unknown gets no line, and so a pipeline in
  which no step takes a non-text value before a text op compiles to the text it has today, byte for byte. A catalogue
  conversion (a pack's `(from, to)` pair) is tried first; if it applies, `recipe:as-data` is not inserted for that step.
- **The word is not a catalogue op.** `recipe:as-data` is in the internal `recipe` vocabulary (§4.3), has no parameters, no
  pin and no `needsHardKill`; it is built into the compiler and needs no `Catalogue.conversions` entry, so it is inserted in a
  catalogue with none. It is written as `recipe:as-data  \ @implicit`.
- **Not at the end.** No conversion is made at the end of the pipeline: the output pane shows records and lists as they are.

Example, `subsolve:solve` (output `record`), `value:get` (input `any`, output `any`), `text:lower`:

```forth
\ forge-recipe 1
: main ( bytes -- any )
  subsolve:solve
  "plaintext" value:get
  recipe:as-data  \ @implicit
  text:lower
;
```

There is no line before `value:get`, which takes `any`. A container entered with a record behaves the same way:

```forth
  "a" value:get
  recipe:as-data  \ @implicit
  recipe:as-bytes 2 [
    text:upper
  ] recipe:repeat
```

**A relation before a generic op** (Appendix D.4). A relation is a query that has not run, so it has no value that an op can read. An op
whose data input is `any` (`value:get`, `value:length`, `value:to-json`, the generic ops of a catalogue) reads whatever it gets, so
when the data above it has a kind with a conversion declared `atEnd` (for Relix, `relation` to `table` by `relix:run`), the compiler
inserts that conversion before the op, with the defaults of its parameters, as a line marked `@implicit`:

```forth
  csv:parse
  "" relix:from  \ @implicit
  "id > 1" relix:select
  0 relix:run  \ @implicit
  "[0].name" "error" "" value:get
```

`planConversions` finds it from the declared conversions (`CatalogueConversion.atEnd`) and never from a name. It is planned only
for an enabled op step that is not a slot step with lanes, whose `input` is `any`, whose qualified name is not in
`NAMED_INPUT_OPS` and is not `RECUR_OP`, and whose output is not of the kind it receives (`relix:inline`, `relix:empty` and the other
sources take `any` but ignore the data, and give a relation). After the conversion the tracked kind is the
`to` of the conversion (`table`), so a second generic op, and the end of the recipe, add nothing. A table is then read by the
`value` ops as a list of records, one for each row, keyed by the column names. Nothing else changes: a text op after a table or a
relation is still `E_TYPE` (`recipe:as-data` leaves an ext value as it is), and a catalogue with no `atEnd` conversion gets no line.

### 5.4 Disabled steps, comments, breakpoints

- A **disabled step** (or a step inside a disabled container) is written as comment lines: every line of its block
  (open line, children, close line) is prefixed, after the indentation, by `\ ~ ` once per disabled level (§6.2).
  The FL reader drops comments, so the step **vanishes** from the instruction array. Disabled steps still occupy lines
  and keep their entry in `StepLine[]` (with `disabled: true`), but have no instruction range.
- **Comment steps** are `\ # "…"` lines; also invisible to the compiler.
- A step's `breakpoint`, `note` and `hash` go in its trailing annotation comment (§6.2). They do not change the
  instruction array.
- A **disabled slot step** is written as comment lines, every line of it (each lane line, each lane closer, the op line)
  prefixed by `\ ~ ` once per disabled level, as for containers. The annotations of the step sit on the **op line**, the last
  line, where the step's own word is; the lane lines carry the annotations of the steps in them. `core:exit` and the lowered
  `if` are never inside a lane (`bad-position`), so the lowering of §5.3 needs no change.

### 5.5 The step→line→ip map

`compileRecipe` returns `lines: StepLine[]`, one per step (all kinds, disabled included), in document order, parents
before children, each with `path` (JSON pointer), `kind`, `startLine`, `endLine` (1-based, inclusive, in the
returned `text`), `disabled`, `breakpoint`. Lines are determined by the layout rules above: the `startLine` of a
step is its first line, the `endLine` the line of its close (or its only line).

The map to instruction indices needs the loaded word. `resolveStepIps(word, lines, positions)` is pure, with
`positions` = `CompiledWord.positions` of `runtime.lookup(word).code` (`positions[ip].line` is the source line of
instruction `ip`, 1-based, in the loaded text, the same numbering because the text is loaded as a whole). Since v1.1 this rule does not assume that `positions[·].line` is non-decreasing. A lowered `if` (§5.3) puts its `jumpf`
and `jump` on the line of its closing `if`, before the code of the branches, which has smaller lines. So for each
**enabled** step with lines `[startLine, endLine]` (`resolveStepIps`, `packages/recipe/src/stepmap.ts`):

- `startIp` = the smallest `ip` whose `positions[ip].line` lies in `[startLine, endLine]`;
- `endIp` = the largest such `ip` plus one.

**Slot steps in the map** (v1.2). `StepLine` has one entry for a slot step: `startLine` is the first line of its first lane (the
`[`) and `endLine` is the op line. The steps inside the lanes have their own entries with the paths of §3.7 and line ranges inside
the slot step's; document order is the slot step, then the first slot's steps, then the second slot's. The entries of CR264:

| step | path | lines | notes |
|---|---|---|---|
| input tab | `/steps/0` | 4 | |
| decode | `/steps/1` | 5 | |
| parse | `/steps/2` | 6 | |
| select | `/steps/3` | 7 to 8 | line 7 is the implicit `relix:from` |
| join | `/steps/4` | 9 to 13 | the `[` is line 9, `] recipe:peek` is line 12, the op is line 13 |
| lane input | `/steps/4/right/steps/0` | 10 | |
| lane select | `/steps/4/right/steps/1` | 11 | |
| group | `/steps/5` | 14 | |
| sort | `/steps/6` | 15 to 16 | line 16 is the implicit `relix:run` |

(Line 1 is the header, line 2 the name, line 3 the word line, line 17 the `;`.) An implicit conversion line lies **inside the
range of the step it serves**: the step that needs the converted value, the last step of the list for an end-of-pipeline
conversion, or the slot step for the end of a lane. `StepLine.implicit?: readonly { line: number; op: string }[]` lists them
(absent when there are none, so a pipeline without conversions has the entries it always had), and the runner reports each
conversion that ran as `StepReport.implicit` (§8.2). `resolveStepIps` already uses line membership, so it needs no change. The
`startIp` of a slot step is the first instruction of its first lane, so a breakpoint on it pauses before any lane runs, with
the data entering the step, and `step()` goes into the first lane's first step. `attributeError` takes the deepest enabled step
whose range contains the `ip`, so an error in a lane step is that step's, and an error in the op's own parameters or an
`E_EFFECT` of `recipe:peek` is the slot step's. The data-input coercion of the op (`slot === 0`) belongs to the slot step by the
step log (§8.2), and an error in an implicit line belongs to the step whose range holds the line.

A step with no instruction of its own gets the empty range at the first instruction after its last line. For a text
whose lines do not decrease, which every v1 text is, this gives the ranges of the rule it replaces (CR124). The change is
in `resolveStepIps` only (R30; CR120 gives the numbers).

The result is `StepIpMap`:

- `steps: StepIp[]` for enabled steps (`path`, `kind`, `startIp`, `endIp`, `breakpoint`);
- `events: IpEvent[]` sorted by `ip`: for each `ip`, the `ends` (steps with that `endIp`, innermost first) and `starts`
  (steps with that `startIp`, outermost first);
- `breakpoints: Breakpoint[]` = `{ word, ip: startIp }` for every enabled step with `breakpoint: true`.

In a text with no lowered `if`, because a step's last instruction is on its last line, its `endIp` is the first instruction of the next line that has
code, which for a last child is the `ret` of the quotation, and for the last top-level step the `ret` of the word.
Both exist. Worked example: §12.2.

### 5.6 Using the map (the Runner's job, §8)

- **User breakpoints and stepping.** `RunOptions.breakpoints` contains `{ word, ip }` for every `ip` that appears in
  `events` (not only the user's breakpoints; see below). The `onStep` hook receives `StepEvent` with `ip`; the Runner looks
  the ip up in `events`.
- **Step log.** At each hit the hook also appends `(event.step, path of the innermost open step)` to a log bounded by `limits.maxTraceEntries`;
  §8.2 uses it to attribute coercions to steps.
- **Progress and per-step timing** use the same hits: at an `ip` with `ends`, close those steps' timers, at `starts`
  open them. A step that runs many times (a fork child, once per piece) accumulates `ms` and counts `runs`.
- A breakpoint hit when the hook is entered for an ip whose `starts` include a step with `breakpoint: true`
  (debug mode), or in single-step mode (`step()` was called) for any start, pauses: the hook returns a promise that
  resolves on `step()`/`continue()`/`cancel()`.

### 5.7 Attributing an error to a step

`attributeError(word, frames, map)`: the Runner calls it with `ForgeError.frames` (innermost first). It takes the
**first frame whose `word` equals the pipeline word**; that frame's `ip` is the instruction that was executing in the
pipeline word (for an error raised inside a callee, the instruction that called it; quotation frames are reported as
frames of their lexical word, with their own `ip`). It returns the `path` of the **deepest** enabled step whose
`[startIp, endIp)` contains that `ip` (the last in document order among those that contain it), or `null` if none.

If `null` (the `ip` is in the prologue/epilogue; the frame list no longer loses the pipeline word, because `ForgeError.frames` keeps the 32 innermost and the 32 outermost frames, LANGUAGE §11, and the pipeline word is always among the outermost), the Runner falls back to the
path of the most recently *started* step. Observed behaviour this relies on (verified against `@forge/lang`):
an entry error such as `E_PARAM_INVALID` reports `word` = the callee but `frames[0]` = the pipeline word at the calling
`ip`; an error inside a callee has `frames[0]` = the callee and the pipeline frame next.

### 5.8 Pins during compilation

With `pins: "warn"` (the default) a mismatch becomes a `hash-mismatch` warning in `CompileOutcome.issues` and the text
is produced; `"strict"` fails the compile; `"ignore"` skips the comparison. Pins are written into the text as `@pin=` (§6.2) whatever
the policy.

---

## 6. The canonical text form

### 6.1 One text, two roles

`compileRecipe(…).text` is both the FL that is loaded and run, and the human-readable, copy-pasteable form of the
pipeline (R4). `parseRecipeText(text, catalogue)` is the inverse. The text is a valid FL unit, but it is **never loaded
from user input** (R5): the parser is a restricted line parser that returns pipeline JSON, which is validated and then
recompiled.

### 6.2 Grammar

The text is a sequence of **lines** separated by LF (the parser also accepts CRLF). Leading spaces of a line are
insignificant to the parser (the compiler writes the indentation of §5.3). `FL-string`, `FL-int`, `FL-float`,
`FL-bytes` and `FL-bool` are the literal tokens of LANGUAGE §2.4 to §2.10; `json-string` is a JSON string literal
(RFC 8259); `hex64` is 64 lowercase hex digits.

```ebnf
text        = header , { meta } , word-open , { line } , word-close , { blank-line } ;
header      = "\ forge-recipe 1" , EOL ;
meta        = "\ " , ( "name" | "description" | "catalogue" ) , " " , json-string , EOL
            | "\ option " , json-string , " " , json-scalar , EOL ;       (* v1.4: one line per option, in key order *)
word-open   = ": " , word-name , " ( bytes -- any )" , EOL ;
word-close  = ";" , EOL ;

line        = indent , { "\ ~ " } , body , EOL ;
indent      = { " " } ;
body        = comment
            | op-line , [ anns ]
            | return-line , [ anns ]
            | container-open , [ anns ]
            | register-open , [ anns ]
            | "] ["
            | "] " , closer
            | register-close
            | slot-close ;                                   (* v1.2 *)
comment     = "\ # " , json-string ;
op-line     = { group , " " } , qname ;
return-line = "core:exit" ;                                  (* v1.1 *)
register-open  = "[" ;                                       (* the whole line; v1.1 *)
register-close = "] recipe:peek :> " , local ;               (* v1.1 *)
slot-close  = "] recipe:peek" , [ " swap" | " nip" ] ;        (* v1.2: a lane of a slot step *)
local       = "$" , reg-name ;                               (* v1.1 *)
reg-name    = lower , { lower | digit | "-" } ;              (* 1 to 32 characters; lower: a to z; digit: 0 to 9 *)
container-open = "recipe:as-bytes" , [ " dup" ] , { " " , atom } , " [" ;   (* " dup" only with the closer "if" *)
atom        = group | qname | "[" | "]" ;        (* interpreted by the closer, 6.3 *)
group       = FL-int | FL-float | FL-bool | FL-bytes | FL-string
            | FL-string , " " , helper
            | local , [ " recipe:as-param" ]                 (* v1.1: a reference, in a parameter of any type *)
            | local , " " , FL-string , " " , FL-string , " " , FL-string , " value:get" ,
              [ " value:to-text" | " recipe:as-param" ] ;
                                                             (* v1.3: a reference with a path: the 2nd and 3rd strings are "error" and "" *)
helper      = "recipe:latin1" | "recipe:base64" ;
closer      = "fork" | "recipe:section" | "recipe:branch" | "recipe:repeat"
            | "recipe:settle" | "if" ;                       (* "if" is the lowered form, v1.1 *)
anns        = "  \ " , ann , { " " , ann } ;
ann         = "@pin=" , hex64 | "@break" | "@note=" , json-string
            | "@implicit" ;                                  (* v1.2 *)
```

- `name`, `description` and `catalogue` set the pipeline fields of the same name (values are JSON strings); a missing line
  is a missing field. (v1.4) `\ option "<key>" <value>` sets one entry of `options`; the key is a JSON string and the value a JSON string, number or boolean (`json-scalar`); the lines come after `catalogue`, sorted by key, and a repeated key is `bad-value`. The line is an FL comment, so the text still runs as FL, and the options of a run come from the pipeline, not from the text (§8.2). The header MUST be the first line and its version MUST be `1`.
- A **disabled prefix** `\ ~ ` is repeated once per disabled level. The number of prefixes on a line is its **level**.
- The annotations are one trailing comment that starts with two spaces and `\ @`. They appear at most once per line,
  in the fixed order `@pin`, `@break`, `@note`. They sit on op lines, on the **open line** of a container or register, and on a `core:exit` line (v1.1); else,
  close and comment lines have none. A `@pin=` on a register or return line is `bad-value` ("a pin on this line has nothing to pin").
- On an op line the annotation is a plain trailing FL line comment, so it has no effect when the text is run.
- (v1.2) A lane opens with the same line as a register, a lone `[`. What it is is decided by its **closer**: `register-close`
  (`] recipe:peek :> $name`) differs from `slot-close` by what follows `recipe:peek`: `:>`, `swap`, `nip` or nothing.
  `@implicit` marks a line that the compiler inserted (§5.3). It appears alone: an implicit line carries no `@pin`, `@break` or
  `@note`. It is a plain trailing FL comment on an op line, so it has no effect when the text is run.
- (v1.1) `dup` follows `recipe:as-bytes` only in a lowered `if`, which requires it. A `$name` is a reference wherever a
  parameter group may stand (§3.4).
- (R38) ` recipe:as-param` follows a reference, with or without a path, exactly for an `ext` parameter; the parser also reads
  such a reference without it.
- (v1.3) A reference with a path is the group `$name "path" "error" "" value:get`, with ` value:to-text` or
  ` recipe:as-param` after it exactly for the parameter types of §5.2. The text form of a path is the FL string literal that holds it; nothing else is added to the
  grammar, so the text is also the FL that runs. The parser reads the group only where `$name` is followed by three strings
  and `value:get` (`value` is no word that an op line may otherwise hold before the op name, so it is not ambiguous); the
  path is checked with the grammar of §3.4.1, and the group is rejected as in the next rule if it is not the group that the
  compiler writes for that parameter.

**Levels.** Let `d(S)` be the number of disabled steps among a step `S` and all its ancestors. Every line that belongs
to `S` itself (its op or comment line, or the open, else and close lines of a container) has level `d(S)`. So a child
`T` of a container `C` has level `d(C)` or `d(C) + 1`, and `T.disabled` is true exactly in the second case. A comment
step is never disabled itself, so its level equals its container's.

### 6.3 Parsing

`parseRecipeText` is a line parser with an explicit stack. It never calls the FL compiler. It uses `read()` from
`@forge/lang` on one line at a time, only to get literal tokens and their positions. A lexical error becomes a
`bad-value` issue at that line.

1. **Frame.** Split into lines. Line 1 must be the header; then `meta` lines; then the `word-open` line (its word name
   is ignored); the last non-blank line must be `;` and nothing but blank lines may follow it.
2. **Strip.** For each line between `word-open` and `word-close`: remove leading spaces, then count and remove `\ ~ `
   prefixes (the level `p`). The rest is `R`.
3. **Classify `R`** (first match wins):
   1. `R` starts with `\ # `: a **comment** step; the rest MUST be exactly one JSON string. Its level MUST equal the
      level of the enclosing container (0 at top level).
   2. Otherwise tokenise `R` with `read()`. The text after the end of the last token is the **tail**: empty, or a
      comment that MUST match `anns` (parsed by a small hand-written scanner, not by `read()`).
   3. Tokens `]` `[` only: an **else** line.
   4. Tokens `]` and then one `word`/`qword` token: a **close** line. The word MUST be a `closer`.
   5. First token is the qword `recipe:as-bytes` and the last token is `[`: a **container open** line. The tokens between
      are its atoms.
   6. Otherwise an **op line**: the last token MUST be a qualified name; everything before it is literal groups.
4. **Stack.** An open line pushes a frame `{ level p, atoms, annotations, then: [], else: [] , inElse: false }`. A step
   (comment, op line, or a completed container) is appended to the current list of the frame on top (`else` after an
   else line, otherwise `then`/`steps`), or to the top-level list. Checks: a step's level `p` MUST be the frame's
   level or one more; an else line MUST have the frame's level, may appear at most once and only in a frame whose atoms
   begin with `[`; a close line MUST have the frame's level. `T.disabled = p > frame level` (at top level, the frame
   level is 0).
5. **Completing a container** at its close line, by the `closer`:
   - `fork`: atoms are exactly two **Encoded groups** `⟨split⟩ ⟨join⟩`. An Encoded group is `FL-string` (`utf8`),
     `FL-bytes` (`hex`, the bytes as compact lowercase hex), or `FL-string` + `recipe:latin1` (`latin1`) / `recipe:base64`
     (`base64`). Children are the `steps`.
   - `recipe:section`: atoms are `FL-string FL-string FL-string`: `pattern`, `flags`, `encoding` (`utf8` or `latin1`).
   - `recipe:branch`: a `@pin=` annotation on the open line sets `test.hash` of an op test (it is `bad-value` on a regex test). Atoms are one quotation `[ … ]`: either `FL-string FL-string FL-string recipe:matches` (a
     regex test: pattern, flags, encoding) or literal groups followed by one qualified name (an op test, read like an
     op line). A frame without exactly one else line is an error; the `then` list is the part before it.
   - `recipe:repeat`: atoms are one `FL-int`: `times`. `recipe:settle`: one `FL-int`: `max`, with `until: "stable"`.
   - Any other shape is a `bad-value` issue at that step.
6. **Op lines and op tests.** The final qualified name is `op`; it MUST be in the catalogue (`unknown-op`). The literal groups
   before it are matched to the op's `params` in order. For each parameter exactly one group is consumed and converted
   back to JSON by type: `int` from `FL-int` (a number, or a decimal string beyond the safe range); `num` from
   `FL-float`; `number` from either; `bool` from `FL-bool`; `str`, `choice`, `regex`, `charset` from `FL-string`; `bytes`
   from `FL-bytes` as hex; `toggle`/`key` from an Encoded group. Leftover or missing groups, or a group of the wrong
   kind, is `bad-param` at the step's path.
7. **Result.** The assembled pipeline goes through `validateRecipe` (with the catalogue) and then `canonical`. The output
   is that value: parameters explicit; `flags: ""`, `encoding: "utf8"`, `max: 100`, empty `else` omitted.

**v1.1 additions.** The steps above gain these cases. (a) A line whose only token is `[` is a **register open**; its frame
is a register frame whose children go to `steps`. (b) A line `] recipe:peek :> $name` is a **register close**; `name` MUST
match `^[a-z][a-z0-9-]{0,31}$` (else `bad-value`, `constraint: "pattern …"`), and the frame MUST be a register frame. (c) A
line whose only token is the qualified name `core:exit` is a **return** step. It is checked before the op-line rule, which
would report `unknown-op` for `core`; any other token on it is `bad-value`. (d) A closer `if` MUST have the leading `dup`
and then either a regex test (`FL-string FL-string FL-string recipe:matches`; `@pin=` only with an op test) or literal
groups and one qualified name (an op test). Without the leading `dup`, or with `dup` and another closer, it is `bad-value`
with `constraint: "block structure"`; it completes an `if` as `recipe:branch` does. (e) A `$name` word token is a reference
in the position of a parameter group of any type, and becomes `{ "ref": name }`; the type check is skipped for it, as in the
validator. (v1.3) A `$name` followed by a string, the strings `"error"` and `""`, and `value:get` (and `value:to-text` iff the parameter type is `str`, `choice`, `regex` or `charset`; for an `ext` parameter `recipe:as-param`, which may be absent, as after a reference without a path, giving the same JSON) is a reference with a path, and becomes `{ "ref": name, "path": text }`; a malformed path is `bad-value` at `<param>/path` with the message of §3.4.1, an empty path is `bad-value` ("an empty path is not written: leave the path out"), and a group with `value:to-text` missing or in excess, or `recipe:as-param` in excess, is `bad-param` ("has a literal of the wrong kind"). Any other word token is the usual `bad-value`. The parser still never recurses and never loads FL. After
assembly, `validateRecipe` and `canonical` run as before, so the scope errors come out as they do for JSON.

**v1.2 additions.** A lane opens like a register (a lone `[`, a frame whose steps go to the lane). At a close line, by what
follows `] recipe:peek`:

- `:> $name`: a register close (unchanged);
- nothing, `swap` or `nip`: a **slot close**. The frame's steps become a pending lane, `{ closer, steps, level, line }`,
  appended to the `pending` list of the enclosing list's frame, and no step is completed yet.
- The next line MUST be another `[` or the **op line** that completes the slot step. Any other line while `pending` is not
  empty is `bad-value` with `constraint: "block structure"`: a comment step, a close line, an else line and the end of the list
  included.
- At the op line the list of pending closers MUST be exactly one of `[]` (an ordinary op line), `[peek]`, `[swap]` or
  `[swap, nip]`; anything else is `bad-value`, `block structure` (a `nip` that does not follow a `swap` lane, a second `swap`,
  a third lane).
- The meaning of the three non-empty lists depends on the op's slot family, which the parser reads from the catalogue
  (`CatalogueOp.slot`):

  | pending closers | binary op (`slot: "right"`) | base-and-step op (`slot: "step"`) |
  |---|---|---|
  | `[peek]` | `pipe: "left"`, lane `right` | `pipe: "base"`, lane `step` |
  | `[swap]` | `pipe: "right"`, lane `left` | not valid: assembled as a binary step, so the validator reports `bad-slot` (`wrong-slots`) |
  | `[swap, nip]` | no pipe, lanes `left` and `right` | no pipe, lanes `base` and `step` |

- All pending lanes and the op line MUST have the same disabled level; the step is disabled iff its level is one more than the
  enclosing frame's, as for containers.
- The op line is read as an op line (item 6) with one difference: the literal groups are matched to the op's parameters **after
  the slot parameter**. The op must be a slot op; if it is not, the assembled step has slot keys on an op without slots and
  `validateRecipe` reports `bad-slot` (`not-slot-op`). The parser does not repeat the check.
- A line carrying `@implicit` is an **implicit line**: the parser drops it and adds no step. It checks nothing about it,
  because the compiler writes it again (§5.3). An `@implicit` annotation on any line that is not an op line (a `core:exit` line,
  a comment, a register open line, a container open or close line) is `bad-value`.
- An `ext` parameter is read from an `FL-string` group. The result goes through `validateRecipe` and `canonical` as in item 7, so
  scope and slot errors come out as they do for JSON. The parser still never loads FL and never recurses.

### 6.4 Parser errors

Issues use the codes of §3.7 with `path` = the JSON pointer of the step being built, or `""` for header problems.
Because the text has lines, every parser issue also carries `detail.line` (1-based) and `detail.col`. Additional
checks: a missing header or `;` is `required`; text after `;` is `unknown-field`; an unterminated block, a close
without an open, a mismatched close word or wrong level is `bad-value` with `detail.constraint: "block structure"`; more than
`RECIPE_LIMITS.maxJsonBytes` of text is `limit`. For v1.1: a `core:exit` line with another token before it, a `@pin=` on a register or return line, and a register name
outside the pattern are `bad-value`, with the messages of §6.3; a closer `if` without its leading `dup` is `bad-value` with
`constraint: "block structure"`. For v1.2, the structure errors of the slot lines are each `bad-value` with
`constraint: "block structure"` and `detail.line` (CR237): a lane closed with `] recipe:peek` and then `;`; a lane closed with
`] recipe:peek` and then a `\ #` comment (only a lane or the op line may follow); `] recipe:peek nip` as the first lane; a second
`swap`; three lanes; and a lane at level 0 whose op line is at level 1 (the levels must agree). The parser has the same limits as the validator and MUST NOT recurse
(the container stack is explicit), so nesting depth 8 is also its bound.

### 6.5 Round trip

For every valid pipeline `r` and its catalogue `c`:

> `parseRecipeText(compileRecipe(r, c).text, c)` returns `{ ok: true, recipe }` where `recipe` deep-equals `canonical(r, c)`
> (including key order, compared as `JSON.stringify` text).

and `compileRecipe(canonical(r, c), c).text === compileRecipe(r, c).text`. The text cannot represent: a `name` with a
line break (it is a JSON string, so it can), nothing is lost. Disabled steps, comments, notes, breakpoints, pins, and
`name`/`description`/`catalogue` all survive. Goldens: §12.3. For v1.1, CR125 and CR126 check the text of CR119 and CR120 against their canonical JSON, CR127 the
structure errors of the new lines, and CR128 a reference to an `int` parameter (§12.8). The identity holds with slots and conversions
too, because implicit lines are dropped on the way back: CR236 covers each of the three binary forms, a disabled slot step and a
register inside a lane, CR261 the base-and-step forms, and CR264 the implicit lines (§12.9).

---

## 7. Share URL

Module `packages/recipe/src/share.ts`. It uses `CompressionStream` / `DecompressionStream` (`"deflate-raw"`), available in
browsers, Web Workers and Node 20. Functions: `encodeShare(state, { catalogue? })` and `decodeShare(fragment, { catalogue?, pins? })`,
both async, neither throws (types: `EncodeShareFn`, `DecodeShareFn`).

### 7.1 Format and limits

```ebnf
fragment = [ "#" ] , pair , { "&" , pair } ;
pair     = key , "=" , value ;
key      = "v" | "r" | "i" | "ie" | "n" | "t" | "k" | other ;   (* other: [a-z][a-z0-9]{0,7}, ignored *)
value    = { "A".."Z" | "a".."z" | "0".."9" | "-" | "_" } ;
payload  = method , base64url ;                   (* the value of r, i, n, t and k *)
method   = "0" | "1" ;                            (* 0 = stored, 1 = deflate-raw *)
```

| key | meaning | rules |
|---|---|---|
| `v` | format version | required, MUST be the first pair, value `1` (`SHARE_FORMAT_VERSION`) |
| `r` | pipeline | required; payload of the UTF-8 bytes of `JSON.stringify(normalise(recipe))` (no whitespace) |
| `i` | input | optional; payload of the raw input bytes |
| `ie` | how the UI shows the input | written whenever `i` is; one of `utf8 hex latin1 base64`; default `utf8`; **`ie` without `i` is `malformed`**. A hint only: the bytes are canonical |
| `n` (v1.2) | the name of the main input tab | optional; a payload of the UTF-8 bytes of the name (1 to 120 code points, no C0 or C1 control character); **`n` without `i` is `malformed`**; written only when a step reads the main tab by name |
| `t` (v1.2) | the other tabs | optional; a payload of the **tab bundle** (§7.1, below) |
| `k` (v1.5) | the kept variables that the user chose | optional; a payload of JSON (Appendix F.7) |

A pipeline that reads other tabs (§8.2) needs them in the link, and needs the name of the main tab if a step reads it by name. Both keys are
optional and both are ignored by a v1.1 reader ("other keys are ignored"), which is safe: a pipeline that names a tab is not valid there
(Appendix B.11). The pairs of a link are now at most `v r i ie n t k`, seven, within `maxPairs` (8). Both keys follow the payload rules above: a
method digit, then canonical base64url.

**The tab bundle.** The inflated bytes of `t` are a sequence of entries, with no header and no padding:

```text
entry       = name-length , name , data-length , data
name-length = 2 bytes, big endian   (the length of name in bytes, 1 to 480)
name        = UTF-8
data-length = 4 bytes, big endian
data        = raw bytes (may be empty)
```

The decoder reads entries until the bytes are used up and MUST fail with `malformed` if a length runs past the end, if the name is not
well-formed UTF-8 (`TextDecoder` with `fatal: true`), if a name has fewer than 1 or more than 120 code points or has a control character,
if two names are equal or a name equals `n`, if there are no entries, or if there are more than `SHARE_LIMITS.maxTabs` (16). The inflated size
is limited by `SHARE_LIMITS.maxTabsBytes` (1 048 576, `too-large`), with the same budgeted inflate as the pipeline (§7.3 step 5). The encoder
writes entries in order of first use in the pipeline (the order of `inputNames`, §8.2) and never repeats the main tab.

`base64url` is RFC 4648 §5 **without padding**: characters `A-Za-z0-9-_` only; a length of the form `4n + 1` is invalid; and the
encoding must be **canonical**: the unused low bits of the last character are zero (the last character of a payload of length `4n + 2`
has its low 4 bits zero, of `4n + 3` its low 2 bits zero). A non-zero trailing bit is `bad-base64`, so each byte string has exactly one
accepted spelling.
The encoder picks method `1` only when the deflated payload is strictly shorter than the stored one.

`SHARE_LIMITS`: fragment ≤ 65 536 characters (without `#`); inflated pipeline ≤ 262 144 bytes; inflated input ≤ 1 048 576
bytes; at most 8 pairs; at most 16 other tabs, a tab name of 120 code points, an inflated tab bundle of 1 048 576 bytes. Encoding fails with
`fragment-too-long` / `input-too-large` rather than truncating.

Encoders need not produce identical bytes on different platforms (the deflate stream is implementation-defined);
decoders MUST accept any valid deflate-raw stream. Goldens therefore test *decoding* of fixed fragments and *round trips*,
never the encoder's exact output (§12.5).

The share format version is unchanged: `SHARE_FORMAT_VERSION` is 1 and the `v=2` rejection (`unsupported-version`) is untouched. A pipeline
that uses `register` or `return` is encoded and decoded like any other (§7.3 step 7 validates it), and a v1 reader decodes such a link
to `invalid-recipe` with the issues of the new kinds, and not to a different pipeline (Appendix A.10). A link to a pipeline that uses none of
the v1.2 features is byte-identical to today's. The share dialog says "This pipeline needs Forge 1.2 or later; older versions show an
error." when `recipeUsesV12` is true (Appendix B.12), and names the packs it needs (§8.2).

### 7.2 Encoding

1. Validate the pipeline (§3.7, pins `ignore`); invalid → `invalid-recipe`.
2. If a catalogue is given: `pinRecipe` (op steps and op tests without `hash` get one) and add `secret-in-url` warnings (§7.4).
3. `normalise`, `JSON.stringify`, UTF-8. More than `maxRecipeBytes` → `too-large`.
4. Payload as above. Same for the input (`input-too-large` over the limit).
5. (v1.2) `ShareState` gains `inputName?: string` and `tabs?: readonly { name; bytes }[]`. A `t` key is written **only** for tabs whose names
   `inputNames(recipe)` lists, and an `n` key only when one of those names is the main tab's name and `i` is written. Other tabs are never
   carried: this is a MUST, which keeps a pipeline that v1.1 can open readable by v1.1 and keeps the user's other tabs private. A name that
   `inputNames` lists but that is in neither `state.tabs` nor the main tab is **not** an error: the link opens with a missing tab, which §8.2
   reports. A tab or main name that is not a legal name is `malformed`, more than 16 tabs is `too-large`, and a bundle over `maxTabsBytes`
   is `input-too-large`. The size limits apply to the sum of `i` and the bundle, and `fragment-too-long` to the whole fragment. The tabs are
   in the clear in the link, as the input is (§7.4): the share dialog names each tab and its size and lets the user leave one out.
6. Assemble `v=1&r=<payload>[&i=<payload>&ie=<enc>][&n=<payload>][&t=<payload>]` and check the length.

### 7.3 Decoding

Untrusted input (PLAN §5). Order of checks, cheapest first; the first failure wins:

1. Strip one leading `#`. Longer than `maxFragmentChars` → `fragment-too-long`.
2. Split on `&` (more than `maxPairs` pairs → `malformed`); each pair is `key=value` with exactly one `=`; characters
   outside the value alphabet, an empty key, an **empty value** (`r=`), or a repeated known key → `malformed`.
3. `v` missing or not first → `malformed`; `v` other than `1` → `unsupported-version`. `r` missing → `malformed`.
   `ie` present but not one of the four names, or present without `i` → `malformed`; likewise `n` without `i`. A repeated `n` or `t` is
   `malformed` like any repeated known key. Unknown keys are ignored.
4. Decode each payload (`r`, `i`, `n`, `t`): unknown method digit → `malformed`; invalid or non-canonical base64url → `bad-base64`.
5. Method `1`: inflate with an **output budget** (pipeline, input, name and tab-bundle limits above). Read the stream in chunks, count output,
   and cancel the stream as soon as the budget is exceeded (`too-large`); never allocate more than the budget plus one
   chunk. Any stream error → `bad-compression`; **data after the end of the deflate stream is an error** (`bad-compression`;
   the Compression Streams standard makes the decompressor reject it, and the trailing-byte test of §7.5 pins this down).
   Method `0`: the decoded length must itself be within the budget.
   **Do not deadlock the stream.** A `DecompressionStream` (and a `CompressionStream`) applies back-pressure: if the code
   `await`s `writer.write(...)`/`close()` before it starts reading, a large output fills the internal queue and the write never settles.
   Always start the read loop first (or concurrently, e.g. `Promise.all([write, readAll])`) and never await the write alone.
   The same holds when encoding.
6. The pipeline bytes: strict UTF-8 (`TextDecoder` with `fatal: true`) and `JSON.parse` inside `try`; any failure (including a
   `RangeError` from very deep nesting) → `bad-json`.
7. `validateRecipe(parsed, catalogue, { pins })` (its iterative pre-walk and depth cap, §3.7, make a *balanced* hostile nesting such as
   a 100 000 deep `{"a":{"a":…}}` that did parse a `limit` issue, never a stack overflow): errors → `invalid-recipe` with `issues`. On success the result's
   `recipe` is `normalise(parsed)`: **fresh objects built from a whitelist of keys**, so no property of the parsed
   value (such as `__proto__`) is ever copied through.
8. (v1.2) The tabs are parsed after the pipeline validates, so a bad pipeline is reported first; the failures are those of the bundle rules
   above (`malformed`, `too-large`, `bad-base64`, `bad-compression`). A successful result gains `inputName?: string` and
   `tabs?: readonly { name; bytes }[]`.

**Packs (v1.2).** `decodeShare` takes `packs?: PackIndex` (§8.2). If validation has errors and **every** error is `pack-not-enabled`, the
failure is not `invalid-recipe` but `packs-needed`, and the result carries what the page needs to offer the pack and retry: `ShareError`
gains, for that code only, `recipe` (the decoded, structurally valid pipeline), `packs` (the ids of the packs to enable, in order of first
use) and `input`, `inputEncoding`, `inputName` and `tabs` (what the link carried). The page shows the pack notice ("this pipeline uses the
Relix pack, first-party code on this site"), enables the pack on the owner's say-so, re-initialises the runner with the new pack ids, and
validates again. If some errors are not `pack-not-enabled`, the failure is `invalid-recipe` with all the issues, as before. `ShareErrorCode`
gains `"packs-needed"`, which is source-breaking for code that switches exhaustively and changes no pipeline's meaning.

A successful decode returns warnings (pins, catalogue mismatch, aliases). **A decoded pipeline is data**: decoding never
loads, runs or auto-executes anything. Callers run it with `trust: "untrusted"` (the default, §8.6).

### 7.4 Secrets in links

A `key` parameter may hold secret key material. (`toggle` parameters, the input and fork separators are *not* treated as secret; all of
them, and `key` values, are in the clear in the link and in the text form, which the UI must tell the user, §3.4.) `encodeShare` with a catalogue adds one warning `secret-in-url`
(path of the parameter) for every op step whose `key` parameter is present and differs from its default. The UI is
expected to ask before creating such a link. The input bytes are never inspected.

**Options** (v1.4). The fragment carries `options` inside the pipeline's canonical JSON, with default-valued options left out when `encodeShare` has a catalogue (so a pipeline that sets only defaults has the v1.3 fragment). An option of a pack that is off is `pack-not-enabled`, so `decodeShare` answers `packs-needed` with the pack in `packs` (`packsUsed` lists a pack that only an option names, with no vocabularies and the path `/options/<key>`). Options are not secret and give no `secret-in-url` warning.

**Registers** (v1.1; v1.3). A reference with a path is not a literal either: the link carries `{ "ref", "path" }`, the path is not a secret, and `encodeShare` adds no warning for it. A `key` parameter that a reference supplies has no literal in the pipeline, so `encodeShare` adds no
`secret-in-url` warning for it: its key material comes from the input, which is not inspected. A register is **secret**
when at least one reference to it, in its scope, is the value of a `key` parameter (`registerInfo`, `RegisterInfo.secret`,
computed without running the pipeline). The share dialog then adds one sentence (UI.md §2.3). Display is redacted (§8.4), which
is a safety net for logs and panels and not a secrecy boundary (LANGUAGE §10.14).

### 7.5 Hostile fragments

Every row is a required test (`packages/recipe/test/share.test.ts`); §12.5 gives concrete fragments.

| case | result |
|---|---|
| 70 000 characters | `fragment-too-long` |
| `#r=` (empty value), `#v=1&r=`, `#v=1&r=0e30&ie=hex` (`ie` without `i`) | `malformed` |
| `#v=1&i=0e30` (no `r`) | `malformed` |
| a payload with a non-zero trailing bit (`0e31`: the bytes of `0e30` with a stray low bit set) | `bad-base64` |
| a valid deflate stream followed by one extra byte | `bad-compression` |
| a stored payload that decodes to a 100 000-deep balanced `{"a":{"a":…}}` | `bad-json` or `invalid-recipe` with a `limit` issue (either, never a throw) |
| `v=2&r=…` | `unsupported-version` |
| no `v`, or `v` not first | `malformed` |
| `r` twice; 9 pairs; `ie=ebcdic`; value with `%`, `+`, `=`, space | `malformed` |
| `r=1!!!` (a character outside the alphabet) | `malformed` |
| `r=0A` (one base64 character: length ≡ 1 mod 4) | `bad-base64` |
| `r=2AAAA` (unknown method) | `malformed` |
| a 1 KiB deflate stream that inflates to 100 MiB | `too-large`, and memory stays bounded |
| `r=1` + garbage | `bad-compression` |
| inflated bytes that are not UTF-8, or not JSON, or 200 000 nested `[` | `bad-json` |
| JSON `[]`, `{"forge":2,"steps":[]}`, `{"forge":1,"steps":[{"kind":"op","op":"nope:x"}]}` with a catalogue | `invalid-recipe` with the issues of §3.7 |
| `n` without `i`; a repeated `n` or `t` | `malformed` |
| a `t` bundle with a length past its end, no entries, two equal names, a name equal to `n`, a control character in a name, or 17 entries | `malformed` |
| a `t` bundle that inflates past `maxTabsBytes`; a bundle name that is not UTF-8 | `too-large`; `malformed` |
| a link with `n` and `t` opened by a v1.1 reader | `invalid-recipe` (the issues of the slot keys or `unknown-op`), never a different pipeline; the same keys added to a link v1.1 can open leave it opening as before |
| a pipeline object containing `"__proto__"` as a `params` key | `invalid-recipe` (`bad-value`), and `Object.prototype` is unchanged |

---

## 8. The run API (`@forge/worker`)

Types: `packages/worker/src/types.ts`. Everything in this section is the same code on every host: a `Baker` engine
(the *core*) does the work; the host decides where it runs.

### 8.1 Layers

```
 UI / tests ──► Baker interface ◄── BakerClient (main thread: promises, watchdog) ── WorkerHost ── messages ──┐
        │                                                                                                      ▼
        └──────► in-process Baker (Node tests, hardKill = false)                   worker entry ──► attachBakerCore ──► core
                                                                                    (Web Worker | worker_threads)
```

- **Core** (`createBakerCore(options: BakerCoreOptions)`, `src/core.ts`): implements `Baker` in the current thread. `hardKill` is
  `false`. `options.loadBundle` is **required**.
- **In-process runner** (`createInProcessBaker(options: BakerCoreOptions)`, `src/inprocess.ts`): the core itself, under another name. For
  tests, the CLI and trusted use. Node tests pass `loadBundleNode`.
- **Worker side** (`attachBakerCore(port, core)`, `src/port.ts`): the message loop of §8.4 on a `WorkerPort`.
  Entries: `src/worker-web.ts` (a module Web Worker; it calls `createBakerCore({ loadBundle: loadBundleVite })` with the loader of
  `@forge/ops/vite`) and `src/worker-node.ts` (a `worker_threads` entry; `loadBundleNode` of `@forge/ops/node`). Each is a few lines,
  and the core itself never imports a loader (R24).
- **Client** (`createBakerClient`, `src/client.ts`): implements `Baker` over a `WorkerHost`; `hardKill` is `true`.
  Hosts: `createWebWorkerHost(create)` where `create` returns a `Worker` (`src/host-web.ts`) and `createNodeWorkerHost()` (`src/host-node.ts`, export `@forge/worker/node`).

### 8.2 The `Baker` interface and `BakeResult`

```ts
interface Baker {
  readonly hardKill: boolean;
  init(init?: BakerInit): Promise<InitInfo>;
  bake(recipe: unknown, input: Uint8Array, options?: BakeOptions): Promise<BakeResult>;
  step(): Promise<void>;       // while paused: run to the start of the next step
  continue(): Promise<void>;   // while paused: run to the next breakpoint or the end
  cancel(): Promise<void>;
  dispose(): Promise<void>;
}
```

**`init(init?)`** — `BakerInit { vocabs?: string[] | "all" (default "all"); units?: {name, source}[] }`. Calls the injected
`loadBundle` (S2: `BakerCoreOptions.loadBundle` is **required**; `worker-web.ts` injects `loadBundleVite`, `worker-node.ts` and Node
tests inject `loadBundleNode`, tests may wrap either to add a fixture vocabulary) for `vocabs` **plus `recipe`** (the runner always adds it,
and with it `regex` and `base64`), `assembleRuntime` with the user `units` (untrusted; they cannot define into bundled or internal
vocabularies, §2.5), creates the `bake` vocabulary, builds the catalogue (`buildCatalogue` with `bundleVocabs` = the bundle's)
and keeps it for validation, compilation and the hard-kill check. Returns `InitInfo { protocol: 2, catalogueVersion, vocabs, packs }`
where `vocabs` is the **full set loaded** (the requested ones, `recipe`, and every dependency) and `packs` the packs whose worker entry
was loaded (empty for a runner without packs). `BakerInit` also takes `packs?: readonly string[]`, the enabled pack ids closed under
`requires`; the worker refuses an id it does not know and a list that is not closed with `E_PROTOCOL` (the pack side is PACKS.md §4.2).
Rejects (the only rejecting call) with an `Error` whose `message` is the `ForgeError` text if a vocabulary fails
to assemble. May be called again to reload. If the build-time `dist/catalogue.json` and the runtime's catalogue have
different `version`s the caller can tell by comparing `catalogueVersion`.

**`bake(recipe, input, options?)`** — never rejects for pipeline, language or limit errors. One run at a time: if one is
active, `bake` first cancels it (it ends `E_ABORTED`) and waits for it to finish. Steps:

1. Not initialised → result with `E_NOT_READY`.
2. `validateRecipe(recipe, catalogue, { pins })`. Errors → `E_RECIPE_INVALID` with `issues`. Warnings are kept in `warnings`, **except
   `catalogue-mismatch`, which the runner drops** (§3.1).
3. If `trust` is `"untrusted"`, the pipeline needs a hard kill (§4.1) and `!hardKill` → `E_UNSAFE_HOST` (detail `{ reason: "regex" }`). `recipeNeedsHardKill` recurses into the children of `register` steps and into the lanes of slot steps, and counts the words that the
compiler would insert (§5.3), so a pipeline that ends in a relation needs a hard kill when `relix:run` does although no step of it is
`relix:run`; a `return` needs nothing.
3a. (v1.2) The **early tab check** (below) fails a run that names a tab it does not have, before any step runs.
4. `compileRecipe` → text, `lines`. A compile failure after a successful validation is `E_INTERNAL`.
5. `runtime.load(text, { unit: "recipe", scope: { current: "bake", using: [] } })`; `resolveStepIps(word, lines, entry.code.positions)`, by line membership (§5.5)
   with `word` = `bake:main`.
6. Run `runtime.call(word, [bytes(input)], runOptions)` where `runOptions` has: the effective limits (§8.6), `signal`, `abortFlag` (when
   given), `breakpoints` (§5.6), and the `onStep` hook. `trace` is off.
7. Map the `RunResult` (below) and return.

`BakeResult` (`ok` discriminates):

| field | meaning |
|---|---|
| `id` | the run's id |
| `ok: true`, `output: OutputValue` | the single value left on the stack, rendered (§8.3) |
| `ok: false`, `error: BakeError`, `partial?` | the failure; `partial` is the top of the stack at the failure, rendered, if any |
| `steps: StepReport[]` | `{ path, ms, runs, out?, implicit? }` for every step that started (also on failure; steps still open at the end are closed at the failure time). `out` and `implicit` are v1.2, below |
| `coercions: BakeCoercion[]` | the data-input conversions of op steps: see below |
| `coercionsTruncated: boolean` | true if the VM's coercion record was cut at `maxTraceEntries` |
| `warnings: RecipeIssue[]` | warnings of validation |
| `stats` | `elapsedMs` (whole call including validation and compile), `vmSteps`, `effects` |

`BakeError`: `code` (`ErrorCode` or the four of R17), `message`, `path` (the step, §5.7; `null` when none applies),
`word`, `detail` (the `ForgeError`'s `toJSON().detail`: JSON-safe, values already rendered as text and **secrets redacted**),
`issues?` (for `E_RECIPE_INVALID`), `terminated?`. The stack snapshot of the `ForgeError` is **not** forwarded.

v1.1 adds to `BakeError.detail` the key `register` (the name), when `detail.param` names a parameter that the failing step
supplies by reference (§3.4). A value is never added. Values in `detail` are rendered by `ForgeError.toJSON`, which cuts a
value to 80 code points (`reprShort`), so a large register value reaches the client cut, and redacted if it is a secret.
The steps still open at a `return` are closed at the end time, as at a failure, and the final `progress` event of a
successful run has `done` equal to `total` (CR138).

**Named inputs** (v1.2). `Baker.bake(recipe, input, options)` keeps its signature, and `input` is still the data that enters step 0. Two ops read an
input tab by name, and both are **sources** (their data input is `any`, so a catalogue op has one, and they ignore what is above them):

| op | vocabulary | header | what it returns |
|---|---|---|---|
| `input:tab` | `input`, **core** | `( any tab:str -- bytes )` | the raw bytes of the tab, as the page holds them |
| `relix:input` | `relix`, the Relix pack | `( any tab:str format:choice{csv\|tsv\|json\|ndjson}=csv header:bool=true -- ext{relation} )` | the tab parsed by the core table parsers and lifted to a relation named after the tab |

`input:tab` is the route for **byte steps first** (a Base64 tab, a compressed tab, a tab in another charset): `input:tab`, then the byte steps,
then Parse CSV. `relix:input` is the route for a tab that is already CSV, TSV, JSON or NDJSON: it reads and parses the tab itself, so no Parse CSV
follows it. A Parse CSV after `relix:input` is valid statically (the validator tracks no types) and fails with `E_TYPE` at the Parse CSV step,
because its input is a relation, not bytes (CR263). `relix:input` is FL over `input:tab`, so there is one reader of tabs and one place that meters it.
The format needs three things of both: the data input accepts **any** value; `tab` is matched against the names of the run's inputs **exactly**
(case-sensitive, no trimming, no Unicode normalisation); and `tab` may be a literal or a `{ "ref": … }`. The constants `NAMED_INPUT_OPS`
(`["input:tab", "relix:input"]`) and `NAMED_INPUT_PARAM` (`"tab"`) are in `@forge/recipe`, used by name as `recipe:peek` and `RECUR_OP` are; a pack op that is
named there is `unknown-op` when its pack is off, as any pack op is, and `input:tab` is core and never is.

(v1.4) `BakeOptions` gains `options?: Readonly<Record<string, string | number | boolean>>`: the pipeline options of the run, keys `<pack-id>.<name>`. The pipeline's own `options` (§3.1) are applied first and these override them key by key; the union becomes `RunOptions.options`, so `ctx.option(key)` in a primitive sees it, in Node and in a Worker (it is a member of `SerialBakeOptions`, and the message guard checks its shape). Appendix E.6.

`BakeOptions` gains `inputs?: readonly BakeInput[]`, with `BakeInput { name: string; bytes: Uint8Array }`: the set of all named tabs. The main input is **not**
named implicitly: a host that wants `input:tab` or `relix:input` to read the active tab passes it in `inputs` as well, under its name, which keeps the call
free of a hidden rule (the web app passes every tab that `inputNames` lists, by name, and reruns when one of them changes). The rules are checked by the
client before the message is sent and by the worker on receipt:

| rule | value |
|---|---|
| names | 1 to 120 code points, well-formed UTF-16, no C0 or C1 control character |
| uniqueness | exact; two entries with the same name are an error |
| count | at most `BAKE_INPUT_LIMITS.maxInputs` (32) |
| size | the total of all inputs and the main input is at most `limits.maxTotalBytes` of the effective limits (§8.6) |

A violation gives a result with `ok: false`, `error.code: "E_PROTOCOL"`, `path: null` and `detail.reason` (`"input-name"`, `"input-duplicate"`,
`"input-count"` or `"input-size"`), with `detail.name` for the first three. It is a bad request, not a pipeline error, and no step runs. No new `BakeErrorCode` exists.
The runner core installs the inputs for the duration of a run, keyed by the run's abort signal, as it installs the Detect host (§8.9), so that nothing is global; the
primitive of `input:tab` asks that host, and each read is metered as a new value. A runtime with no host, or a run with no `inputs`, finds no tabs. Nested runs of
`magic:magic` get no inputs.

*Missing tab.* A pipeline may name a tab that is not there (a shared pipeline, a renamed tab, a closed tab). Three layers: (1) `inputNames(recipe)`, pure and catalogue-free,
returns the literal tab names of the enabled `input:tab` and `relix:input` steps, with their paths, `{ name, path }[]`, in document order; a `{ "ref": … }` tab is not
listed. The editor uses it to flag a step before running and the share dialog to list the tabs that a link must carry. (2) **The early check**: after validation and before
compile, the runner checks every name that `inputNames` returns against `inputs`, and the first missing one in document order fails the run before any step runs
(`steps` is empty), with the error of layer 3 at that step's path (`BakerCoreOptions.earlyInputCheck`, default true, is a test hook). (3) **The run-time error**:

```text
E_PARAM_INVALID path=/steps/0 word=input:tab detail.param=tab detail.reason=no-such-input
                detail.tab=customers.csv detail.tabs=["orders.b64"]
```

The `word` is `input:tab` for both ops, because `relix:input` calls it. `detail.tabs` lists the available names, at most 20, each cut to 80 code points. If `tab` is supplied by a
register, `detail.register` is also set (§3.4). The page turns the error into "This pipeline reads the tab "customers.csv". There is no such tab. Add one with that name, or
change the step." (CR243).

**The per-step schema** (v1.2). The editor's live check and column buttons need the schema of the data at a step, and the result carries it:

```ts
interface SchemaColumn { readonly name: string; readonly type: string }
interface StepOutputInfo {
  readonly tag: string;                       // the FL tag of the value the step left: bytes, str, int, num, bool, list, record, ext, other
  readonly kind?: string;                     // the ext kind, when tag is "ext"
  readonly schema?: readonly SchemaColumn[];  // present when the kind provides one
  readonly schemaTruncated?: true;            // more than maxSchemaColumns columns
}
// StepReport: { path, ms, runs, out?: StepOutputInfo, implicit?: readonly { op, from, to }[] }
```

`out` is filled at the end of a step (an `ends` event of the step map, §5.6) from the top of the stack, which `StepEvent.stack` already exposes. `tag` is free; `kind` and `schema` come
from the kind's optional `schema(value)` function, which must be O(1) or cached like `sizeOf`. Where a kind has none, the runner falls back to a `view` of no rows that names its columns
(this is how the `table` kind gives its schema). A step that runs many times (a `fork` child) reports the output of its **last** run. A step that never started has no entry, a step that
failed has an entry with no `out`, and a disabled step has none. At most `RENDER_LIMITS.maxSchemaColumns` (256) columns are kept, names cut to 120 code points; beyond that `schemaTruncated` is true
(CR245). While paused, the `paused` event gains an optional `dataInfo: StepOutputInfo` for the value that is about to enter the step (CR246). `StepReport.implicit` lists the conversions of §5.3 that ran for the step,
read from `StepLine.implicit`, so the trace shows `relation -> table` (CR266).

`@forge/recipe` exports a pure helper, `dataSourcePath(recipe, path)`, which returns the path of the step whose output enters `path`, or `null` when it is the run's input: the nearest earlier
enabled step of the same list that is not a `comment` or a `register` (a register leaves the data unchanged, so the step before it counts); for the first such step of a list, the data that entered the
list's container (for a slot lane, the data entering the slot step; for an `if` branch, the data entering the `if`; for a `fork`, `subsection`, `repeat` or `register` child, the data entering that step),
so the helper recurses upward. For a binary step's two inputs, the left or piped input is `dataSourcePath` of the step, and the lane's value is the `out` of the **last** enabled step of the lane.
Schemas are known up to the first failure: a step after it has none, and the field says so.

**Pack ops** (v1.2). A pipeline names a pack op by its **qualified name**, `vocab:word`, like any op. There is **no `pack` field** in the pipeline and no list of packs in its header (R34): the
vocabulary already identifies the pack, a header list could disagree with the steps, and a field that records the build's state ages badly (`recipe.catalogue` shows that). The page learns which
pack owns a vocabulary from the build-time manifest. The validator is pure and takes it as an option:

```ts
interface PackIndex {
  /** vocabulary name -> id of the pack that owns it, for every pack this build knows */
  readonly vocabs: ReadonlyMap<string, string>;
  /** ids of the packs whose vocabularies are in the catalogue being used */
  readonly enabled: ReadonlySet<string>;
}
// ValidateOptions and DecodeShareOptions: …, packs?: PackIndex
```

With `packs`, an op not in the catalogue whose vocabulary is in `packs.vocabs` for a pack not in `packs.enabled` is `pack-not-enabled` (§3.7), so that the page can offer to enable the
pack (CR226). Two pure, catalogue-free helpers: `opVocabs(recipe) → ReadonlySet<string>`, the vocabulary of every op step and op test, enabled or not, in lanes included (the page uses it to load the
dependency closure instead of every vocabulary); and `packsUsed(recipe, index) → readonly { pack, vocabs, paths, enabled }[]`, the packs that the pipeline's ops belong to, with whether each is
enabled (the `paths` name the step, or `<if step>/test` for an `if` test). A link whose only errors are `pack-not-enabled` is `packs-needed` (§7.3, CR228). A pack's vectors are `packs/<name>/vocab/*.test.json` (§9.3).

**Coercions.** `RunResult.coercions` is filtered to entries with `slot === 0` whose `word` is the `op` of an enabled op step
of this pipeline; each becomes `{ path, op, from, to }`. **The path comes from VM step ordering**: the hook (§5.6) appends `(event.step, innermost open
step path)` to a *step log* every time a step starts or ends, and a coercion with VM step `n` belongs to the log entry with the greatest
`step <= n`, so repeated uses of the same op in different steps, or in a fork, are attributed exactly. The step log is bounded by
`limits.maxTraceEntries`; once full, later coercions get `path: null`. The VM's own coercion record is also bounded by
`maxTraceEntries` (LANGUAGE §4.1), and `coercionsTruncated` reports that. Parameter coercions and coercions inside ops' own bodies
are dropped, so `{ "value": "x", "enc": "utf8" }` parameters never show as noise.

### 8.3 Rendering values

`renderValue(value: Value): OutputValue` (`src/render.ts`), bounded by `RENDER_LIMITS`:

| tag | `OutputValue` |
|---|---|
| `bytes` | `{ kind: "bytes", bytes: <copy>, text }` where `text` is the strict UTF-8 decoding or `null` (not UTF-8, or longer than `maxTextBytes`) |
| `str` | `{ kind: "str", text }` |
| `int` | `{ kind: "int", text }` decimal, exact for bigints |
| `num` | `{ kind: "num", value }` (non-finite values do not occur in FL) |
| `bool` | `{ kind: "bool", value }` |
| `list` | `{ kind: "list", items: first 1000 rendered, total }` |
| `record` | `{ kind: "record", entries: first 1000 in insertion order, total }` |
| `quot`, `file`, anything deeper than `maxDepth` | `{ kind: "other", tag, repr }`, repr cut to 200 characters |

The bytes are copied into a buffer the result owns exclusively, so the worker can transfer it (§8.4). A `secret` value renders as
`other` with repr `<redacted>`.

### 8.4 Messages

Structured clone only; no functions, no class instances. Types: `ClientMessage`, `WorkerMessage`.

Client → worker:

| message | fields | meaning |
|---|---|---|
| `init` | `reqId`, `protocol: 2`, `init: BakerInit` | create/replace the core's runtime |
| `bake` | `id`, `recipe`, `input: ArrayBuffer` (**transferred**), `inputs?: { name: string; data: ArrayBuffer }[]` (**transferred**, v1.2), `options: SerialBakeOptions`, `abort?: SharedArrayBuffer` | start a run |
| `step`, `continue`, `cancel` | `id` | control the run with this `id` |
| `dispose` | | release the runtime; the worker may exit |

Worker → client:

| message | fields | meaning |
|---|---|---|
| `ready` | `reqId`, `info: InitInfo` | init done |
| `init-error` | `reqId`, `error: BakeError` | init failed |
| `event` | `id`, `event: BakeEvent` | `progress`, `paused`, `resumed` |
| `result` | `id`, `result: BakeResult` | the run ended; output (and `partial`) bytes buffers are in the transfer list |
| `fatal` | `message` | the worker cannot continue |

Rules:

- **Ids.** The client allocates `reqId` and run `id` as increasing integers. The worker ignores `step`/`continue`/`cancel`
  for an `id` that is not the active one, and discards nothing silently that matters: a `bake` whose `id` is not larger than the
  last one gets a `result` with `E_PROTOCOL`.
- **Validation.** The worker validates every message shape (`protocol.ts`); a malformed message yields `fatal` and the
  client treats the worker as failed. `protocol` mismatch → `init-error` with `E_PROTOCOL`.
- **Single flight.** A `bake` message while a run is active cancels it, waits until its `result` has been posted, then
  starts the new one. Messages are handled in order.
- **Protocol 2** (v1.2). `PROTOCOL_VERSION` is **2**, and `InitInfo.protocol` and `init.protocol` are typed by it. The v1.1 worker refuses a `bake` message with an `inputs` key and answers `fatal` (observed), so a page and a
  worker from different builds (a cached worker chunk after an update) would fail on the first run with that message. With `protocol: 2` the same mismatch fails at `init` with `E_PROTOCOL`, which the page already
  shows; a `protocol: 1` client is refused at `init`. (v1.1 kept `1` because its change was an optional field of a worker message that an old client could ignore; this one is a request field that an old worker rejects.)
  The same bump covers the pack ids of `init` and `BakeOptions.deny` (PACKS.md §4.2 and §6.5). `SerialBakeOptions` omits `inputs`, which travels as `bake.inputs`; the message guard has an `onlyKeys` list and a shape guard for it.
- **Transfers.** The client copies the caller's `Uint8Array` (and each named input's) into a fresh `ArrayBuffer` (so the caller keeps its data) and
  transfers that. The worker collects every `ArrayBuffer` of bytes outputs for the transfer list. `SharedArrayBuffer`s
  are shared, not transferred.
- **Events.** `progress` is sent at most once per `PROGRESS_INTERVAL_MS` (50 ms) per run, plus a final one before
  `result`; it carries the latest started `path`, `done`/`total` top-level steps, `vmSteps`, `elapsedMs`. `paused`
  is sent at every pause (`reason`: `start` for `startPaused`, `breakpoint`, or `step`) with `data` the value about to enter the step; `resumed` when the
  run continues. Events are only sent for the active run. `paused` also gains the optional `dataInfo` (§8.2), which a client may ignore.

- **Registers** (v1.1). `paused` gains one optional field, `registers`, listing the registers that have a value at the step
  about to start, outermost first. It is omitted when the list is empty. `path` is the defining `register` step, and `value`
  is the value rendered as in §8.3, or `{ kind: "other", tag, repr: "<redacted>" }` for a secret register (§7.4). The
  values come from `StepEvent.frames()`, which is built only at a pause, so a run that never pauses pays nothing. The
  protocol stays `1` (Q15 of RECIPES-1.1.md): a client that ignores the field loses nothing, and the worker's message check
  accepts it. `BakeResult` gains no field, so the final values of registers are not reported (Q14 of RECIPES-1.1.md).

```ts
interface RegisterView { readonly name: string; readonly path: string; readonly value: OutputValue }
// BakeEvent "paused": … , registers?: readonly RegisterView[]
```

### 8.5 Cancellation, the watchdog, termination

**Layers, cheapest first:**

1. **Message.** `cancel(id)` makes the worker call `abort()` on the run's `AbortController`; the VM sees `signal.aborted`
   within one yield interval (≤ 131 072 steps, LANGUAGE §10.7).
2. **Shared flag.** When the page is `crossOriginIsolated` (`typeof SharedArrayBuffer !== "undefined" && globalThis.crossOriginIsolated`)
   and `sharedAbort` is not disabled, the client allocates a **new `SharedArrayBuffer(4)` per run**, sends it in `bake.abort`
   and sets `Atomics.store(new Int32Array(sab), 0, 1)` on `cancel()`. The worker passes the `Int32Array` as
   `RunOptions.abortFlag`, which the VM polls every 1024 steps, so a tight FL loop stops in microseconds even if the worker's
   message queue is busy. A new buffer per run means a late flag can never cancel the next run.
3. **Watchdog (hard kill).** A synchronous primitive (a long regex, a hash) can be stopped by neither. The **client** runs two timers:
   - **cancel timer**: started by `cancel()`; fires after `cancelGraceMs` (default 1000) if no `result` arrived;
   - **deadline timer**: started with the run; fires `deadlineGraceMs` (default 1000) after the run's time limit (`limits.maxMillis`,
     §8.6) if no `result` arrived. During a debug pause (§8.8) the timer is stopped and its remaining time is restored on resume,
     so a paused run never times out.

   When a timer fires the client calls `host.terminate()` and **synthesises** the result for the active run:
   `ok: false`, `error.code` `E_ABORTED` (cancel timer) or `E_LIMIT_TIME` (deadline timer), `terminated: true`, `path` = the
   last `progress` path (the step that was running), empty `steps` and `coercions`, `stats.elapsedMs` measured by the client.
   Then it creates a fresh host (`HostFactory`) and re-sends the last `init`, lazily on the next call. The next `bake` waits for
   `ready`.
4. **Worker failure.** An `onError`, an unexpected exit or a `fatal` message fails the active run with `E_INTERNAL`
   (`terminated: true`) and recreates the host the same way.

`cancel()` resolves when the active run has produced its result (real or synthesised); with no active run it resolves
immediately. `dispose()` cancels, sends `dispose` and terminates.

The in-process runner implements layers 1 and 2 only (an `AbortController`, no shared flag), which is why it reports `hardKill: false`.

### 8.6 Limits and trust

- **One merge function.** `effectiveLimits(trust, limits?) → Limits` in `packages/worker/src/limits.ts` is the only place limits are merged;
  the core uses it for the VM and the client uses it (its `maxMillis`) for the deadline timer.
- `trust: "untrusted"` (default): effective limits = `DEFAULT_LIMITS` ⊕ `UNTRUSTED_LIMITS` ⊕ the caller's `limits`, where for each field the
  **smaller** of the second and third wins (a caller can only tighten). `UNTRUSTED_LIMITS` (in `types.ts`): `maxSteps` 5 000 000,
  `maxDataDepth` 10 000, `maxValueBytes` 16 MiB, `maxTotalBytes` 256 MiB, `maxIntBits` 16 384, `maxMillis` 10 000.
  An untrusted run of a pipeline that needs a hard kill requires `hardKill` (§4.1).
- `trust: "trusted"`: `DEFAULT_LIMITS` ⊕ the caller's `limits`, any direction. For tests, the CLI and the user's own console.
- Always: the pipeline limits of §3.8 (the validator), the share limits of §7.1, the regex limits of §4.1, `maxSourceChars` on the compiled
  text (the validator's JSON cap keeps compiled text far below it), and the FL capability model (PLAN §5): a pipeline can only
  call the catalogue's ops, and `PRIMITIVE` is unavailable to untrusted code.
- `maxOutputBytes` bounds `.` output and is irrelevant to pipelines (they print nothing).
- **Limits charged to the run by `magic:magic`** (WP 6.33). The Detect search runs inside the run, on a runner of the core's own (a second runtime with the same vocabularies, made on the first use and rebuilt by `init`: a runner runs one run at a time, and a new `bake` cancels the active one, so the search cannot use the runner that runs the run) behind a metering wrapper, and what it uses is charged to the enclosing run:
  - **steps.** Every nested run is limited to what is left of the run's `maxSteps`: the VM steps the run had used at the latest step of the pipeline (the core sees each step through the breakpoint hook; the steps of an operation in progress are not visible), less everything that earlier searches of this run were charged. The VM steps of every nested run (at least 1) are added to that charge. When the budget is used up the search is cancelled and the operation fails with `E_LIMIT_STEPS`. The charge is added to `stats.vmSteps` of the result, so it shows what the run cost. A run of this operation at the untrusted default (5 000 000 steps) has room for the search of the layered inputs of 6.29 (about 180 000 steps).
  - **bytes.** The input and the output of every nested run count towards what is left of `maxTotalBytes` (the output of a `str` as its length). The host cannot see what the rest of the run has allocated, so this bounds the search's own allocation; when it is used up the search is cancelled and the operation fails with `E_LIMIT_TOTAL`. Each nested run also keeps the per-run limits of §8.9 (never above what is left of the run's).
  - **time.** The search's `deadlineMs` is the smaller of the engine's default (10 000) and what is left of the run's `maxMillis`, less a reserve of 200 ms (at least 1 ms), so that the operation can usually report what it found before the run's own deadline would fire. A search that runs out of time returns the candidates it has (§8.9, `stopped: "deadline"`); a run whose own deadline fires first fails with `E_LIMIT_TIME`, as for any operation (the VM waits for an async primitive against the deadline, and a synchronous primitive is for the watchdog, §8.5). A candidate's own run is also cut at the time left.
  - **cancellation.** The run's abort signal cancels the search: the search stops after the run in progress and the nested runner's active run is cancelled. The operation fails with `E_ABORTED`; cancelling the run needs no other path. A hard kill (§8.5) ends the worker, nested runner included, so a hostile operation that spins inside the search ends the whole enclosing run, not only that candidate (in a search of the button, §8.9, the watchdog kills the worker of the search and quarantines the operation).
  - **hard kill.** The nested runner has the `hardKill` flag of the core that made it, so inside a worker the crib and the operations that `needsHardKill` are searched.

### 8.7 The main-thread client

```ts
import WebWorker from "@forge/worker/worker-web?worker";   // Vite's worker import: always `?worker`, never `?worker&inline`
                                                           // (inline workers are blob: URLs, which `worker-src 'self'` forbids)
const baker = createBakerClient({
  host: () => createWebWorkerHost(() => new WebWorker()),
  cancelGraceMs: 1000, deadlineGraceMs: 1000, sharedAbort: true,
});
await baker.init({ vocabs: "all" });
const result = await baker.bake(recipe, inputBytes, {
  trust: "untrusted",
  onEvent: (e) => { if (e.type === "progress") highlight(e.path); },
});
await baker.cancel();   // for example when the user types again
```

`createBakerClient(options)` returns a `BakerClient` (a `Baker` with `hardKill: true`). The Phase 3 auto-run controller
simply calls `bake` on every debounced change: the previous run is cancelled by the runner. `bake` before `init`
resolves with `E_NOT_READY`; `init` on a client whose worker is being restarted waits for the restart.

### 8.8 Debugging: breakpoints and stepping

`bake(…, { debug: {} })` honours `breakpoint: true` on enabled steps; `debug: { startPaused: true }` also pauses before the first
step (that pause has `reason: "start"`). Without `debug`, breakpoints are ignored (they are only recorded in the compiled text).

At a pause the core emits `{ type: "paused", id, path, reason, data }` and awaits. `step()` resumes and pauses again at the **next
step start** in execution order (a container's first child counts; so does the next sibling); `continue()` resumes until the next
breakpoint. `cancel()` ends the run with `E_ABORTED`. `data` is the rendered top of the stack, the value that step is about to
receive. Reaching the end ends the run normally. `step`/`continue` when not paused are ignored.

The VM does not charge the time spent awaiting an `onStep` hook to its wall-clock deadline (`vm.ts` extends the deadline by the pause), so
nothing special is done for `maxMillis`. Only the **client's** deadline timer must stop while paused (§8.5), because it runs outside the VM.

**Registers and return** (v1.1). `step()` after a `register` start goes to the register's first child. A pause inside the
children of a register shows the registers defined before that register (`paused.registers`, §8.4). A `return` is a step:
with `breakpoint: true` the run pauses before its `core:exit`, with `data` the value about to become the output, and
`step()` after it ends the run, because no step follows.

### 8.9 The Detect engine (`@forge/worker/magic`)

WP 6.29. `magic(input, options)` searches for pipelines that make the input more interesting. It is a separate subpath export, so the page loads it
only when Detect is used; it adds nothing to the main entry, and it changes no existing export, type or message.

**Design: the engine never runs an operation, a `Baker` does.** Every candidate is a one-step run (`{ forge: 1, steps: [ { kind: "op", op } ] }`)
of the data at that node, with `trust: "untrusted"`, `pins: "ignore"` and these limits, each of which a caller can only lower: `maxSteps` 1 000 000,
`maxMillis` 1000 (and never more than the time left until the search's deadline), `maxValueBytes` 4 MiB, `maxTotalBytes` 16 MiB. So the
untrusted-code limits, the watchdog and the hard kill of §8.5 apply unchanged. A run that is killed or hits a time, step or size limit puts its
operation in `quarantined`: it is not tried again in that search, so a hostile operation costs at most one watchdog grace. The engine needs only the
`Baker` interface, so both consumers use it as it is:

- **6.30 (the button).** Pass the page's `BakerClient` (a worker with `hardKill`), the catalogue and the checks document, and an `AbortController`'s
  signal for Cancel. `signal` aborts at once: the run in progress is cancelled (`baker.cancel()`, then the watchdog), the search returns what it has
  with `stopped: "aborted"`. `onProgress` reports `{ tried, candidates, depth, elapsedMs }` for the running state. One run runs at a time on a runner,
  so the search holds the runner; use a runner of its own, not the one the editor runs with.
- **6.33 (`magic:magic`).** The op passes a runner that runs inside the enclosing run (a nested runner of the core's own, behind a metering wrapper),
  `deadlineMs` (the smaller of its own and what is left of the run's, less a reserve), and a signal that the run's signal aborts. The nested steps and
  bytes are charged to the run by the wrapper (§8.6): no change to the engine was needed, since all limits are arguments and every operation is a run
  of the `Baker` it is given. The host that carries the engine to the operation is in §4.4 (`packages/worker/src/magic/host.ts`; the engine is loaded by a
  dynamic `import`, so the main entry of the worker stays free of it).

**Operations tried.** From the catalogue: input and output `bytes` or `str`, no required parameter (so every operation runs on its defaults), no
effect label (`+random`, `+time`, `+async` are left out), and not `needsHardKill` unless the runner has `hardKill`. At a node the operation is tried
when its input checks pass on the data (§2, `evaluateChecks`), or it has none; an operation with a `str` input needs valid UTF-8. `unknown` is not a
pass. An operation counts as having **evidence** when one of its input checks is a `magic-bytes`, `regex` or `charset` test (and it declares no
`magic-bytes` or `regex` output check: it would be a producer of a format, like `pem:from-hex`). Only an operation with evidence can raise a score
by itself; without a crib, the others (hashes, encoders, compressors, ROT13) are not run at all, because they could not score. With a crib they run
after the ones with evidence.

**Search.** Depth first, breadth limited. At a node every applicable operation runs once, in a fixed order (evidence first, then qualified name in
code-point order). Outputs are pruned if empty, equal to an earlier output of the search (the input included; compared by length and two 32-bit
hashes), or not improving. The kept children are sorted (score descending, then qualified names) and the best `branching` are returned as candidates
(when worth returning) and expanded in that order. Nothing is ordered by time, so the same input gives the same candidates in the same order; only
the point where a deadline cuts the search depends on the clock.

**Options (defaults and hard maxima).** A larger value is clamped to the maximum.

| Option | Default | Maximum | |
|---|---|---|---|
| `depth` | 3 | 6 | operations in a candidate |
| `branching` | 8 | 64 | children kept and expanded per node |
| `maxTried` | 400 | 10 000 | operation runs in the whole search (the crib runs are not counted) |
| `deadlineMs` | 10 000 | 120 000 | wall clock; a run in progress is cut at the deadline, so the call returns within about one watchdog grace after it |
| `results` | 5 | 50 | candidates returned |
| `crib` | none | 1024 chars | a regex (the §4 dialect) the wanted output matches; the runner must have `hardKill` |
| `cribFlags` | `""` | `[ims]*` | |

`magic` rejects (it does not return an empty answer) for an uninitialised runner, a crib on a runner without `hardKill`, or a crib over 1024
characters. The crib is tested by running `regex:test` over the output, never on the calling thread, since a regex can be slow; only outputs that
are valid UTF-8 are tested.

**Result.** `candidates` (best first: score, then fewer steps, then names), each `{ recipe, ops, depth, score, reasons, output, outputLength }`
(`recipe` is a `Recipe`, ready for `setRecipe`; `output` is the first 4096 bytes), `stopped` (`done`, `deadline`, `max-tried`, `aborted`), `stats`
and `quarantined`.

**Scoring** (one place: `packages/worker/src/magic/score.ts`, `MAGIC_WEIGHTS`). The score of an output is the sum of

| Term | Weight | When |
|---|---|---|
| `utf8` | 0.15 | the whole output is strictly valid UTF-8 |
| `printable` | 0.20 x share | printable share of the first 4 KiB, when valid UTF-8 |
| `plainText` | 0.10 | identified (6.23a) as UTF-8 or ASCII text |
| `decoded` | 0.10 | the parent was identified as something other than text or noise (PEM, Base64, hex, gzip, ...), the output is not the same kind, and it is readable text (valid UTF-8, 90% printable) or a recognised kind |
| `entropyDrop` | 0.15 x min(1, d / 3) | d bits per byte below the entropy of the search input |
| `identified` | 0.25 x certainty | a Detect File Type match, PEM, JSON or XML (high 1, medium 0.6, low 0.2) |
| `outputChecks` | minus 0.15 x (1 - share) | the operation's output checks that do not hold (`scoreChecks`) |
| `crib` | 0.50 | the output matches the crib |

Every term but `crib` is credited only to an operation with evidence; an operation without evidence is scored as its parent plus the crib.
The search input itself is scored by `utf8`, `printable` and `plainText` only. The score is at most 1.35. Rules: an output is **kept**
when its score is at least the parent's plus 0.05, or it matches the crib, or an operation with evidence made certain-enough data of a recognised kind
the parent was not, or it took a parent apart (`decoded`); a kept output is **returned** when it beats the search input's score by 0.08 or matches
one of those rules. These are the plan's defaults (PLAN.md §9, decision 12) and the owner may change them.

**Known limits.** Nothing here knows a language, so text that merely looks like text cannot be told from the right text: ROT13 inside Base64 is
found only with a crib, and an operation that expects hex and happens to print text (an OID or ASN.1 dump of the bytes) can score like the real
decoding. Letter-frequency scoring is the optional follow-up of WP 6.31. A ZIP is found by its signature behind its encoding; `zip:unzip` and
`filetype:extract` (a `list` output) and `zip:entry` (a required name) are outside "operations on their defaults with a bytes or str output".

---

## 9. Op test vectors

### 9.1 Files

`packages/ops/vocab/<vocab>.test.json` holds the vectors of one vocabulary: a JSON array (schema below). The file name
matches `.fth`/`prims`, so adding a vocabulary adds its vectors beside it, and a vocabulary without a `.test.json` is a
test failure once it has an op.

```json
{
  "$schema": "https://json-schema.org/draft/2020-12/schema",
  "$id": "urn:forge:schema:op-vectors:1",
  "title": "Forge operation test vectors, one file per vocabulary",
  "type": "array",
  "items": {
    "oneOf": [
      {
        "$ref": "#/$defs/vector"
      },
      {
        "$ref": "#/$defs/checkPair"
      }
    ]
  },
  "$defs": {
    "encoded": {
      "type": "object",
      "properties": {
        "value": {
          "type": "string"
        },
        "enc": {
          "enum": [
            "utf8",
            "hex",
            "latin1",
            "base64"
          ]
        }
      },
      "required": [
        "value",
        "enc"
      ],
      "additionalProperties": false
    },
    "opSteps": {
      "type": "array",
      "maxItems": 8,
      "items": {
        "allOf": [
          {
            "$ref": "urn:forge:schema:recipe:1#/$defs/opStep"
          }
        ],
        "not": {
          "type": "object",
          "properties": {
            "disabled": true
          },
          "required": [
            "disabled"
          ]
        }
      }
    },
    "lane": {
      "type": "object",
      "properties": {
        "steps": {
          "$ref": "#/$defs/opSteps"
        }
      },
      "required": [
        "steps"
      ],
      "additionalProperties": false
    },
    "checkPair": {
      "type": "object",
      "properties": {
        "name": {
          "type": "string",
          "maxLength": 200
        },
        "ref": {
          "type": "string",
          "maxLength": 200
        },
        "op": {
          "type": "string",
          "pattern": "^[A-Za-z][A-Za-z0-9_-]{0,63}:[^\\s:]{1,128}$"
        },
        "checks": {
          "enum": [
            "input",
            "output"
          ]
        },
        "data": {
          "$ref": "#/$defs/encoded"
        },
        "expect": {
          "enum": [
            "pass",
            "fail",
            "unknown"
          ]
        }
      },
      "required": [
        "op",
        "checks",
        "data",
        "expect"
      ],
      "additionalProperties": false
    },
    "vector": {
      "type": "object",
      "properties": {
        "name": {
          "type": "string",
          "maxLength": 200
        },
        "ref": {
          "type": "string",
          "maxLength": 1000
        },
        "op": {
          "type": "string",
          "pattern": "^[A-Za-z][A-Za-z0-9_-]{0,63}:[^\\s:]{1,128}$"
        },
        "params": {
          "type": "object",
          "additionalProperties": {
            "oneOf": [
              {
                "type": "number"
              },
              {
                "type": "string"
              },
              {
                "type": "boolean"
              },
              {
                "$ref": "#/$defs/encoded"
              }
            ]
          }
        },
        "setup": {
          "$ref": "#/$defs/opSteps"
        },
        "finish": {
          "$ref": "#/$defs/opSteps"
        },
        "inputs": {
          "type": "array",
          "maxItems": 8,
          "items": {
            "type": "object",
            "properties": {
              "name": {
                "type": "string",
                "minLength": 1
              },
              "value": {
                "type": "string"
              },
              "enc": {
                "enum": [
                  "utf8",
                  "hex",
                  "latin1",
                  "base64"
                ]
              }
            },
            "required": [
              "name",
              "value",
              "enc"
            ],
            "additionalProperties": false
          }
        },
        "pipe": {
          "enum": [
            "left",
            "right",
            "base"
          ]
        },
        "left": {
          "$ref": "#/$defs/lane"
        },
        "right": {
          "$ref": "#/$defs/lane"
        },
        "base": {
          "$ref": "#/$defs/lane"
        },
        "step": {
          "$ref": "#/$defs/lane"
        },
        "input": {
          "$ref": "#/$defs/encoded"
        },
        "expect": {
          "oneOf": [
            {
              "$ref": "#/$defs/encoded"
            },
            {
              "type": "object",
              "properties": {
                "error": {
                  "type": "string",
                  "pattern": "^E_[A-Z_]+$"
                }
              },
              "required": [
                "error"
              ],
              "additionalProperties": false
            },
            {
              "type": "object",
              "properties": {
                "json": {}
              },
              "required": [
                "json"
              ],
              "additionalProperties": false
            }
          ]
        },
        "example": {
          "type": "object",
          "properties": {
            "title": {
              "type": "string",
              "minLength": 1,
              "maxLength": 80
            },
            "note": {
              "type": "string",
              "maxLength": 400
            }
          },
          "required": [
            "title"
          ],
          "additionalProperties": false
        }
      },
      "required": [
        "op",
        "params",
        "input",
        "expect"
      ],
      "additionalProperties": false,
      "allOf": [
        {
          "if": {
            "anyOf": [
              {
                "properties": {
                  "pipe": true
                },
                "required": [
                  "pipe"
                ]
              },
              {
                "properties": {
                  "left": true
                },
                "required": [
                  "left"
                ]
              },
              {
                "properties": {
                  "right": true
                },
                "required": [
                  "right"
                ]
              },
              {
                "properties": {
                  "base": true
                },
                "required": [
                  "base"
                ]
              },
              {
                "properties": {
                  "step": true
                },
                "required": [
                  "step"
                ]
              }
            ]
          },
          "then": {
            "oneOf": [
              {
                "properties": {
                  "pipe": {
                    "const": "left"
                  },
                  "left": true,
                  "right": true,
                  "base": true,
                  "step": true
                },
                "required": [
                  "pipe",
                  "right"
                ],
                "not": {
                  "anyOf": [
                    {
                      "required": [
                        "left"
                      ]
                    },
                    {
                      "required": [
                        "base"
                      ]
                    },
                    {
                      "required": [
                        "step"
                      ]
                    }
                  ]
                }
              },
              {
                "properties": {
                  "pipe": {
                    "const": "right"
                  },
                  "left": true,
                  "right": true,
                  "base": true,
                  "step": true
                },
                "required": [
                  "pipe",
                  "left"
                ],
                "not": {
                  "anyOf": [
                    {
                      "required": [
                        "right"
                      ]
                    },
                    {
                      "required": [
                        "base"
                      ]
                    },
                    {
                      "required": [
                        "step"
                      ]
                    }
                  ]
                }
              },
              {
                "properties": {
                  "pipe": true,
                  "left": true,
                  "right": true,
                  "base": true,
                  "step": true
                },
                "required": [
                  "left",
                  "right"
                ],
                "not": {
                  "anyOf": [
                    {
                      "required": [
                        "pipe"
                      ]
                    },
                    {
                      "required": [
                        "base"
                      ]
                    },
                    {
                      "required": [
                        "step"
                      ]
                    }
                  ]
                }
              },
              {
                "properties": {
                  "pipe": {
                    "const": "base"
                  },
                  "left": true,
                  "right": true,
                  "base": true,
                  "step": true
                },
                "required": [
                  "pipe",
                  "step"
                ],
                "not": {
                  "anyOf": [
                    {
                      "required": [
                        "base"
                      ]
                    },
                    {
                      "required": [
                        "left"
                      ]
                    },
                    {
                      "required": [
                        "right"
                      ]
                    }
                  ]
                }
              },
              {
                "properties": {
                  "pipe": true,
                  "left": true,
                  "right": true,
                  "base": true,
                  "step": true
                },
                "required": [
                  "base",
                  "step"
                ],
                "not": {
                  "anyOf": [
                    {
                      "required": [
                        "pipe"
                      ]
                    },
                    {
                      "required": [
                        "left"
                      ]
                    },
                    {
                      "required": [
                        "right"
                      ]
                    }
                  ]
                }
              }
            ]
          }
        }
      ]
    }
  }
}
```

A vector is `{ name?, ref?, op, params, setup?, finish?, inputs?, pipe?, left?, right?, base?, step?, input, expect, example? }`. The fields of
v1.2 (`setup`, `finish`, `inputs` and the slot fields) are described after the list:

- `op`: canonical qualified name. `params`: the pipeline `params` object (§3.4): omitted parameters take the defaults.
- `input`: `{ value, enc }` decoded to the bytes given to the pipeline.
- `expect`, one of:
  - `{ value, enc }`: the output, as bytes, equals these bytes. A `str` output is compared as its UTF-8 bytes, a `bytes` output as is; any other output kind fails.
  - `{ error }`: the run fails with this code; the runner also checks `error.path`, which is `/steps/0` for run-time errors and `null` for `E_RECIPE_INVALID`.
    - A **static** violation (caught by `validateRecipe` before anything runs) expects **`{"error": "E_RECIPE_INVALID"}`**. Static checks are: parameter type and shape,
      `choice` options, `enc` allowed and valid, `min`/`max`/`oneOf`, the length forms (`minLength`/`maxLength`/`lengthOneOf`) on the decoded parameter value, `regex`
      compilation and length, `charset` rules. `amount: 26` for `classical:rot` is static.
    - A **run-time** violation expects the VM's code, typically **`{"error": "E_PARAM_INVALID"}`**. These are the `pattern` constraints (never checked statically, §3.4) and every
      constraint on the *data input* (slot 0), which the pipeline does not contain. Decoding and conversion failures expect `E_COERCE`, a bad argument `E_RANGE`, and so on.
  - `{ json }`: the rendered output equals this JSON (R16), produced by `outputToJson(output: OutputValue)`:
    `str` as a string; `bool`; `num` as a JSON number (negative zero as `{"$num": "-0"}`); `int` as a number when it is a safe integer, otherwise `{"$int": "<decimal>"}` (never a bare string, which would
    be a `str`); `bytes` as `{"$bytes": "<lowercase hex>"}`; `list` as an array of the rendered items and, **when truncated** (`items.length < total`), one final element `{"$truncated": <total - items.length>}`;
    `record` as an object of the rendered values and, when truncated, an extra key `"$truncated"` with the same count; `other` as `{"$other": "<repr>"}`. Record key order does not matter when comparing, and
    a JSON `1` matches both `int 1` and `num 1.0` (the vector cannot tell them apart; give the op a distinguishing vector if it matters).
- `ref`: where the value comes from (a standard, an RFC section, a published test vector, or `"hand-computed"`). At most **1000** characters in a vector and in the help example it is copied to (a check pair keeps 200).
- `example` (optional): `{ title, note? }` marks the vector as a worked example for the op's help page (§2.7). `title` is required, 1 to 80 characters, plain text; `note` is optional, up to 400 characters. An example is an ordinary vector in every other respect: the runner (§9.3) reads the fields it knows by name and ignores the key, so an example is correct by construction and never written separately. Rules, enforced by `buildHelp` at build time and by `vocab/vectors.test.ts` on the files: at most **3** examples per op; titles unique within an op; `input.value`, each encoded parameter value and `expect.value` at most 2048 characters (so `help.json` stays small; big cases stay plain vectors); the vector's `op` is a catalogue op (an alias is accepted); the order is the order in the file. An error vector (`expect: { "error": … }`) may be an example (the title says so), and `ref` is carried to the help page as the source line of the example.

**Setup, finish, inputs and slots (v1.2).** A vector (§9.1 above) is `{ op, params, input, expect }`, and the runner builds the pipeline `[ the op step ]` and runs it on
`input`. An op whose data input is a table or a relation cannot have a real vector that way: bytes cannot be its input, and there is no literal
for a table. A vector therefore gains optional fields, all validated by `vectors.schema.json`:

| field | type | meaning |
|---|---|---|
| `setup` | up to 8 `op` steps | run before the op, on `input`, to make the op's data input |
| `finish` | up to 8 `op` steps | run after the op, to turn its output into something `expect` can compare (so an op that returns a table has a vector) |
| `inputs` | up to 8 `{ name, value, enc }` | named tabs for the run (§8.2), so that a lane can read a second tab |
| `pipe`, `left`, `right`, `base`, `step` | as in §3.2 | the slots of the op under test, when it is a slot op. The lanes hold `op` steps only, up to 8 |

`setup`, `finish` and lane steps are **op steps only** and are `$ref`s to the `opStep` definition of the pipeline schema
(`urn:forge:schema:recipe:1`), which the runner adds to Ajv first; `disabled` is refused on them. A vector tests one op, and its surroundings
are a chain of ops. The slot fields follow the rules of §3.2 and §3.9 for consistency, enforced by the vector schema as well as by the validator:
the piped slot is absent and its family's other slot is present, `pipe: "base"` belongs to the base-and-step family (a vector of `relix:fix` or
`relix:iterate`), a lane pair without a pipe is allowed, and a binary and a base-and-step key in one vector is refused.

The runner builds `{ "forge": 1, "steps": [ …setup, <the op step with its slots>, …finish ] }` and runs it with `inputs` set from the vector. The
pipeline's input is `input`. The compiler inserts the conversions of §5.3 as for any pipeline, so a Relix vector needs no `relix:from` or `relix:run` in
`setup` or `finish`: a `relix:select` vector ends in a table-to-JSON word and the compiler puts `relix:run` between them. The first step of `setup`
may be a source (`relix:inline`, `relix:input`, `input:tab`), which ignores `input`. For example (the ops and the JSON text of the output are illustrative):

```json
{
  "name": "join matches customer_id to id",
  "ref": "hand-computed",
  "op": "relix:theta-join",
  "params": { "on": "customer_id = id" },
  "setup": [{ "kind": "op", "op": "csv:parse" }],
  "pipe": "left",
  "right": { "steps": [{ "kind": "op", "op": "relix:input", "params": { "tab": "customers" } }] },
  "inputs": [{ "name": "customers", "value": "id,name\n1,Ada\n", "enc": "utf8" }],
  "finish": [{ "kind": "op", "op": "table:to-json" }],
  "input": { "value": "customer_id,total\n1,40\n", "enc": "utf8" },
  "expect": { "value": "[{\"customer_id\":1,\"total\":40,\"name\":\"Ada\"}]", "enc": "utf8" }
}
```

*Which step is under test.* The op step at index `setup.length`. A run-time error vector expects `error.path` of `/steps/<setup.length>`; an error
raised inside a lane or in `setup` or `finish` has another path and is not an expected form. A static violation is still `E_RECIPE_INVALID` with
path `null`. *Coverage.* Only `op` is covered; ops used in `setup`, `finish` or lanes are not, and `uncovered` keeps its meaning. *Examples.* A
vector with these fields **may** carry `example` (§2.7). *Authoring.* Rules 1 to 3 of §9.2 still apply; rule 3 (the empty, non-ASCII and binary
inputs) applies to the vector's `input` where the op's *setup* accepts it, and otherwise to the setup's own vectors.

**Check pairs.** An array may also hold entries that test an op's `checks` clauses (LANGUAGE.md section 5.9) instead of running the op: `{ name?, ref?, op, checks, data, expect }`. `checks` is `"input"` or `"output"` (the scope), `data` is `{ value, enc }` as for an input, and `expect` is `"pass"`, `"fail"` or `"unknown"`, the result of `evaluateChecks` for the op's checks of that scope on those bytes. An entry with a `checks` key is a pair; it has no `params`, `input` or `example`, and the runner (§9.3) skips it: it is not run, not counted and does not cover its op. `packages/ops/src/checks-pairs.test.ts` evaluates every pair and requires, for each op with `input` checks, at least one `pass` and one `fail` input pair, and for each op with `output` checks at least one `pass` output pair; a pair naming an op with no checks in its scope is an error.

```json
{ "name": "gunzip input: a gzip header passes", "op": "gzip:gunzip", "checks": "input",
  "data": { "value": "1f8b0800", "enc": "hex" }, "expect": "pass" }
```

### 9.2 Authoring rules

1. **Never obtain an expected value by running the op under test.** Use published known-answer tests (RFCs, standards,
   NIST) where they exist; otherwise compute by hand or with an independent implementation, and say so in `ref`.
2. Every op in the catalogue has at least one vector. An op that can fail has at least one error vector for each way it fails.
3. Include the empty input, a non-ASCII input (UTF-8 multi-byte), and binary input (bytes that are not valid UTF-8) wherever the op's input type allows.
4. The names `name` and `ref` are for humans and reports; they do not affect the result.
5. An example is **chosen from the vectors**, never written separately: mark an existing vector with `example` and pick vectors that teach (a clear title, a note that says what to look at). Adding or changing `example` never changes a hash or the catalogue.

### 9.3 The runner

`runOpVectors({ baker, catalogue, files }) → VectorReport` in `packages/worker/src/vectors.ts` (WP 2.5), with a Vitest suite
`packages/worker/test/vectors.test.ts` that:

1. Finds `packages/ops/vocab/*.test.json` (Node, `node:fs`), and validates each file against `vectors.schema.json` with Ajv (a test-time dependency; `ajv` is already a root dev dependency).
2. Creates `createInProcessBaker()`, `init({ vocabs: "all" })`, and builds the catalogue with `@forge/ops`; it asserts that `catalogue.version` equals `InitInfo.catalogueVersion`.
3. For each vector: checks that `op` is a catalogue op (or alias) and that `params` names are parameters of it; builds the pipeline
   `{ "forge": 1, "steps": [ …setup, { "kind": "op", "op": …, "params": …, <slots> }, …finish ] }` (the plain
   `[ the op step ]` when the vector has none of the v1.2 fields); decodes `input`; calls
   `baker.bake(recipe, bytes, { trust: "trusted", pins: "ignore", inputs })`, `inputs` being the vector's named tabs decoded; compares as in §9.1.
4. Reports `{ total, passed, failures[], uncovered[] }`; `uncovered` lists catalogue ops without a vector.
5. The suite fails if `failures` or `uncovered` is non-empty, and if a `.test.json` exists for a vocabulary that does not exist.
6. (v1.2) Pack vectors are `packs/<name>/vocab/*.test.json`; the runner finds them by that pattern, validates them with the same schema, and
   includes the pack's ops in `uncovered`. The pack's own test loads its vocabularies before it runs them.

Failure messages show the vector (`file#index name`), the expectation and the actual result (hex for bytes).

The same runner is the Gate 4 harness in Phase 4 (browser variant: Playwright runs the runner against the client runner).

---

## 10. Gate 2 and the seed operations

### 10.1 Seed operations

Twelve ops in five vocabularies, plus the internal `recipe` vocabulary (§4.3). Their purpose is to prove every mechanism:
primitives with defaults, `choice`/`bool` parameters, an FL op with an integer constraint and an alias, FL ops that coerce `bytes`→`str`,
regex ops with `list`/`bool`/`record` outputs. Names follow R2.

| op | effect | kind | category |
|---|---|---|---|
| `base64:decode` | `( bytes alphabet:choice{standard\|url}=standard -- bytes )` | primitive | Encodings |
| `base64:encode` | `( bytes alphabet:choice{standard\|url}=standard padding:bool=true -- str )` | primitive | Encodings |
| `hex:decode` | `( bytes -- bytes )` | primitive | Encodings |
| `hex:encode` | `( bytes delimiter:choice{none\|space\|colon}=none case:choice{lower\|upper}=lower -- str )` | primitive | Encodings |
| `classical:rot` (alias `rot13`) | `( bytes amount:int[0..25]=13 -- bytes )` | FL | Classical ciphers |
| `text:upper` | `( str -- str )` | FL | Text |
| `text:lower` | `( str -- str )` | FL | Text |
| `text:reverse` | `( str -- str )` | FL | Text |
| `regex:test` | `( str pattern:regex flags:str[0..3,/[ims]*/]="" -- bool )` | primitive | Regular expressions |
| `regex:find-all` | `( str pattern:regex flags:str[0..3,/[ims]*/]="" -- list )` | primitive | Regular expressions |
| `regex:replace` | `( str pattern:regex replacement:str flags:str[0..3,/[ims]*/]="" -- str )` | primitive | Regular expressions |
| `regex:split` | `( str pattern:regex flags:str[0..3,/[ims]*/]="" -- list )` | primitive | Regular expressions |

Internal (`recipe` vocabulary, never in the catalogue): `recipe:as-bytes`, `recipe:latin1`, `recipe:base64`, `recipe:matches`,
`recipe:section`, `recipe:branch`, `recipe:repeat`, `recipe:settle` (§4.3), and the private primitive `recipe:_split-matches`.

**Semantics.**

- `base64:decode`: the data is the ASCII text (bytes). ASCII whitespace is ignored. Characters outside the chosen alphabet are an error.
  Padding is optional; if present it must be correct (the unpadded length is 0, 2 or 3 mod 4 and `=` pads to a multiple of four, only at the end).
  A length ≡ 1 (mod 4) and non-zero unused trailing bits are errors. Errors are `E_COERCE` (`from: "str"`, `to: "bytes"`, `detail.reason`).
  `standard` is `A-Za-z0-9+/`, `url` is `A-Za-z0-9-_`.
- `base64:encode`: RFC 4648; `padding: false` omits the `=`s. Returns `str`.
- `hex:decode`: pairs of hex digits (either case); ASCII whitespace (space, tab, LF, CR, VT, FF) between digits is ignored; anything else, or an odd number of digits, is `E_COERCE`.
- `hex:encode`: two digits per byte; `delimiter` is placed between bytes (`none`: nothing, `space`: one space, `colon`: `:`); `case: upper` uses `A-F`.
- `classical:rot`, `text:*`: the FL sources are `vocab/classical.fth` and `vocab/text.fth` below. `rot` is §15.1 of LANGUAGE.md.
  `text:upper` and `lower` are `String.prototype.toUpperCase`/`toLowerCase` (full Unicode mapping: `"straße"` upper is `"STRASSE"`).
  `text:reverse` reverses by code point (not by grapheme).
- `regex:*`: §4.2.

`vocab/classical.fth`:

```forth
\ classical: classical ciphers. They work on bytes and touch ASCII letters only.
IN: classical

: _rot-code ( code:int amount:int -- int )
  code 65 >= code 90 <= and
  [ code 65 - amount + 26 mod 65 + ]
  [ code 97 >= code 122 <= and
    [ code 97 - amount + 26 mod 97 + ]
    [ code ]
    if ]
  if ;

: rot ( bytes amount:int[0..25]=13 -- bytes )
  "Rotate each ASCII letter by a fixed amount; other bytes pass through." doc
  "Classical ciphers" category
  [ amount _rot-code ] map ;

META: rot
  param amount "Shift (13 = ROT13)" ;
  alias rot13 ;
  see-also classical:atbash ;
;
```

`vocab/text.fth`:

```forth
\ text: operations on text. They take str, so bytes are decoded as strict UTF-8 first.
IN: text

: upper ( str -- str )
  "Convert to upper case." doc
  "Text" category
  core:upper ;

: lower ( str -- str )
  "Convert to lower case." doc
  "Text" category
  core:lower ;

: reverse ( str -- str )
  "Reverse the order of the characters (code points)." doc
  "Text" category
  core:rev ;
```

`vocab/base64.fth`, `vocab/hex.fth` and `vocab/regex.fth` only add parameter help to their primitives, as in
```forth
\ base64: Base64 as in RFC 4648. The words are TypeScript primitives (src/prims/base64.ts);
\ this unit only adds the parameter help.
IN: base64

META: decode
  param alphabet "The alphabet of the text: standard (+ /) or url (- _)." ;
;

META: encode
  param alphabet "The alphabet to use: standard (+ /) or url (- _)." ;
  param padding "Append = padding to a multiple of four characters." ;
;
```

### 10.2 The Gate 2 pipeline

PLAN Gate 2 asks for a three-step pipeline (decode base64, rotate by 13, encode as hex) built from JSON, encoded in a URL and decoded again,
that runs identically in Node and in a Worker. With R2's names:

```json
{
  "forge": 1,
  "steps": [
    { "kind": "op", "op": "base64:decode", "params": { "alphabet": "standard" } },
    { "kind": "op", "op": "classical:rot", "params": { "amount": 13 } },
    { "kind": "op", "op": "hex:encode", "params": { "case": "lower", "delimiter": "none" } }
  ]
}
```

(This is the `normalise` form: `params` keys sorted.) Input (UTF-8 text) `VXJ5eWIsIEpiZXlxIQ==`, which is base64 of `Uryyb, Jbeyq!`.
Expected result: `base64:decode` gives the bytes of `Uryyb, Jbeyq!`; `rot` 13 gives `Hello, World!`; `hex:encode` gives the `str`
**`48656c6c6f2c20576f726c6421`**. The compiled text is §12.1.

### 10.3 The test

Test file `packages/worker/test/gate2.test.ts` (Node, Vitest), parts G2-1 to G2-3; cancellation tests G2-4 are in `packages/worker/test/cancel.test.ts`; part G2-5 is the browser run.

**G2-1 (build, encode, decode).** In Node, with the **real** catalogue (`dist/catalogue.json`, never the pipeline package's fixture, so pins are real hashes):
1. Build the pipeline above as a JS object; `validateRecipe` is `ok` with no issues.
2. `encodeShare({ recipe, input: bytes("VXJ5eWIsIEpiZXlxIQ=="), inputEncoding: "utf8" }, { catalogue })` is `ok` (pins added, no `secret-in-url`).
3. `decodeShare(fragment, { catalogue })` is `ok`; `decoded.recipe` deep-equals `pinRecipe(normalise(recipe), catalogue)`; `decoded.input` equals the input bytes;
   `decoded.warnings` is `[]`.
4. Also, the golden fragment of §12.5 decodes to `normalise(recipe)` (no pins).

**G2-2 (Node, in process).** `createInProcessBaker()`; `init()`; `bake(decoded.recipe, decoded.input, { trust: "trusted" })` is
`{ ok: true, output: { kind: "str", text: "48656c6c6f2c20576f726c6421" }, coercions: [], warnings: [] }`, `steps` has the three paths
`/steps/0`, `/steps/1`, `/steps/2`, each with `runs: 1`.

**G2-3 (Node, worker_threads).** The same through `createBakerClient({ host: () => createNodeWorkerHost() })`, which runs the compiled
`dist/worker-node.js`: `hardKill` is true, `init` returns the same `catalogueVersion`, and `bake(…, { trust: "untrusted" })` gives an
identical result (see **Identity**).

**G2-4 (cancellation and the watchdog).** Test-only fixture primitives live in `packages/worker/test/fixtures/fx.mjs` (plain JS, so a
worker thread can import it). They are **catalogue ops**, so pipelines can call them: `fx:sleep ( bytes ms:int[0..3600000] -- bytes )` (async: resolves
after `ms`, honouring `ctx.signal`) and `fx:busy ( bytes ms:int[0..3600000] -- bytes )` (a synchronous busy-wait), both returning a **fresh copy** of the data
(LANGUAGE §10.5), both with `doc` and `category: "Test"`. The pipeline step is `{ "kind": "op", "op": "fx:sleep", "params": { "ms": 60000 } }`.
`createNodeWorkerHost({ extraPrimitiveModules: [url] })` passes the module URLs in `workerData` and the worker entry appends their
`primitives` to the bundle (so `fx` is a bundle vocabulary and its docs are checked); `createInProcessBaker({ loadBundle })` does the same in process
with a `loadBundle` that wraps `loadBundleNode`. Tests:
(a) client with the real Node worker: run a pipeline with an `fx:sleep 60000` step, `cancel()` resolves within `cancelGraceMs + 500` ms
with `error.code === "E_ABORTED"` and `terminated` unset (the VM raced the cancel);
(b) same with `fx:busy 60000`: `cancel()` resolves within `cancelGraceMs + 500` ms with `E_ABORTED`, `terminated: true`, and the next
`bake` succeeds on the fresh worker (the hook count of `host()` calls is 2);
(c) deadline: `{ limits: { maxMillis: 200 } }` with `fx:busy 60000` ends with `E_LIMIT_TIME`, `terminated: true`, within `200 + deadlineGraceMs + 500` ms;
(d) unit tests of the client with a fake `WorkerHost` that never answers, covering the timers, the synthesised result, the restart, `fatal`,
`onError`, id handling, and that a late `result` of a terminated worker is ignored.

**Identity.** `stripTimings(result)` (exported by `@forge/worker`): set `stats.elapsedMs = 0` and each `steps[i].ms = 0` and `id = 1`. G2-2 and G2-3 (and G2-5) results are
**identical** iff `JSON.stringify(stripTimings(r))` is equal (bytes outputs are serialised as hex for this purpose).

**G2-5 (browser).** `packages/worker/harness/` is a Vite app (`index.html`, `main.ts`) that:
1. reads the fragment from `location.hash` (default: the golden fragment of §12.5),
2. `decodeShare`s it with the catalogue (`import url from "@forge/ops/catalogue.json?url"`),
3. creates `createBakerClient({ host: () => createWebWorkerHost(() => new WebWorker()) })` where `WebWorker` is `@forge/worker/worker-web?worker` (never `?worker&inline`),
4. `init`s, runs, and sets `window.__gate2 = { done: true, crossOriginIsolated, sharedAbort, result: stripTimings(result) }`.

The server (a Vite config in the harness) is run twice: with `Cross-Origin-Opener-Policy: same-origin` and `Cross-Origin-Embedder-Policy: require-corp`
(then `crossOriginIsolated` is true and the `SharedArrayBuffer` flag is used) and without. `packages/worker/scripts/gate2-browser.mjs` starts it, drives headless
Chromium with Playwright (a dev dependency added by WP 2.4; browsers are installed by `npx playwright install chromium`), reads `window.__gate2`
and asserts that `JSON.stringify(result)` equals the Node result of G2-2, in both modes. The script exits non-zero on any difference. `npm run gate2:browser -w @forge/worker`.
Until Playwright is part of CI (PLAN §6, Phase 3), the owner or the orchestrator MAY instead open the harness URL in the Browser pane and read
`window.__gate2`. Gate 2 passes only when G2-1 to G2-4 pass in CI and G2-5 has been run, in both modes, on the merge commit.

### 10.4 Definition of done for Phase 2

Gate 2 above, and: `npm run lint`, `typecheck`, `test` and `build` pass; the op test vectors pass (§9.3); the golden tests of §12 pass;
the three schemas validate their examples with Ajv `strict: true`; the catalogue builds with all twelve ops; no third-party name, format or text was copied.

---

## 11. Work packages and file layout

### 11.1 Work packages

| WP | package | scope | needs | done when |
|---|---|---|---|---|
| 2.1 | `@forge/ops` | scanner, providers, `loadBundle`, `assembleRuntime`, `buildCatalogue`, catalogue script and schema, regex engine seam, the seed vocabularies and their primitives, the `recipe` vocabulary | `types.ts` | the catalogue builds with the twelve ops and validates; `assembleRuntime` loads everything; the examples of §12.1 run on a real runtime; primitive unit tests pass |
| 2.2 | `@forge/recipe` | limits, pointer, encoding, `normalise`/`resolve`/`canonical`/`pinRecipe`, `validateRecipe`, literals, `compileRecipe`, `resolveStepIps`, `attributeError`, `recipe.schema.json` | `types.ts`; a **fixture catalogue** `test/fixtures/catalogue.json` that the WP writes by hand from §10.1 (its `hash` values are arbitrary 64-digit strings, its `version` any 16 digits; nothing in a test may depend on a fixture hash being real) | goldens of §12.1 to §12.4 pass; schema and validator agree on a corpus of valid and invalid documents (§11.3) |
| 2.3 | `@forge/recipe` | `parseRecipeText`, the share codec | 2.2's compiler (for round trips) | round-trip property of §6.5 on a corpus; share goldens and hostile cases of §7.5 and §12.5 |
| 2.4 | `@forge/worker` | `render`, core, in-process runner, `protocol`, `port`, `client`, hosts, entries, the browser harness, `gate2-browser.mjs` | 2.1 (bundle, catalogue), 2.2 (validate, compile, map); develops first against fakes | Gate 2 parts G2-1 to G2-5 (§10.3) |
| 2.5 | `@forge/worker`, `@forge/ops` | `vectors.ts` runner, its Vitest suite, `vectors.schema.json`, **the vector files of all seed vocabularies** | 2.4's in-process runner (for the runner); vector files need no code | §9.3 passes with no `failures` and no `uncovered` |

Recommended allocation to four parallel agents: **A** = 2.1; **B** = 2.2 then 2.3; **C** = 2.4; **D** = 2.5 (vector files first, runner once C's
in-process runner exists). Vector files are written by D, not A: expected values must not come from the implementation (§9.2).
Integration order: 2.1 and 2.2 first, then 2.3, then 2.4, then 2.5, then Gate 2.

### 11.2 File layout

```
packages/ops
  package.json            exports: ".", "./node", "./vite", "./catalogue.json", "./catalogue.schema.json", "./help.json", "./help.schema.json"; files: dist, src, vocab
  tsconfig.json  tsconfig.build.json  tsconfig.scripts.json
  vocab/
    base64.fth  base64.test.json
    hex.fth     hex.test.json
    classical.fth  classical.test.json
    text.fth    text.test.json
    regex.fth   regex.test.json
    recipe.fth                           (internal: no vectors, covered by §12.1)
    vectors.schema.json                  (§9.1; the runner reads it from here)
  src/
    index.ts  types.ts                   (types.ts exists)
    scan.ts  bundle.ts  catalogue.ts  regex-engine.ts
    sources-node.ts  sources-vite.ts  ambient.d.ts
    catalogue.schema.json  help.ts  help.schema.json
    prims/ base64.ts  hex.ts  regex.ts  recipe.ts   (+ base64.test.ts … beside the sources)
  scripts/catalogue.ts  scripts/help.ts  scripts/hash-snapshot.ts   (compiled to dist-scripts/*.js)

packages/recipe
  package.json            depends on @forge/lang only
  src/
    index.ts  types.ts                   (exist)
    limits.ts  pointer.ts  encoding.ts  ambient.d.ts   (pointer escape/unescape; base64/hex/utf8/latin1 helpers)
    normalise.ts  validate.ts  literals.ts  compile.ts  stepmap.ts
    text.ts  share.ts
    recipe.schema.json
    *.test.ts
  test/ fixtures/catalogue.json  goldens/*.json|*.txt   (§12 as files)

packages/worker
  package.json            exports: ".", "./node", "./worker-web"; depends on lang, ops, recipe; dev: ajv, playwright
  src/
    index.ts  types.ts                   (exist)
    limits.ts  render.ts  core.ts  inprocess.ts  protocol.ts  port.ts  client.ts
    ambient.d.ts
    host-web.ts  host-node.ts  worker-web.ts  worker-node.ts
    vectors.ts
    *.test.ts
  test/ gate2.test.ts  cancel.test.ts  vectors.test.ts  fixtures/fx.mjs
  harness/ index.html  main.ts  vite.config.ts
  scripts/ gate2-browser.mjs
```

### 11.3 Cross-package contracts that MUST NOT drift

1. The text layout of §5.3 and `StepLine` numbering (1-based lines of the **returned text**) against `CompiledWord.positions` of the loaded text. The Runner loads exactly
   the returned `text`, never a modified copy.
2. `recipeNeedsHardKill` (§4.1) is defined once, in `@forge/recipe` (`recipeNeedsHardKill(recipe, catalogue)`), and used by the Runner.
3. The catalogue rule (§2.2) is implemented once, in `@forge/ops`; `@forge/recipe` only reads the result.
4. `OutputValue` and the vector JSON rendering (§9.1) are produced by one function, `renderValue`, plus a pure `outputToJson`.
5. Schema and validator are tested against each other: a shared corpus `packages/recipe/test/corpus/{valid,invalid}/*.json` is checked
   with Ajv and with `validateRecipe`; both MUST agree on accept/reject for structural cases.

### 11.4 Tests per package (minimum)

- **ops**: scanner (dependency order, cycle, unknown dependency, wrong `IN:`, `PRIMITIVE` rejected); each primitive's header and behaviour; regex limits and code-point offsets;
  `buildCatalogue` on a fixture runtime (rules 1 to 6 of §2.2, alias, internal vocabulary, `quot` parameter); catalogue validates against its schema; `version` is stable and changes with a doc edit; both providers
  (`sources-vite` under Vitest) produce the same bundle; `recipe.fth` examples of §12.1.
- **pipeline**: every table of §3 and §5.2 (literals), normal forms, validator codes and paths, schema agreement, compile goldens, step map, attribution, text parse errors, round-trip property,
  share goldens and §7.5.
- **worker**: render (every tag, truncation, secrets), core (all `E_*` paths, pins, hard-kill refusal, coercion filter, timing, progress throttle, debug stepping), protocol validation,
  client (timers with a fake host), Gate 2, vectors.

### 11.5 Exports per package

Every function, factory and constant a package exports, with its full signature. The matching TypeScript declarations are the `*Fn` type
aliases in each `types.ts` (a WP implements a function with exactly that type). Names in `code` are the export names.

**`@forge/ops`** (main entry; no `node:fs`, no `import.meta.glob`)

| export | signature |
|---|---|
| `CATALOGUE_FORMAT`, `INTERNAL_VOCABS`, `UI_PARAM_TYPES`, `HELP_FORMAT`, `HELP_MAX_BYTES` | consts (`types.ts`) |
| `scanVocab` | `(files: readonly SourceFile[], primitiveVocabs: readonly string[]) => ScanResult` (throws `Error` naming the file) |
| `createBundleLoader` | `(provider: VocabSourceProvider) => LoadBundleFn`, where `LoadBundleFn = (names?: readonly string[] \| "all") => Promise<VocabBundle>` |
| `assembleRuntime` | `(bundle: VocabBundle, options?: AssembleOptions) => ForgeRuntime` (throws `ForgeError`; `E_READONLY` for a unit defining into a bundle/internal vocabulary) |
| `buildCatalogue` | `(runtime: ForgeRuntime, options?: BuildCatalogueOptions) => Catalogue` |
| `isCatalogueOp` | `(meta: WordMeta) => boolean` |
| `buildHelp` | `(runtime: ForgeRuntime, catalogue: Catalogue, vectorFiles: readonly VectorFile[]) => HelpDoc` (throws `Error` on a content violation, §2.7) |
| `markRegexPrimitive`, `isRegexPrimitive` | `(def: PrimitiveDef) => PrimitiveDef`, `(qname: string) => boolean` |
| `execAll`, `REGEX_LIMITS` | `(pattern: string, flags: string, text: string) => RegexMatch[]`, `RegexLimits` |
| `provideMagicHost`, `magicHostFor` | `(signal: AbortSignalLike, host: MagicHost) => () => void` (installs the host of one run, returns the function that removes it), `(signal: AbortSignalLike \| undefined) => MagicHost \| undefined` (§4.4, WP 6.33) |
| `createCodeHost`, `provideCodeHost` | `(runtime: ForgeRuntime) => CodeHost`, `(signal: AbortSignalLike, host: CodeHost) => () => void` (what compiles the code of `fl:run` with a runtime, and its installation for one run, §4.5) |
| `CONSOLE_VOCABS` | the vocabularies that need no prefix at the prompt of the console, nor in the code of `fl:run` |

`@forge/ops/node`: `createNodeProvider(root?: string): VocabSourceProvider`, `loadBundleNode: LoadBundleFn`.
`@forge/ops/vite`: `createViteProvider(): VocabSourceProvider`, `loadBundleVite: LoadBundleFn`.
`@forge/ops/catalogue.json`, `@forge/ops/catalogue.schema.json`: data files.

**`@forge/recipe`**

| export | signature |
|---|---|
| consts | `RECIPE_FORMAT_VERSION`, `SHARE_FORMAT_VERSION`, `STEP_KINDS`, `RECIPE_LIMITS`, `SHARE_LIMITS`, `RECIPE_VOCAB`, `DEFAULT_RECIPE_WORD`, `DEFAULT_RECIPE_VOCAB`, `RECIPE_ISSUE_CODES`, `SHARE_ERROR_CODES`, and (v1.2) `NAMED_INPUT_OPS`, `NAMED_INPUT_PARAM`, `RECUR_OP`, `SLOT_NAMES`, `SLOT_FAMILIES` |
| (v1.4) | `dropDefaultOptions(recipe, catalogue) => Recipe` (the options equal to a declared default left out), `OPTION_KEY_RE`; `RECIPE_LIMITS.maxOptions`, `maxOptionKeyChars`, `maxOptionValueChars`; the types `OptionValue`, `CatalogueOptionView`; `CatalogueView.options`, `PackIndex.options`, `Recipe.options` (Appendix E) |
| (v1.2) | `planConversions(recipe, catalogue) => Conversion[]`, `inputNames(recipe) => InputName[]`, `dataSourcePath(recipe, path) => string \| null`, `opVocabs(recipe) => ReadonlySet<string>`, `packsUsed(recipe, index) => PackUse[]`, `recipeUsesSlots(recipe) => boolean`, `recipeUsesV12(recipe, options?) => boolean` (Appendix B.8) |
| `validateRecipe` | `(input: unknown, catalogue?: CatalogueView, options?: ValidateOptions) => ValidationResult` |
| `normaliseRecipe` | `(recipe: Recipe) => Recipe` |
| `resolveRecipe` | `(recipe: Recipe, catalogue: CatalogueView) => Recipe` |
| `canonicalRecipe` | `(recipe: Recipe, catalogue: CatalogueView) => Recipe` (`= resolveRecipe(normaliseRecipe(r), c)`) |
| `pinRecipe` | `(recipe: Recipe, catalogue: CatalogueView) => Recipe` |
| `recipeNeedsHardKill` | `(recipe: Recipe, catalogue: CatalogueView) => boolean` |
| `compileRecipe` | `(recipe: unknown, catalogue: CatalogueView, options?: CompileOptions) => CompileOutcome` |
| `paramLiteral` | `(spec: ParamSpec, value: ParamValue) => string` (the FL text of one parameter value, as `compileRecipe` writes it; the menu of the console uses it, UI.md section 5.8) |
| `stringLiteral`, `bytesLiteral` | `(s: string) => string`, `(bytes: Uint8Array) => string` (a text or bytes as FL writes them; "Open in console", UI.md section 5.9) |
| `resolveStepIps` | `(word: string, lines: readonly StepLine[], positions: readonly SourcePos[]) => StepIpMap` |
| `attributeError` | `(word: string, frames: readonly { word: string; ip: number }[], map: StepIpMap) => string \| null` |
| `parseRecipeText` | `(text: string, catalogue: CatalogueView) => ValidationResult` |
| `encodeShare` | `(state: ShareState, options?: EncodeShareOptions) => Promise<EncodeShareResult>` |
| `decodeShare` | `(fragment: string, options?: DecodeShareOptions) => Promise<DecodeShareResult>` |
| `escapePointer`, `unescapePointer` | `(token: string) => string` |
| `decodeEncoded`, `encodeBytes` | `(encoded: Encoded) => Uint8Array`, `(bytes: Uint8Array, enc: EncodingName) => string` |

**`@forge/worker`**

| export | signature |
|---|---|
| consts | `PROTOCOL_VERSION` (2), `UNTRUSTED_LIMITS`, `WATCHDOG_DEFAULTS`, `RENDER_LIMITS`, `BAKE_INPUT_LIMITS`, `PROGRESS_INTERVAL_MS` |
| `effectiveLimits` | `(trust: Trust, limits?: Partial<Limits>) => Limits` (`src/limits.ts`; the only limits merge, §8.6) |
| `createBakerCore` | `(options: BakerCoreOptions) => Baker` (`loadBundle` required) |
| `createInProcessBaker` | `(options: BakerCoreOptions) => Baker` |
| `attachBakerCore` | `(port: WorkerPort, core: Baker) => void` |
| `createBakerClient` | `(options: BakerClientOptions) => BakerClient` |
| `createWebWorkerHost` | `(create: () => WebWorkerLike) => WorkerHost` |
| `renderValue` | `(value: Value) => OutputValue` |
| `outputToJson` | `(output: OutputValue) => unknown` (§9.1) |
| `stripTimings` | `(result: BakeResult) => BakeResult` |
| `isClientMessage`, `isWorkerMessage` | `(value: unknown) => value is ClientMessage`, `(value: unknown) => value is WorkerMessage` |
| `runOpVectors` | `(options: RunOpVectorsOptions) => Promise<VectorReport>` |

`@forge/worker/node`: `createNodeWorkerHost(options?: NodeWorkerHostOptions): WorkerHost`. `@forge/worker/worker-web`: the Web Worker entry module (no exports; import with
`?worker`). `dist/worker-node.js`: the `worker_threads` entry.

### 11.6 Type environment and tsconfig per package

The packages build against `lib: ES2022` only, with no `@types/node` and no DOM types, like `@forge/lang` (which declares what it needs in
`node-crypto.d.ts` and `node-fs.d.ts`). The same approach everywhere: **minimal ambient declarations in a package-local `src/ambient.d.ts`**
(or `node-*.d.ts`), declaring only what the package uses.

| package | ambient declarations |
|---|---|
| `@forge/ops` | `node:fs` (`readdirSync`, `readFileSync`, `existsSync`), `node:url` (`fileURLToPath`, `pathToFileURL`), `process` if used by scripts; `performance` not needed. `import.meta.glob` types: `src/sources-vite.ts` declares the one overload it uses locally (no `vite/client` in the build) |
| `@forge/recipe` | `CompressionStream`, `DecompressionStream`, `ReadableStream`/`WritableStream` reader/writer subset, `TextEncoder`, `TextDecoder` (with `fatal`) |
| `@forge/worker` | `AbortController`/`AbortSignal` (as `AbortSignalLike` from lang plus `abort()`), `performance.now`, `setTimeout`/`clearTimeout`, `MessagePort` subset, `node:worker_threads` (`Worker`, `parentPort`, `workerData`), `Atomics`/`SharedArrayBuffer` come from ES2022; the harness has its own DOM-enabled `tsconfig` |

Each package has:

- `tsconfig.json`: `include: ["src", "test", "scripts"]` (type-checks sources, tests and scripts together; `noEmit`; the `rootDir` of the
  current ops file is dropped);
- `tsconfig.build.json`: emits `dist` from `src` only (`rootDir: src`, tests excluded, as today);
- `tsconfig.scripts.json` (`ops`: `scripts/*.ts` (catalogue, help, hash-snapshot); `worker`: `scripts/*.ts` if any are TypeScript) compiled to `dist-scripts`, as `@forge/lang` does;
- `@forge/worker/harness/tsconfig.json`: `lib` with `DOM`, `types: ["vite/client"]`.

`@forge/ops` `package.json` `files` is `["dist", "src", "vocab"]` (already applied); `@forge/recipe` and `@forge/worker` ship `["dist"]`.

---

## 12. Conformance examples

Everything in this section is a required test. Values were checked against a reference run of the FL words of §4.3 on `@forge/lang`;
`⏎` is not used: LF is written `\n` inside FL strings. §12.8 holds the cases of v1.1 (CR101 to CR138) and §12.9 those of v1.2 (CR201 to CR268), each a
`recipe-case` block with the tests that assert it named in its index.

### 12.1 The Gate pipeline and container semantics

The Gate 2 pipeline of §10.2 compiles to (`compileRecipe`, no name, `lines` below):

```
\ forge-recipe 1
: main ( bytes -- any )
  "standard" base64:decode
  13 classical:rot
  "none" "lower" hex:encode
;
```

| path | lines | `[startIp, endIp)` | instructions |
|---|---|---|---|
| `/steps/0` | 3-3 | `[0, 2)` | `lit`, `prim base64:decode` |
| `/steps/1` | 4-4 | `[2, 4)` | `lit`, `call classical:rot` |
| `/steps/2` | 5-5 | `[4, 7)` | `lit`, `lit`, `prim hex:encode` (then `ret` at 7) |

Input `VXJ5eWIsIEpiZXlxIQ==` gives the `str` `48656c6c6f2c20576f726c6421`.

Container words (the unit `\ forge-recipe 1 / : main ( bytes -- any ) … ;` with the given body, run on the input; `regex:replace` takes `pattern replacement flags`):

| body | input | result |
|---|---|---|
| `recipe:as-bytes "[a-c]+" "" "utf8" [ "b" "X" "" regex:replace ] recipe:section` | `abc-def-cab` | `bytes` `aXc-def-caX` |
| `recipe:as-bytes 10 [ "aa" "a" "" regex:replace ] recipe:settle` | `aaaaaaaa` | `bytes` `a` |
| `recipe:as-bytes 2 [ "aa" "a" "" regex:replace ] recipe:settle` | `aaaaaaaa` | `bytes` `aa` |
| `recipe:as-bytes 3 [ "aa" "a" "" regex:replace ] recipe:repeat` | `aaaaaaaa` | `bytes` `a` |
| `recipe:as-bytes [ "^a" "" "utf8" recipe:matches ] [ "b" "B" "" regex:replace ] [ ] recipe:branch` | `abc` | `str` `aBc` |
| same | `xbc` | `bytes` `xbc` |
| `hex:decode` then `recipe:as-bytes "\n" "\n" [ text:upper ] fork` | `610a62ff0a63` | `E_COERCE` from `text:upper` (second piece is not UTF-8), see §12.6 |

`settle` with `max` 1: runs the body once and returns its result whether or not it changed.

### 12.2 A pipeline that uses every step kind

Input to the pipeline is the base64 text `VXJ5eWIKSmJleXE=` (`Uryyb\nJbeyq`).

```json
{
  "forge": 1,
  "name": "Demo",
  "steps": [
    { "kind": "op", "op": "base64:decode", "params": { "alphabet": "standard" } },
    { "kind": "comment", "text": "split into lines" },
    { "kind": "fork", "split": { "value": "\n", "enc": "utf8" }, "join": { "value": "0a", "enc": "hex" },
      "steps": [
        { "kind": "op", "op": "classical:rot", "params": { "amount": 13 }, "breakpoint": true },
        { "kind": "op", "op": "text:upper", "disabled": true, "note": "off for now" }
      ] },
    { "kind": "subsection", "pattern": "[a-z]+", "flags": "i", "steps": [ { "kind": "op", "op": "text:reverse" } ] },
    { "kind": "if", "test": { "kind": "regex", "pattern": "^o" },
      "then": [ { "kind": "op", "op": "text:lower" } ], "else": [] },
    { "kind": "repeat", "until": "stable",
      "steps": [ { "kind": "op", "op": "regex:replace", "params": { "pattern": "aa", "replacement": "a" } } ] },
    { "kind": "op", "op": "hex:encode", "params": { "delimiter": "space" } }
  ]
}
```

Compiled text (line numbers on the left are not part of the text):

```
 1  \ forge-recipe 1
 2  \ name "Demo"
 3  : main ( bytes -- any )
 4    "standard" base64:decode
 5    \ # "split into lines"
 6    recipe:as-bytes "\n" #[ 0a ] [
 7      13 classical:rot  \ @break
 8      \ ~ text:upper  \ @note="off for now"
 9    ] fork
10    recipe:as-bytes "[a-z]+" "i" "utf8" [
11      text:reverse
12    ] recipe:section
13    recipe:as-bytes [ "^o" "" "utf8" recipe:matches ] [
14      text:lower
15    ] [
16    ] recipe:branch
17    recipe:as-bytes 100 [
18      "aa" "a" "" regex:replace
19    ] recipe:settle
20    "space" "lower" hex:encode
21  ;
```

`StepLine[]` (document order):

| path | kind | lines | disabled |
|---|---|---|---|
| `/steps/0` | op | 4-4 | no |
| `/steps/1` | comment | 5-5 | no |
| `/steps/2` | fork | 6-9 | no |
| `/steps/2/steps/0` | op | 7-7 | no (`breakpoint: true`) |
| `/steps/2/steps/1` | op | 8-8 | **yes** |
| `/steps/3` | subsection | 10-12 | no |
| `/steps/3/steps/0` | op | 11-11 | no |
| `/steps/4` | if | 13-16 | no |
| `/steps/4/then/0` | op | 14-14 | no |
| `/steps/5` | repeat | 17-19 | no |
| `/steps/5/steps/0` | op | 18-18 | no |
| `/steps/6` | op | 20-20 | no |

The loaded word has 44 instructions (`ret` at 43). `resolveStepIps` gives (the comment and the disabled step have no entry):

| path | `[startIp, endIp)` |
|---|---|
| `/steps/0` | `[0, 2)` |
| `/steps/2` | `[2, 10)` |
| `/steps/2/steps/0` | `[6, 8)` |
| `/steps/3` | `[10, 18)` |
| `/steps/3/steps/0` | `[15, 16)` |
| `/steps/4` | `[18, 31)` |
| `/steps/4/then/0` | `[26, 27)` |
| `/steps/5` | `[31, 40)` |
| `/steps/5/steps/0` | `[34, 38)` |
| `/steps/6` | `[40, 43)` |

`events` (ip: ends | starts): `0: - | /steps/0`; `2: /steps/0 | /steps/2`; `6: - | /steps/2/steps/0`; `8: /steps/2/steps/0 | -`;
`10: /steps/2 | /steps/3`; `15: - | /steps/3/steps/0`; `16: /steps/3/steps/0 | -`; `18: /steps/3 | /steps/4`; `26: - | /steps/4/then/0`;
`27: /steps/4/then/0 | -`; `31: /steps/4 | /steps/5`; `34: - | /steps/5/steps/0`; `38: /steps/5/steps/0 | -`; `40: /steps/5 | /steps/6`; `43: /steps/6 | -`.
`breakpoints`: `[ { "word": "bake:main", "ip": 6 } ]`.

Result of running: `{ kind: "str", text: "6f 6c 6c 65 68 0a 64 6c 72 6f 77" }`. The path `/steps/2/steps/0` has `runs: 2` (once per piece); with
`debug: {}` the run pauses (reason `breakpoint`) before the first piece with `data` = the bytes `Uryyb`, and again before the second.

### 12.3 Text and canonical JSON

`parseRecipeText` of the text in §12.2 returns this pipeline (canonical: every parameter explicit, `else` and `flags` etc. omitted; shown wrapped):

```json
{"forge":1,"name":"Demo","steps":[{"kind":"op","op":"base64:decode","params":{"alphabet":"standard"}},{"kind":"comment","text":"split into lines"},{"kind":"fork","split":{"value":"\n","enc":"utf8"},"join":{"value":"0a","enc":"hex"},"steps":[{"kind":"op","op":"classical:rot","params":{"amount":13},"breakpoint":true},{"kind":"op","op":"text:upper","disabled":true,"note":"off for now"}]},{"kind":"subsection","pattern":"[a-z]+","flags":"i","steps":[{"kind":"op","op":"text:reverse"}]},{"kind":"if","test":{"kind":"regex","pattern":"^o"},"then":[{"kind":"op","op":"text:lower"}]},{"kind":"repeat","until":"stable","steps":[{"kind":"op","op":"regex:replace","params":{"pattern":"aa","replacement":"a","flags":""}}]},{"kind":"op","op":"hex:encode","params":{"delimiter":"space","case":"lower"}}]}
```

and `compileRecipe` of that JSON returns the text of §12.2 again. Further literal and annotation examples (each line is an op step; the hash is illustrative):

| JSON step | text line |
|---|---|
| `{"kind":"op","op":"classical:rot","params":{"amount":13},"hash":"0000…0000 (64 digits)","breakpoint":true,"note":"a \"b\""}` | `13 classical:rot  \ @pin=000…000 @break @note="a \"b\""` |
| a `toggle` parameter `{"value":"héllo","enc":"latin1"}` (`é` is U+00E9, not a control character, so it is written raw) | `"héllo" recipe:latin1` |
| `{"value":"3q2+7w","enc":"base64"}` | `"3q2+7w==" recipe:base64` |
| `{"value":"DE AD","enc":"hex"}` | `#[ de ad ]` |
| `{"value":"tab\there","enc":"utf8"}` | `"tab\there"` |
| a `num` parameter `2` | `2.0`; `0.5` → `0.5`; `1e21` → `1e+21` |
| a `str` parameter `a"b\c` | `"a\"b\\c"` |

### 12.4 Normal forms and validation

`normalise`:

| input | output |
|---|---|
| `{"steps":[],"forge":1}` | `{"forge":1,"steps":[]}` |
| `{"forge":1,"name":"","steps":[{"kind":"op","op":"text:upper","params":{},"disabled":false,"note":""},{"kind":"subsection","pattern":"a","flags":"mi","encoding":"utf8","steps":[]},{"kind":"repeat","until":"stable","max":100,"steps":[]}]}` | `{"forge":1,"steps":[{"kind":"op","op":"text:upper"},{"kind":"subsection","pattern":"a","flags":"im","steps":[]},{"kind":"repeat","until":"stable","steps":[]}]}` |
| `{"value":"DE AD","enc":"hex"}` as a fork `split` | `{"value":"dead","enc":"hex"}` |
| `{"value":"3q2+7w","enc":"base64"}` | `{"value":"3q2+7w==","enc":"base64"}` |

`resolve`: `{"kind":"op","op":"classical:rot13"}` becomes `{"kind":"op","op":"classical:rot","params":{"amount":13}}`;
`{"op":"classical:rot","params":{"amount":"13"}}` becomes `{"amount":13}` (a decimal `int` string that fits a safe integer becomes a number); an `int`
parameter `"9007199254740993"` stays that string; `"007"` and `"-0"` are `bad-param` (leading zero). A `bytes` parameter `"DE AD"` becomes `"dead"`.

`validateRecipe` (with the seed catalogue). Each row is a pipeline fragment `{"forge":1,"steps":[ … ]}` unless stated:

| step or document | issues (code, severity, path, detail) |
|---|---|
| `{"forge":2,"steps":[]}` | `bad-version` error `/forge` |
| `{"forge":1}` | `required` error `/steps` (`field: "steps"`) |
| `{"kind":"wat"}` | `bad-kind` error `/steps/0/kind` |
| `{"kind":"op","op":"nope:x"}` | `unknown-op` error `/steps/0/op` |
| `{"kind":"op","op":"text:upper","extra":1}` | `unknown-field` error `/steps/0/extra` |
| `{"kind":"op","op":"classical:rot","params":{"amount":26}}` | `bad-param` error `/steps/0/params/amount` (`constraint: "[0..25]"`) |
| `{"kind":"op","op":"classical:rot","params":{"amount":13,"shift":1}}` | `unknown-param` error `/steps/0/params/shift` |
| `{"kind":"op","op":"regex:replace","params":{"pattern":"a"}}` | `missing-param` error `/steps/0/params/replacement` |
| `{"kind":"op","op":"base64:decode","params":{"alphabet":"nope"}}` | `bad-param` error `/steps/0/params/alphabet` (`reason`: not an option) |
| `{"kind":"fork","split":{"value":"zz","enc":"hex"},"join":{"value":"0a","enc":"hex"},"steps":[]}` | `bad-encoding` error `/steps/0/split/value` |
| `{"kind":"fork","split":{"value":"","enc":"utf8"},"join":{"value":"","enc":"utf8"},"steps":[]}` | `bad-value` error `/steps/0/split/value` (`constraint: "minLength 1"`); the empty `join` is fine |
| `{"kind":"fork","split":{"value":" ","enc":"hex"},"join":{"value":"","enc":"utf8"},"steps":[]}` | `bad-value` error `/steps/0/split/value` (`constraint: "non-empty separator"`: it decodes to no bytes; validator-only) |
| `{"kind":"op","op":"classical:rot","params":{"amount":"007"}}` | `bad-param` error `/steps/0/params/amount` (leading zero) |
| `{"kind":"op","op":"regex:test","params":{"pattern":"("}}` | `bad-regex` error `/steps/0/params/pattern` |
| an op step whose `params` object has the own key `__proto__` (made with `JSON.parse`) | `unknown-param` error `/steps/0/params/__proto__`; `Object.prototype` untouched |
| `{"kind":"subsection","pattern":"(","steps":[]}` | `bad-regex` error `/steps/0/pattern` |
| `{"kind":"subsection","pattern":"a","flags":"g","steps":[]}` | `bad-value` error `/steps/0/flags` |
| `{"kind":"repeat","steps":[]}` | `exclusive` error `/steps/0` |
| `{"kind":"repeat","times":0,"steps":[]}` | `bad-value` error `/steps/0/times` |
| `{"kind":"if","test":{"kind":"op","op":"hex:encode"},"then":[]}` | `not-predicate` error `/steps/0/test/op` (`output: "str"`) |
| `{"kind":"op","op":"classical:rot13"}` | `alias-used` warning `/steps/0/op` (`canonical: "classical:rot"`); `ok` is true |
| `{"kind":"op","op":"text:upper","hash":"<64 hex ≠ catalogue>"}` | `hash-mismatch` warning `/steps/0/hash` (error with `pins: "strict"`; nothing with `"ignore"`) |
| nine nested `fork`s | `limit` error (`limit: "maxDepth"`) at the path of the ninth |
| 501 `comment` steps | `limit` error (`limit: "maxSteps"`) |

### 12.5 Share fragments

The Gate 2 pipeline (no `name`, no pins) with input `VXJ5eWIsIEpiZXlxIQ==` and `ie` `utf8`. This is a **decode golden** (an encoder may produce different bytes):

```
#v=1&r=1bY2xDgIhEAX_5dU0F43F_oqx2IP1jggsYTGaEP7dWBqvmW5mBu7aNgEtDtalGug68IglgKAV7gvCyiaXMwXxGgQOlRtnAw1wqjuv0kGwziVwC5jTHTR8YrPoOVHT_tvI-iwdtJyOzV3eJOVv7dkEhKQvaXAIkmKOXRoIRYtgztv8AA&i=0VlhKNWVXSXNJRXBpWlhseElRPT0&ie=utf8
```

It decodes to the pipeline `{"forge":1,"steps":[{"kind":"op","op":"base64:decode","params":{"alphabet":"standard"}},{"kind":"op","op":"classical:rot","params":{"amount":13}},{"kind":"op","op":"hex:encode","params":{"case":"lower","delimiter":"none"}}]}`
(224 bytes of JSON; the `r` payload is method `1`), to the input bytes of `VXJ5eWIsIEpiZXlxIQ==` (method `0`: `VlhKNWVXSXNJRXBpWlhseElRPT0` is that text in base64url) and `inputEncoding` `utf8`.

Hostile (§7.5): `#v=2&r=0e30` is `unsupported-version`; `#r=0e30` and `#v=1&r=0e30&r=0e30` are `malformed`; `#v=1&r=0e30` (the payload is `{}`) is `invalid-recipe`
with `required` at `/forge` and at `/steps`; `#v=1&r=0A` is `bad-base64`; `#v=1&r=1!!!!` is `malformed`. The bomb and deep-nesting cases are built by the test.

### 12.6 Attributing errors, coercions

Pipeline `[ hex:decode, fork "\n"/"\n" [ text:upper ] ]` (text of §5.3 form):

```
\ forge-recipe 1
: main ( bytes -- any )
  hex:decode
  recipe:as-bytes "\n" "\n" [
    text:upper
  ] fork
;
```

Ranges: `/steps/0` `[0, 1)`, `/steps/1` `[1, 8)`, `/steps/1/steps/0` `[5, 6)`. Input `610a62ff0a63` (the text of a hex string): the second piece is `62 ff`, not UTF-8, so
`text:upper` fails: `error.code` `E_COERCE`, `error.word` `text:upper`, VM frames `[ bake:main@5, bake:main@7, <console>@0 ]`; `attributeError` takes the first
`bake:main` frame (ip 5) and returns `/steps/1/steps/0`, which is `BakeError.path`. With the one-step pipeline `[ hex:decode, text:upper ]` and input `ff`: `E_COERCE` at `/steps/1`.
With input `6162` the second pipeline succeeds: output `{ kind: "str", text: "AB" }` and `coercions` is `[ { path: "/steps/1", op: "text:upper", from: "bytes", to: "str" } ]`.

### 12.7 Seed vectors (minimum set)

Required entries of the vector files (more are welcome). `enc` is `utf8` unless shown. Errors are the `expect.error`.

| op | params | input | expect |
|---|---|---|---|
| `base64:encode` | | `""` | `""` |
| `base64:encode` | | `f`, `fo`, `foo`, `foob`, `fooba`, `foobar` (RFC 4648 §10) | `Zg==`, `Zm8=`, `Zm9v`, `Zm9vYg==`, `Zm9vYmE=`, `Zm9vYmFy` |
| `base64:encode` | `padding: false` | `f` | `Zg` |
| `base64:encode` | `alphabet: "url"` | hex `fbff` | `-_8=` |
| `base64:encode` | | hex `fbff` | `+/8=` |
| `base64:decode` | | the seven RFC 4648 encodings above | the seven inputs |
| `base64:decode` | | `Zg` (no padding) | `f` |
| `base64:decode` | | `Zm9v\nYmFy` | `foobar` |
| `base64:decode` | `alphabet: "url"` | `-_8` | hex `fbff` |
| `base64:decode` | | `-_8` (url characters, standard alphabet) | error `E_COERCE` |
| `base64:decode` | | `Zg=`, `Zh==`, `Z`, `Zm9v!` | error `E_COERCE` |
| `hex:encode` | | `foobar` | `666f6f626172` |
| `hex:encode` | | `""` | `""` |
| `hex:encode` | `delimiter: "space"` | `foo` | `66 6f 6f` |
| `hex:encode` | `delimiter: "colon"`, `case: "upper"` | hex `ff0a` | `FF:0A` |
| `hex:decode` | | `666f6f` | `foo` |
| `hex:decode` | | `66 6F\n6f` | `foo` |
| `hex:decode` | | `6`, `zz` | error `E_COERCE` |
| `classical:rot` | | `Hello` | `Uryyb` |
| `classical:rot` | `amount: 25` | `abc XYZ` | `zab WXY` |
| `classical:rot` | `amount: 0` | `Hello` | `Hello` |
| `classical:rot` | `amount: 1` | hex `ff41` | hex `ff42` |
| `classical:rot` | | `Grüße, Welt!` | `Teüßr, Jryg!` |
| `classical:rot` | `amount: 26` | `a` | error `E_RECIPE_INVALID` |
| `text:upper` | | `straße` | `STRASSE` |
| `text:lower` | | `ÀB` | `àb` |
| `text:reverse` | | `a😀b` | `b😀a` |
| `text:upper` | | hex `ff` | error `E_COERCE` |
| `regex:test` | `pattern: "^h"` | `Hello` | `{json: false}`; with `flags: "i"`: `{json: true}` |
| `regex:find-all` | `pattern: "\\d+"` | `a1b22` | `{json: [{"start":1,"end":2,"text":"1","groups":[]},{"start":3,"end":5,"text":"22","groups":[]}]}` |
| `regex:find-all` | `pattern: "\\d"` | `😀a1` | `{json: [{"start":2,"end":3,"text":"1","groups":[]}]}` |
| `regex:replace` | `pattern: "(\\w+) (\\w+)"`, `replacement: "$2, $1"` | `John Smith` | `Smith, John` |
| `regex:split` | `pattern: "\\d+"` | `a1b22c` | `{json: ["a","b","c"]}` |
| `regex:split` | `pattern: ","` | `a,b,,c` | `{json: ["a","b","","c"]}` |

### 12.8 Register and return: conformance cases (CR101 to CR138)

The cases of Pipeline JSON v1.1 were first written as a proposal ([RECIPES-1.1.md](RECIPES-1.1.md), section 6). They are kept
here with their numbers and text, as LANGUAGE.md section 16 keeps the FL cases. Each case is a fenced block with the info
string `recipe-case`. Nothing reads that info string: no file under `packages/` or `apps/` reads this document. The first
line of a block is `# CRnnn title`. A block holds sections introduced by a line that starts with `@`; the text after a
section line, up to the next one, is its body. The sections are:

| section | meaning |
|---|---|
| `@catalogue` | always the shipped catalogue (`dist/catalogue.json` of `@forge/ops`). Ops used: `aes:decrypt`, `bytes-slice:take`, `bytes-slice:remove`, `classical:rot`, `hex:decode`, `hex:encode`, `regex:replace`, `regex:test`, `search:count`, `text:upper`, `text:lower`, `text:reverse`. Pins are absent unless a case shows one |
| `@recipe` | pipeline JSON (wrapped for reading; compared as parsed JSON) |
| `@issues` | the issues of `validateRecipe` with pins `ignore`: one per line `severity code path key=value …`, or `none` |
| `@canonical` | the JSON of `canonical(recipe, catalogue)`, compared as `JSON.stringify` text |
| `@text` | the compiled text (`compileRecipe`, no `name`), without line numbers; `@lines` and `@ranges` follow with `StepLine` and `[startIp, endIp)` |
| `@parse` | the input of `parseRecipeText` |
| `@input`, `@output` | the input as `utf8 "…"` or `hex …`, the output as `str "…"` or `bytes hex …` (the text of a bytes output follows) |
| `@error` | `CODE path=… word=… detail.k=v …` of a failed run |

Cases marked **(run)** have a hand-written FL text whose behaviour was checked by running it. Each case is asserted by the
tests named in the index below, which were written with the code (WPs 6.35 to 6.40).

| Case | Title | Asserted by |
|---|---|---|
| CR101 | pipeline M is valid | `packages/recipe/src/registers.test.ts` |
| CR102 | a register name has a pattern and is required | `packages/recipe/src/registers.test.ts` |
| CR103 | closed objects: a register and a return take no other fields | `packages/recipe/src/registers.test.ts` |
| CR104 | a reference to a register that does not exist | `packages/recipe/src/registers.test.ts` |
| CR105 | use before definition, and a reference inside the register's own children | `packages/recipe/src/registers.test.ts` |
| CR106 | a register defined in a closed scope is not visible after it | `packages/recipe/src/registers.test.ts` |
| CR107 | a visible name cannot be bound again | `packages/recipe/src/registers.test.ts` |
| CR108 | sibling scopes may reuse a name | `packages/recipe/src/registers.test.ts` |
| CR109 | a disabled definition: an enabled user is an error, a disabled user is not | `packages/recipe/src/registers.test.ts` |
| CR110 | return is not valid in a container other than an if | `packages/recipe/src/registers.test.ts` |
| CR111 | return is valid at the root and through if branches to any depth | `packages/recipe/src/registers.test.ts` |
| CR112 | unreachable steps are a warning; a branch that ends in a return does not make the rest unreachable | `packages/recipe/src/registers.test.ts` |
| CR113 | a reference is not a value of a fork separator | `packages/recipe/src/registers.test.ts` |
| CR114 | malformed references | `packages/recipe/src/registers.test.ts` |
| CR115 | a reference fills a required parameter, and its constraint is not checked statically | `packages/recipe/src/registers.test.ts` |
| CR116 | the register limit | `packages/recipe/src/registers.test.ts` |
| CR117 | a reference in an op test of an if sees the registers visible at the if | `packages/recipe/src/registers.test.ts` |
| CR118 | normalise and canonical with registers, references and return | `packages/recipe/src/registers.test.ts` |
| CR119 | pipeline M compiles to registers and locals (run) | `packages/recipe/src/v11-compile.test.ts`; `packages/ops/src/recipe.test.ts` |
| CR120 | an if that contains a return is compiled with the core if, and the step map uses line membership (run) | `packages/recipe/src/v11-compile.test.ts`; `packages/ops/src/recipe.test.ts` |
| CR121 | nested ifs with a return are all lowered; an unrelated if keeps recipe:branch (run, runs in CR135) | `packages/recipe/src/v11-compile.test.ts`; `packages/ops/src/recipe.test.ts` |
| CR122 | a disabled return: the if is compiled as in v1, the line numbers do not move (run) | `packages/recipe/src/v11-compile.test.ts` |
| CR123 | a register inside a fork child, and a reference to a regex parameter (run, runs in CR134) | `packages/recipe/src/v11-compile.test.ts`; `packages/ops/src/recipe.test.ts` |
| CR124 | compatibility: a pipeline without the new kinds compiles to the text it has today | `packages/recipe/src/v11-compile.test.ts` |
| CR125 | the text of CR119 parses to the canonical JSON of pipeline M, and back | `packages/recipe/src/v11-compile.test.ts` |
| CR126 | the text of CR120 parses to the canonical JSON of its pipeline, and back | `packages/recipe/src/v11-compile.test.ts` |
| CR127 | structure errors of the new lines | `packages/recipe/src/v11-compile.test.ts` |
| CR128 | a reference to an int parameter, and the lines of an op with several (round trip) | `packages/recipe/src/v11-compile.test.ts` |
| CR129 | a link round trip of pipeline M, with and without a catalogue | `packages/recipe/src/registers.test.ts` |
| CR130 | a literal key still warns, a reference does not | `packages/recipe/src/registers.test.ts` |
| CR131 | pipeline M decrypts the blob (run) | `packages/ops/src/recipe.test.ts`; `packages/worker/src/core.v11.test.ts`; `apps/web/e2e/register-recipe-m.spec.ts` |
| CR132 | a register that supplies an int parameter (run) | `packages/ops/src/recipe.test.ts`; `packages/worker/src/core.v11.test.ts` |
| CR133 | deferred validation: the same pipeline, three failures (run) | `packages/worker/src/core.v11.test.ts`; `apps/web/e2e/register-recipe-m.spec.ts` |
| CR134 | a register per fork piece, as a regex parameter (run) | `packages/ops/src/recipe.test.ts`; `packages/worker/src/core.v11.test.ts` |
| CR135 | return taken, not taken, and from a nested if (run) | `packages/ops/src/recipe.test.ts`; `packages/worker/src/core.v11.test.ts` |
| CR136 | return at the root skips what follows, and keeps the tag of the data (run) | `packages/ops/src/recipe.test.ts`; `packages/worker/src/core.v11.test.ts` |
| CR137 | registers at a pause (specified; the redaction rule of section 4.9) | `packages/worker/src/core.v11.test.ts`; `apps/web/e2e/register-recipe-m.spec.ts`; `packages/worker/src/protocol.test.ts`; `apps/web/src/bake/controller.test.ts` |
| CR138 | steps that never started have no report, and progress ends complete (specified) | `packages/worker/src/core.v11.test.ts` |

#### 12.8.1 Validation (CR101 to CR117)

```recipe-case
# CR101 recipe M is valid
@recipe
{ "forge": 1, "steps": [
  { "kind": "register", "name": "iv",
    "steps": [ { "kind": "op", "op": "bytes-slice:take", "params": { "start": 0, "length": 16 } } ] },
  { "kind": "register", "name": "key",
    "steps": [ { "kind": "op", "op": "bytes-slice:take", "params": { "start": 16, "length": 32 } } ] },
  { "kind": "op", "op": "bytes-slice:remove", "params": { "start": 0, "length": 48 } },
  { "kind": "op", "op": "aes:decrypt",
    "params": { "key": { "ref": "key" }, "iv": { "ref": "iv" }, "mode": "CBC" } } ] }
@issues
none
```

```recipe-case
# CR102 a register name has a pattern and is required
@recipe
{ "forge": 1, "steps": [ { "kind": "register", "name": "IV", "steps": [] },
                         { "kind": "register", "steps": [] } ] }
@issues
error bad-value /steps/0/name constraint="pattern ^[a-z][a-z0-9-]{0,31}$"
error required /steps/1/name field=name
```

```recipe-case
# CR103 closed objects: a register and a return take no other fields
@recipe
{ "forge": 1, "steps": [ { "kind": "register", "name": "a", "steps": [], "extra": 1 },
                         { "kind": "return", "steps": [] } ] }
@issues
error unknown-field /steps/0/extra field=extra
error unknown-field /steps/1/steps field=steps
```

```recipe-case
# CR104 a reference to a register that does not exist
@recipe
{ "forge": 1, "steps": [ { "kind": "op", "op": "aes:decrypt", "params": { "key": { "ref": "k" } } } ] }
@issues
error unknown-register /steps/0/params/key/ref register=k reason=not-defined
```

```recipe-case
# CR105 use before definition, and a reference inside the register's own children
@recipe
{ "forge": 1, "steps": [
  { "kind": "op", "op": "aes:decrypt", "params": { "key": { "ref": "k" } } },
  { "kind": "register", "name": "k", "steps": [
      { "kind": "op", "op": "aes:decrypt", "params": { "key": { "ref": "k" } } } ] } ] }
@issues
error unknown-register /steps/0/params/key/ref register=k reason=not-yet-defined
error unknown-register /steps/1/steps/0/params/key/ref register=k reason=not-yet-defined
```

```recipe-case
# CR106 a register defined in a closed scope is not visible after it
@recipe
{ "forge": 1, "steps": [
  { "kind": "fork", "split": { "value": "\n", "enc": "utf8" }, "join": { "value": "0a", "enc": "hex" },
    "steps": [ { "kind": "register", "name": "k", "steps": [] },
               { "kind": "op", "op": "aes:decrypt", "params": { "key": { "ref": "k" } } } ] },
  { "kind": "op", "op": "aes:decrypt", "params": { "key": { "ref": "k" } } } ] }
@issues
error unknown-register /steps/1/params/key/ref register=k reason=out-of-scope
```

```recipe-case
# CR107 a visible name cannot be bound again
@recipe
{ "forge": 1, "steps": [
  { "kind": "register", "name": "a", "steps": [] },
  { "kind": "register", "name": "a", "steps": [] },
  { "kind": "fork", "split": { "value": "\n", "enc": "utf8" }, "join": { "value": "", "enc": "utf8" },
    "steps": [ { "kind": "register", "name": "a", "steps": [] } ] } ] }
@issues
error duplicate-register /steps/1/name register=a first=/steps/0
error duplicate-register /steps/2/steps/0/name register=a first=/steps/0
```

```recipe-case
# CR108 sibling scopes may reuse a name
@recipe
{ "forge": 1, "steps": [
  { "kind": "if", "test": { "kind": "regex", "pattern": "x" },
    "then": [ { "kind": "register", "name": "a", "steps": [] } ],
    "else": [ { "kind": "register", "name": "a", "steps": [] } ] },
  { "kind": "fork", "split": { "value": "\n", "enc": "utf8" }, "join": { "value": "0a", "enc": "hex" },
    "steps": [ { "kind": "register", "name": "a", "steps": [] } ] } ] }
@issues
none
```

```recipe-case
# CR109 a disabled definition: an enabled user is an error, a disabled user is not
@recipe
{ "forge": 1, "steps": [
  { "kind": "register", "name": "a", "disabled": true, "steps": [] },
  { "kind": "op", "op": "aes:decrypt", "params": { "key": { "ref": "a" } } },
  { "kind": "op", "op": "aes:decrypt", "disabled": true, "params": { "key": { "ref": "a" } } } ] }
@issues
error unknown-register /steps/1/params/key/ref register=a reason=disabled
@recipe
{ "forge": 1, "steps": [
  { "kind": "register", "name": "a", "disabled": true, "steps": [] },
  { "kind": "register", "name": "a", "steps": [] } ] }
@issues
none
```

The enabled step at index 1 sees only definitions made by enabled steps, and the one at index 0 is disabled, so it gets `disabled` as the reason. The disabled step at index 2 sees all definitions and is fine. In the second pipeline the enabled `a` is not a duplicate, because duplicates are checked among enabled definitions only.

```recipe-case
# CR110 return is not valid in a container other than an if
@recipe
{ "forge": 1, "steps": [
  { "kind": "fork", "split": { "value": "\n", "enc": "utf8" }, "join": { "value": "0a", "enc": "hex" },
    "steps": [ { "kind": "return" } ] },
  { "kind": "subsection", "pattern": "a", "steps": [
      { "kind": "if", "test": { "kind": "regex", "pattern": "x" }, "then": [ { "kind": "return" } ] } ] },
  { "kind": "repeat", "times": 2, "steps": [ { "kind": "return" } ] },
  { "kind": "register", "name": "a", "steps": [ { "kind": "return" } ] } ] }
@issues
error bad-position /steps/0/steps/0 kind=return container=/steps/0 containerKind=fork
error bad-position /steps/1/steps/0/then/0 kind=return container=/steps/1 containerKind=subsection
error bad-position /steps/2/steps/0 kind=return container=/steps/2 containerKind=repeat
error bad-position /steps/3/steps/0 kind=return container=/steps/3 containerKind=register
```

```recipe-case
# CR111 return is valid at the root and through if branches to any depth
@recipe
{ "forge": 1, "steps": [
  { "kind": "if", "test": { "kind": "regex", "pattern": "a" },
    "then": [ { "kind": "if", "test": { "kind": "regex", "pattern": "b" },
                "then": [ { "kind": "return" } ],
                "else": [ { "kind": "op", "op": "text:upper" } ] } ],
    "else": [ { "kind": "return" } ] },
  { "kind": "return" } ] }
@issues
none
```

```recipe-case
# CR112 unreachable steps are a warning; a branch that ends in a return does not make the rest unreachable
@recipe
{ "forge": 1, "steps": [
  { "kind": "if", "test": { "kind": "regex", "pattern": "a" }, "then": [ { "kind": "return" } ] },
  { "kind": "op", "op": "text:upper" },
  { "kind": "return" },
  { "kind": "comment", "text": "after" },
  { "kind": "op", "op": "text:lower", "disabled": true },
  { "kind": "op", "op": "text:reverse" } ] }
@issues
warning unreachable-step /steps/5 after=/steps/2
```

```recipe-case
# CR113 a reference is not a value of a fork separator
@recipe
{ "forge": 1, "steps": [
  { "kind": "register", "name": "sep", "steps": [] },
  { "kind": "fork", "split": { "ref": "sep" }, "join": { "value": "", "enc": "utf8" }, "steps": [] } ] }
@issues
error bad-value /steps/1/split constraint="register references go in op parameters"
```

```recipe-case
# CR114 malformed references
@recipe
{ "forge": 1, "steps": [
  { "kind": "register", "name": "a", "steps": [] },
  { "kind": "op", "op": "aes:decrypt", "params": { "key": { "ref": 5 }, "iv": { "ref": "A" } } },
  { "kind": "op", "op": "aes:decrypt", "params": { "key": { "ref": "a", "x": 1 } } } ] }
@issues
error type /steps/1/params/key/ref expected="a string"
error bad-value /steps/1/params/iv/ref constraint="pattern ^[a-z][a-z0-9-]{0,31}$"
error unknown-field /steps/2/params/key/x field=x
```

```recipe-case
# CR115 a reference fills a required parameter, and its constraint is not checked statically
@recipe
{ "forge": 1, "steps": [
  { "kind": "register", "name": "n", "steps": [ { "kind": "op", "op": "search:count", "params": { "pattern": "a" } } ] },
  { "kind": "op", "op": "classical:rot", "params": { "amount": { "ref": "n" } } },
  { "kind": "op", "op": "aes:decrypt", "params": { "key": { "ref": "n" } } } ] }
@issues
none
```

`classical:rot` takes an `int[0..25]`: a literal 26 is `bad-param` (§12.4), a reference to any register is accepted and checked at run time (CR133). `aes:decrypt` has a required `key`, so no `missing-param`.

```recipe-case
# CR116 the register limit
@recipe
(65 root steps; step i is { "kind": "register", "name": "r<i+1>", "steps": [] }, so r1 to r65)
@issues
error limit /steps/64 limit=maxRegisters max=64
```

```recipe-case
# CR117 a reference in an op test of an if sees the registers visible at the if
@recipe
{ "forge": 1, "steps": [
  { "kind": "if", "test": { "kind": "op", "op": "regex:test", "params": { "pattern": { "ref": "p" } } }, "then": [] },
  { "kind": "register", "name": "p", "steps": [] },
  { "kind": "if", "test": { "kind": "op", "op": "regex:test", "params": { "pattern": { "ref": "p" } } }, "then": [] } ] }
@issues
error unknown-register /steps/0/test/params/pattern/ref register=p reason=not-yet-defined
```

#### 12.8.2 Normal forms (CR118)

```recipe-case
# CR118 normalise and canonical with registers, references and return
@recipe
{ "steps": [
  { "disabled": false, "kind": "register", "note": "", "name": "p",
    "steps": [ { "params": { "length": 2, "start": 0 }, "op": "bytes-slice:take", "kind": "op" } ] },
  { "kind": "if", "test": { "pattern": "x", "kind": "regex" },
    "then": [ { "kind": "return", "breakpoint": false, "disabled": false } ] },
  { "op": "regex:replace", "kind": "op", "params": { "replacement": "-", "pattern": { "ref": "p" } } } ],
  "forge": 1 }
@canonical
{"forge":1,"steps":[{"kind":"register","name":"p","steps":[{"kind":"op","op":"bytes-slice:take","params":{"start":0,"length":2,"each-line":false}}]},{"kind":"if","test":{"kind":"regex","pattern":"x"},"then":[{"kind":"return"}]},{"kind":"op","op":"regex:replace","params":{"pattern":{"ref":"p"},"replacement":"-","flags":""}}]}
```

`normalise` alone gives the same without `each-line` and `flags`, with `params` keys sorted (`length`, `start`; `pattern`, `replacement`). The reference is untouched in both forms.

#### 12.8.3 JSON to FL (CR119 to CR124)

```recipe-case
# CR119 recipe M compiles to registers and locals (run)
@recipe
(recipe M, CR101)
@text
\ forge-recipe 1
: main ( bytes -- any )
  [
    0 16 false bytes-slice:take
  ] recipe:peek :> $iv
  [
    16 32 false bytes-slice:take
  ] recipe:peek :> $key
  0 48 false bytes-slice:remove
  $key $iv "CBC" "pkcs7" #[ ] aes:decrypt
;
@lines
/steps/0 3-5 register
/steps/0/steps/0 4-4 op
/steps/1 6-8 register
/steps/1/steps/0 7-7 op
/steps/2 9-9 op
/steps/3 10-10 op
@ranges
/steps/0 [0, 8)
/steps/0/steps/0 [1, 5)
/steps/1 [8, 16)
/steps/1/steps/0 [9, 13)
/steps/2 [16, 20)
/steps/3 [20, 26)
```

The loaded word has 27 instructions (`ret` at 26). `$key` and `$iv` are `local` instructions, `:> ` is a `bind` on the close line of its register.

```recipe-case
# CR120 an if that contains a return is compiled with the core if, and the step map uses line membership (run)
@recipe
{ "forge": 1, "steps": [
  { "kind": "op", "op": "hex:decode" },
  { "kind": "if", "test": { "kind": "regex", "pattern": "^a" },
    "then": [ { "kind": "op", "op": "hex:encode", "params": { "delimiter": "none", "case": "upper" } },
              { "kind": "return" } ] },
  { "kind": "op", "op": "text:reverse" } ] }
@text
\ forge-recipe 1
: main ( bytes -- any )
  hex:decode
  recipe:as-bytes dup "^a" "" "utf8" recipe:matches [
    "none" "upper" hex:encode
    core:exit
  ] [
  ] if
  text:reverse
;
@lines
/steps/0 3-3 op
/steps/1 4-8 if
/steps/1/then/0 5-5 op
/steps/1/then/1 6-6 return
/steps/2 9-9 op
@ranges
/steps/0 [0, 1)
/steps/1 [1, 13)
/steps/1/then/0 [8, 11)
/steps/1/then/1 [11, 12)
/steps/2 [13, 14)
```

The loaded word has 15 instructions (`ret` at 14): `0 call hex:decode`, `1 call recipe:as-bytes`, `2 stack dup`, `3 to 5` the three literals, `6 call recipe:matches`, `7 jumpf` (line 8), `8 to 10` the literals and `hex:encode`, `11 exit` (line 6), `12 jump` (line 8), `13 call text:reverse`, `14 ret`. The rule of §5.5 would give both children the range `[7, 7)`. `events`: `0: - | /steps/0`; `1: /steps/0 | /steps/1`; `8: - | /steps/1/then/0`; `11: /steps/1/then/0 | /steps/1/then/1`; `12: /steps/1/then/1 | -`; `13: /steps/1 | /steps/2`; `14: /steps/2 | -`. `breakpoints` for a `breakpoint: true` on the return: `[ { "word": "bake:main", "ip": 11 } ]`.

```recipe-case
# CR121 nested ifs with a return are all lowered; an unrelated if keeps recipe:branch (run, bakes in CR135)
@recipe
{ "forge": 1, "steps": [
  { "kind": "op", "op": "hex:decode" },
  { "kind": "if", "test": { "kind": "regex", "pattern": "^a" },
    "then": [ { "kind": "if", "test": { "kind": "regex", "pattern": "b$" },
                "then": [ { "kind": "op", "op": "hex:encode", "params": { "delimiter": "none", "case": "upper" } },
                          { "kind": "return" } ] },
              { "kind": "op", "op": "text:upper" } ] },
  { "kind": "if", "test": { "kind": "regex", "pattern": "z" }, "then": [ { "kind": "op", "op": "text:lower" } ] },
  { "kind": "op", "op": "hex:encode" } ] }
@text
\ forge-recipe 1
: main ( bytes -- any )
  hex:decode
  recipe:as-bytes dup "^a" "" "utf8" recipe:matches [
    recipe:as-bytes dup "b$" "" "utf8" recipe:matches [
      "none" "upper" hex:encode
      core:exit
    ] [
    ] if
    text:upper
  ] [
  ] if
  recipe:as-bytes [ "z" "" "utf8" recipe:matches ] [
    text:lower
  ] [
  ] recipe:branch
  "none" "lower" hex:encode
;
```

```recipe-case
# CR122 a disabled return: the if is compiled as in v1, the line numbers do not move (run)
@recipe
(the recipe of CR120 with "disabled": true on the return)
@text
\ forge-recipe 1
: main ( bytes -- any )
  hex:decode
  recipe:as-bytes [ "^a" "" "utf8" recipe:matches ] [
    "none" "upper" hex:encode
    \ ~ core:exit
  ] [
  ] recipe:branch
  text:reverse
;
@lines
/steps/1 4-8 if
/steps/1/then/1 6-6 return
```

```recipe-case
# CR123 a register inside a fork child, and a reference to a regex parameter (run, bakes in CR134)
@recipe
{ "forge": 1, "steps": [
  { "kind": "fork", "split": { "value": "\n", "enc": "utf8" }, "join": { "value": "0a", "enc": "hex" },
    "steps": [
      { "kind": "register", "name": "pat",
        "steps": [ { "kind": "op", "op": "bytes-slice:take", "params": { "start": 0, "length": 2 } } ] },
      { "kind": "op", "op": "bytes-slice:remove", "params": { "start": 0, "length": 3 } },
      { "kind": "op", "op": "regex:replace", "params": { "pattern": { "ref": "pat" }, "replacement": "-" } } ] } ] }
@text
\ forge-recipe 1
: main ( bytes -- any )
  recipe:as-bytes "\n" #[ 0a ] [
    [
      0 2 false bytes-slice:take
    ] recipe:peek :> $pat
    0 3 false bytes-slice:remove
    $pat "-" "" regex:replace
  ] fork
;
```

```recipe-case
# CR124 compatibility: a recipe without the new kinds compiles to the text it has today
@recipe
(the recipe of RECIPES.md section 12.2, "Demo")
@text
(exactly the 21 lines of RECIPES.md section 12.2, byte for byte; the ranges of section 12.2 are unchanged
 by the line-membership rule)
```

#### 12.8.4 Text and JSON (CR125 to CR128)

```recipe-case
# CR125 the text of CR119 parses to the canonical JSON of recipe M, and back
@parse
(the @text of CR119)
@canonical
{"forge":1,"steps":[{"kind":"register","name":"iv","steps":[{"kind":"op","op":"bytes-slice:take","params":{"start":0,"length":16,"each-line":false}}]},{"kind":"register","name":"key","steps":[{"kind":"op","op":"bytes-slice:take","params":{"start":16,"length":32,"each-line":false}}]},{"kind":"op","op":"bytes-slice:remove","params":{"start":0,"length":48,"each-line":false}},{"kind":"op","op":"aes:decrypt","params":{"key":{"ref":"key"},"iv":{"ref":"iv"},"mode":"CBC","padding":"pkcs7","aad":{"value":"","enc":"hex"}}}]}
```

`compileRecipe` of that JSON returns the text of CR119 again.

```recipe-case
# CR126 the text of CR120 parses to the canonical JSON of its recipe, and back
@parse
(the @text of CR120)
@canonical
{"forge":1,"steps":[{"kind":"op","op":"hex:decode"},{"kind":"if","test":{"kind":"regex","pattern":"^a"},"then":[{"kind":"op","op":"hex:encode","params":{"delimiter":"none","case":"upper"}},{"kind":"return"}]},{"kind":"op","op":"text:reverse"}]}
```

```recipe-case
# CR127 structure errors of the new lines
@parse
\ forge-recipe 1
: main ( bytes -- any )
  recipe:as-bytes [ "^a" "" "utf8" recipe:matches ] [
    text:upper
  ] [
  ] if
;
@issues
bad-value /steps/0 constraint="block structure" line=6
@parse
\ forge-recipe 1
: main ( bytes -- any )
  [
    text:upper
  ] recipe:peek :> $IV
;
@issues
bad-value /steps/0/name constraint="pattern ^[a-z][a-z0-9-]{0,31}$" line=5
@parse
\ forge-recipe 1
: main ( bytes -- any )
  [
    text:upper
;
@issues
bad-value /steps/0 constraint="block structure"
@parse
\ forge-recipe 1
: main ( bytes -- any )
  1 core:exit
;
@issues
bad-value /steps/0 line=3
```

The first text has the closer `if` without `dup`; the second a name outside the pattern; the third an unterminated register; the fourth an atom before `core:exit`.

```recipe-case
# CR128 a reference to an int parameter, and the lines of an op with several (round trip)
@recipe
{ "forge": 1, "steps": [
  { "kind": "register", "name": "n", "steps": [ { "kind": "op", "op": "search:count", "params": { "pattern": "a" } } ] },
  { "kind": "op", "op": "classical:rot", "params": { "amount": { "ref": "n" } } } ] }
@text
\ forge-recipe 1
: main ( bytes -- any )
  [
    "a" "string" false search:count
  ] recipe:peek :> $n
  $n classical:rot
;
```

`parseRecipeText` of this text returns `canonical(recipe)`: the `$n` group is accepted for the `int` parameter `amount` and becomes `{ "ref": "n" }`.

#### 12.8.5 Share (CR129 and CR130)

```recipe-case
# CR129 a link round trip of recipe M, with and without a catalogue
@recipe
(recipe M, CR101; the input is the 64 bytes of CR131 with ie hex)
@issues
(encodeShare: ok, fragment starts "v=1&r=", warnings none; decodeShare: the recipe deep-equals normalise(recipe),
 the input and ie hex come back; with a catalogue the op steps carry pins and the references are untouched)
```

```recipe-case
# CR130 a literal key still warns, a reference does not
@recipe
{ "forge": 1, "steps": [
  { "kind": "op", "op": "aes:decrypt",
    "params": { "key": { "value": "000102030405060708090a0b0c0d0e0f", "enc": "hex" } } } ] }
@issues
(encodeShare warnings) warning secret-in-url /steps/0/params/key param=key
@recipe
{ "forge": 1, "steps": [ { "kind": "register", "name": "k", "steps": [] },
  { "kind": "op", "op": "aes:decrypt", "params": { "key": { "ref": "k" } } } ] }
@issues
(encodeShare warnings) none
```

#### 12.8.6 Run, pauses and progress (CR131 to CR138)

The input of CR131 is the blob `iv ++ key ++ ciphertext`, built with `aes:encrypt` (AES-256-CBC, PKCS#7) from the plaintext `attack at dawn`:

```
iv  = a0a1a2a3a4a5a6a7a8a9aaabacadaeaf
key = 000102030405060708090a0b0c0d0e0f101112131415161718191a1b1c1d1e1f
ct  = 6f498b8b870a0d8175f26312b99705c8
```

```recipe-case
# CR131 recipe M decrypts the blob (run)
@recipe
(recipe M, CR101)
@input
hex a0a1a2a3a4a5a6a7a8a9aaabacadaeaf000102030405060708090a0b0c0d0e0f101112131415161718191a1b1c1d1e1f6f498b8b870a0d8175f26312b99705c8
@output
bytes 61747461636b206174206461776e
(text "attack at dawn")
```

```recipe-case
# CR132 a register that supplies an int parameter (run)
@recipe
(the recipe of CR128)
@input
utf8 "banana"
@output
bytes 656471647164
(text "edqdqd": three letters a, so rot 3)
```

```recipe-case
# CR133 deferred validation: the same recipe, three failures (run)
@recipe
(the recipe of CR128)
@input
utf8 "aaaaaaaaaaaaaaaaaaaaaaaaaa"
@error
E_PARAM_INVALID path=/steps/1 word=classical:rot detail.param=amount detail.constraint=[0..25] detail.value=26 detail.register=n
@recipe
{ "forge": 1, "steps": [
  { "kind": "register", "name": "n",
    "steps": [ { "kind": "op", "op": "bytes-slice:take", "params": { "start": 0, "length": 1 } } ] },
  { "kind": "op", "op": "classical:rot", "params": { "amount": { "ref": "n" } } } ] }
@input
utf8 "banana"
@error
E_TYPE path=/steps/1 word=classical:rot detail.param=amount detail.expected=int detail.actual=bytes detail.register=n
@recipe
{ "forge": 1, "steps": [
  { "kind": "register", "name": "p",
    "steps": [ { "kind": "op", "op": "bytes-slice:take", "params": { "start": 0, "length": 1 } } ] },
  { "kind": "op", "op": "bytes-slice:remove", "params": { "start": 0, "length": 2 } },
  { "kind": "op", "op": "regex:replace", "params": { "pattern": { "ref": "p" }, "replacement": "-" } } ] }
@input
utf8 "(:xxabxx"
@error
E_PARAM_INVALID path=/steps/2 word=regex:replace detail.param=pattern detail.constraint=regex detail.register=p
```

The step paths come from the pipeline frame of `ForgeError.frames` as in §5.7 (the frame of `bake:main` is the first, `bake:main@9` in the first run). The `detail` keys other than `register` are what the FL runtime reports **(run)**; `register` is added by the runner.

```recipe-case
# CR134 a register per fork piece, as a regex parameter (run)
@recipe
(the recipe of CR123)
@input
utf8 "ab:xxabxx\ncd:yycdyy"
@output
bytes 78782d78780a79792d7979
(text "xx-xx\nyy-yy": each piece takes its own two-character pattern)
```

```recipe-case
# CR135 return taken, not taken, and from a nested if (run)
@recipe
(the recipe of CR120)
@input
utf8 "6162"
@output
str "6162"
@input
utf8 "6362"
@output
str "bc"
@recipe
(the recipe of CR121)
@input
utf8 "6162"
@output
str "6162"
@input
utf8 "6161"
@output
str "4141"
@input
utf8 "6263"
@output
str "6263"
```

The first input of the CR120 pipeline decodes to `ab`, matches `^a`, and is returned as upper-case hex without reaching `text:reverse`; the second decodes to `cb`, does not match, and goes on to `text:reverse` (`bc`). For CR121: `ab` matches `^a` and `b$`, so it returns at once; `aa` matches `^a` only, so `text:upper` runs, then the last `hex:encode`; `bc` matches neither.

```recipe-case
# CR136 return at the root skips what follows, and keeps the tag of the data (run)
@recipe
{ "forge": 1, "steps": [ { "kind": "op", "op": "hex:decode" }, { "kind": "return" }, { "kind": "op", "op": "text:upper" } ] }
@input
utf8 "6162"
@output
bytes 6162
(text "ab")
@issues
warning unreachable-step /steps/2 after=/steps/1
```

```recipe-case
# CR137 registers at a pause (specified; the redaction rule of section 4.9)
@recipe
(recipe M, CR101, with "breakpoint": true on /steps/3, bake with debug: {})
@input
(the blob of CR131)
@paused
path=/steps/3 reason=breakpoint registers=[
  { name: "iv",  path: "/steps/0", value: { kind: "other", tag: "bytes", repr: "<redacted>" } },
  { name: "key", path: "/steps/1", value: { kind: "other", tag: "bytes", repr: "<redacted>" } } ]
@recipe
(the recipe of CR123, "breakpoint": true on /steps/0/steps/1, debug: {})
@input
utf8 "ab:xxabxx\ncd:yycdyy"
@paused
path=/steps/0/steps/1 reason=breakpoint registers=[
  { name: "pat", path: "/steps/0/steps/0", value: { kind: "bytes", text: "ab" } } ]
(and again before the second piece, with pat = "cd")
```

Both registers of pipeline M are secret because `iv` and `key` of `aes:decrypt` are declared `key`. `pat` feeds a `regex` parameter, so it is shown. The pause of the second pipeline repeats for each piece.

```recipe-case
# CR138 steps that never started have no report, and progress ends complete (specified)
@recipe
(the recipe of CR120)
@input
utf8 "6162"
@output
str "6162"
@steps
/steps/0 runs=1; /steps/1 runs=1; /steps/1/then/0 runs=1; /steps/1/then/1 runs=1
(no entry for /steps/2)
@progress
final: done=3 total=3
```

### 12.9 Slots, ext parameters, named inputs and packs: conformance cases (CR201 to CR268)

The cases of Pipeline JSON v1.2 were first written as a proposal ([RECIPES-1.2.md](RECIPES-1.2.md), section 15). They are kept here with their
numbers, as §12.8 keeps CR101 to CR138, and each is a fenced block with the info string `recipe-case`. As in §12.8, **no file reads that
info string**: the blocks are the specification of each case, and each case is asserted by the hand-written tests named in the index below,
which cite the case numbers. The first line of a block is `# CRnnn title`, and a block may cover a pair of cases (CR209 and CR210, CR220 to
CR222, CR224 and CR225). The sections of §12.8 apply (`@catalogue`, `@recipe`, `@issues`, `@canonical`, `@text`, `@lines`, `@parse`,
`@input`, `@output`, `@error`), and a block may repeat a `@recipe` with the sections that follow it (each `@issues` belongs to the `@recipe`
above it). Sections added by v1.2:

| section | meaning |
|---|---|
| `@issues-bare` | the issues of `validateRecipe` given **no catalogue** (or no `packs`), where they differ from `@issues` |
| `@normalised` | the JSON of `normalise(recipe)`, compared as `JSON.stringify` text |
| `@errors` | one line per input text of a parse failure: the code, `constraint` and `line` |
| `@generate` | how a pipeline too large to print is built |
| `@check` | the assertions of a case whose data is not a pipeline (a link, a run, a catalogue, a vector): one per line |

The catalogues of these cases are named in `@catalogue`:

| name | what it is |
|---|---|
| `slots` | the shipped catalogue plus a hand-written fixture with arbitrary hashes (`slotCatalogue`, `packages/recipe/test/helpers.ts`), whose ops are the table below |
| `conversions` | `slots` plus `Catalogue.conversions` (`packages/recipe/test/conversions-fixture.ts`): `table` to `relation` by `relix:from`, `relation` to `table` by `relix:run` with `atEnd` |
| `ext` | a catalogue with an `ext` parameter (`table:filter`, `expr:ext{relix-expr}`) |
| `shipped` | `dist/catalogue.json` of `@forge/ops` |

| op | signature | notes |
|---|---|---|
| `input:tab` | `( any tab:str -- bytes )` | the core source |
| `relix:input` | `( any tab:str format:choice{csv\|tsv\|json\|ndjson}=csv header:bool=true -- ext{relation} )` | a source |
| `relix:recur` | `( any name:str -- ext{relation} )` | a source, valid only in a `step` lane |
| `relix:select`, `relix:group`, `relix:sort` | `( ext{relation} param:ext{relix-expr} -- ext{relation} )` | unary |
| `relix:theta-join`, `relix:left-join` | `( left:ext{relation} right:ext{relation} on:ext{relix-expr} -- ext{relation} )` | binary, `slot: "right"` |
| `relix:union` | `( left:ext{relation} right:ext{relation} -- ext{relation} )` | binary, `slot: "right"`, no other parameter |
| `relix:fix` | `( base:ext{relation} step:ext{relation} name:str -- ext{relation} )` | base-and-step, `slot: "step"` |
| `relix:from`, `relix:run` | `( ext{table} name:str="" -- ext{relation} )`, `( ext{relation} limit:int[0..]=0 -- ext{table} )` | the conversions of §5.3 |
| `csv:parse` | `( bytes -- ext{table} )` | |
| `table:filter` | `( ext{table} expr:ext{relix-expr} -- ext{table} )` | ext parameter |
| `table:to-json` | `( ext{table} -- str )` | |
| `fx:cat` | `( str right:str -- str )` | `slot: "right"`; a fixture binary op whose word is the core `cat` |
| `fx:then` | `( str step:str -- str )` | `slot: "step"`; a fixture base-and-step op whose word is the core `cat` |

Cases marked **(run)** have a hand-written FL text whose behaviour was checked by running it, in `packages/ops/src/recipe.test.ts` and in
`slots-compile.test.ts` on the full bundle. Cases marked **(fixture)** run on a fixture primitive in the worker tests, because the Relix engine is
not part of the pipeline layer. Where the fold-in found that the code differs from the proposal, the block describes the code (Appendix B.13): the
depth of CR216 (seven nested slot steps, not eight) and the `pipe` values of CR211 (`base` is a value) are the two that changed a number or a list.

**Index.** "Asserted by" names the test files; every one of them cites the case number in the name or the body of its test.

| Case | Title | Asserted by |
|---|---|---|
| CR201 | the orders pipeline, pipe left | `packages/recipe/src/v12.test.ts`; `packages/recipe/src/slots-compile.test.ts` |
| CR202 | the same pipeline, pipe right | `packages/recipe/src/v12.test.ts` |
| CR203 | a join with no pipe, first step | `packages/recipe/src/v12.test.ts` |
| CR204 | no pipe after other steps | `packages/recipe/src/v12.test.ts` |
| CR205 | `pipe: "left"` and a `left` lane | `packages/recipe/src/v12.test.ts` |
| CR206 | `pipe: "left"` and no `right` lane; no pipe and one lane | `packages/recipe/src/v12.test.ts` |
| CR207 | a binary op with no slot keys | `packages/recipe/src/v12.test.ts` |
| CR208 | an empty lane; a lane of only a comment | `packages/recipe/src/v12.test.ts` |
| CR209 | slot keys on a unary op | `packages/recipe/src/v12.test.ts` |
| CR210 | the slot parameter in `params` (in the block of CR209) | `packages/recipe/src/v12.test.ts` |
| CR211 | `pipe` that is not left, right or base; a slot that is not an object | `packages/recipe/src/v12.test.ts` |
| CR212 | a slot with no `steps`, and with an extra key | `packages/recipe/src/v12.test.ts` |
| CR213 | `return` in a lane, in an `if` in a lane, and after the join | `packages/recipe/src/v12.test.ts` |
| CR214 | registers and lanes: visibility | `packages/recipe/src/v12.test.ts` |
| CR215 | the same register name in both lanes; a name visible at the step | `packages/recipe/src/v12.test.ts` |
| CR216 | seven nested slot steps are valid, eight are a `limit` | `packages/recipe/src/v12.test.ts`; `packages/recipe/src/slots-compile.test.ts` |
| CR217 | slot keys in an op test | `packages/recipe/src/v12.test.ts` |
| CR218 | a disabled slot step is still checked | `packages/recipe/src/v12.test.ts` |
| CR219 | lane steps count toward 500 | `packages/recipe/src/v12.test.ts`; `packages/recipe/src/slots-compile.test.ts` |
| CR220 | an ext parameter, a string | `packages/recipe/src/ext.test.ts` |
| CR221 | an ext parameter that is a number or an object (in the block of CR220) | `packages/recipe/src/ext.test.ts` |
| CR222 | an ext string of 4096 and of 4097 code points (in the block of CR220) | `packages/recipe/src/ext.test.ts` |
| CR223 | an ext string with a lone surrogate | `packages/recipe/src/ext.test.ts` |
| CR224 | a register supplies an ext parameter | `packages/recipe/src/ext.test.ts` |
| CR225 | a grammar error in an ext string is valid statically (in the block of CR224) | `packages/recipe/src/ext.test.ts` |
| CR226 | a pack op, pack off, with and without `packs` | `packages/recipe/src/rw6.test.ts` |
| CR227 | a pack op, pack on; pin equal, in `previousHashes`, and unknown | `packages/recipe/src/rw6.test.ts`; `packages/recipe/src/rw7.test.ts` |
| CR228 | decoding a link whose only errors are `pack-not-enabled` | `packages/recipe/src/rw6.test.ts` |
| CR229 | `normalise` and `canonical` with slots | `packages/recipe/src/v12.test.ts` |
| CR230 | an ext string is kept as written | `packages/recipe/src/ext.test.ts`; `packages/recipe/src/v12.test.ts` |
| CR231 | a v1.1 pipeline compiles to the text it has today | `packages/recipe/src/slots-compile.test.ts` |
| CR232 | compile `pipe: "left"` (run) | `packages/recipe/src/slots-compile.test.ts`; `packages/ops/src/recipe.test.ts` |
| CR233 | compile `pipe: "right"` (run) | `packages/recipe/src/slots-compile.test.ts`; `packages/ops/src/recipe.test.ts` |
| CR234 | compile no pipe (run) | `packages/recipe/src/slots-compile.test.ts`; `packages/ops/src/recipe.test.ts` |
| CR235 | a register inside a lane; a reference from a lane (run) | `packages/recipe/src/slots-compile.test.ts`; `packages/ops/src/recipe.test.ts` |
| CR236 | the text of CR232 to CR235 parses to the canonical JSON, and back | `packages/recipe/src/slots-compile.test.ts`; `packages/recipe/src/rl6.test.ts` |
| CR237 | structure errors of the slot lines | `packages/recipe/src/slots-compile.test.ts` |
| CR238 | a disabled slot step, and a breakpoint on one | `packages/recipe/src/slots-compile.test.ts` |
| CR239 | a link round trip with `n` and `t` | `packages/recipe/src/rw6.test.ts` |
| CR240 | tab bundle errors | `packages/recipe/src/rw6.test.ts` |
| CR241 | a link with `n` and `t` opened by a v1.1 reader | `packages/recipe/src/rw6.test.ts` |
| CR242 | a run with two inputs (fixture) | `packages/worker/src/inputs.test.ts`; `packages/ops/src/recipe.test.ts` |
| CR243 | a missing tab, early and at run time (fixture) | `packages/worker/src/inputs.test.ts` |
| CR244 | invalid `inputs`: duplicate, too many, a bad name | `packages/worker/src/inputs.test.ts` |
| CR245 | the per-step schema (fixture) | `packages/worker/src/inputs.test.ts` |
| CR246 | `dataInfo` at a pause (fixture) | `packages/worker/src/inputs.test.ts` |
| CR247 | a vector with `setup` and `finish` | `packages/worker/src/vectors.test.ts`; `packages/worker/test/vectors.test.ts`; `packages/ops/vocab/vectors.test.ts` |
| CR248 | the error path of a vector with `setup` | `packages/worker/src/vectors.test.ts`; `packages/worker/test/vectors.test.ts` |
| CR249 | a vector with `setup`, `finish` and slots may be an example, and `buildHelp` copies the fields | `packages/ops/src/help.test.ts`; `packages/ops/vocab/vectors.test.ts` |
| CR250 | a binary-op vector with a lane and `inputs` | `packages/worker/src/vectors.test.ts`; `packages/worker/test/vectors.test.ts`; `packages/ops/vocab/vectors.test.ts` |
| CR251 | the pin cases of CR227 under `strict` | `packages/recipe/src/rw7.test.ts` |
| CR252 | `previousHashes` limits: five entries, a malformed hash, equal to `hash` | `packages/ops/src/catalogue-slots.test.ts` |
| CR253 | `relix:fix` with `pipe: "base"`, a `step` lane with `relix:recur` and an inner join | `packages/recipe/src/v12.test.ts` |
| CR254 | a lane in both slots: first step, and after other steps | `packages/recipe/src/v12.test.ts` |
| CR255 | `pipe: "step"`; `pipe: "base"` on a binary op; `pipe: "left"` on a base-and-step op | `packages/recipe/src/v12.test.ts` |
| CR256 | a base-and-step op with no `step` lane, with no slot keys, with an empty `step` lane | `packages/recipe/src/v12.test.ts` |
| CR257 | keys of both families; the piped `base` also present; `step` in `params` | `packages/recipe/src/v12.test.ts` |
| CR258 | `relix:recur` outside a `step` slot, and inside one at depth | `packages/recipe/src/v12.test.ts` |
| CR259 | a `return` in a `step` lane; registers visible in both lanes of a base-and-step op | `packages/recipe/src/v12.test.ts` |
| CR260 | compile base-and-step: `pipe: "base"` and no pipe, with `fx:then` (run) | `packages/recipe/src/slots-compile.test.ts`; `packages/ops/src/recipe.test.ts` |
| CR261 | the text of CR260 parses to the canonical JSON and back; `[swap]` on a base-and-step op | `packages/recipe/src/slots-compile.test.ts` |
| CR262 | `input:tab` as the first step and in a lane | `packages/recipe/src/v12.test.ts`; `packages/worker/src/inputs.test.ts` |
| CR263 | `relix:input` followed by Parse CSV | `packs/relix/test/interchange.test.ts` |
| CR264 | the lift and the end-of-pipeline run are inserted, marked `@implicit` and dropped on parse | `packages/recipe/src/slots-compile.test.ts` |
| CR265 | vectors for Relix ops | `packages/worker/src/vectors.test.ts`; `packages/worker/test/vectors.test.ts`; `packages/ops/vocab/vectors.test.ts` |
| CR266 | a run inserted before a table op in mid-pipeline, and `StepReport.implicit` | `packages/recipe/src/slots-compile.test.ts`; `packages/worker/src/inputs.test.ts`; `packs/relix/test/interchange.test.ts` |
| CR267 | `needsHardKill` of a `hardKill` primitive, and of a pipeline whose only hard-kill word is the implicit run | `packages/ops/src/catalogue-slots.test.ts`; `packages/recipe/src/slots-compile.test.ts` |
| CR268 | a slot parameter named neither `right` nor `step` fails `buildCatalogue` | `packages/ops/src/catalogue-slots.test.ts` |

CR263 is the one case without a test that runs its pipeline. The validator half (the pipeline is valid, because the validator tracks no types) follows
from the rules of §3.7, and the run-time half, a relation arriving at a word whose data input is `bytes` or `str`, is the `E_TYPE` that
`packs/relix/test/interchange.test.ts` asserts for `relix:inline` followed by `hex:encode`.

```recipe-case
# CR201 the orders recipe, pipe left
@catalogue
slots
@recipe
{ "forge": 1, "steps": [
  {"kind": "op", "op": "input:tab", "params": {"tab": "orders.b64"}},
  {"kind": "op", "op": "base64:decode"},
  {"kind": "op", "op": "csv:parse"},
  {"kind": "op", "op": "relix:select", "params": {"cond": "status = 'paid'"}},
  {"kind": "op", "op": "relix:theta-join", "params": {"on": "customer_id = id"}, "pipe": "left", "right": {"steps": [{"kind": "op", "op": "relix:input", "params": {"tab": "customers.csv"}}, {"kind": "op", "op": "relix:select", "params": {"cond": "country = 'NZ'"}}]}},
  {"kind": "op", "op": "relix:group", "params": {"spec": "region; sum(total) as revenue"}},
  {"kind": "op", "op": "relix:sort", "params": {"keys": "revenue desc"}} ] }
@issues
none
```

```recipe-case
# CR202 the same recipe, pipe right: the join has the lane under left and no right key
@catalogue
slots
@recipe
{ "forge": 1, "steps": [
  {"kind": "op", "op": "input:tab", "params": {"tab": "orders.b64"}},
  {"kind": "op", "op": "base64:decode"},
  {"kind": "op", "op": "csv:parse"},
  {"kind": "op", "op": "relix:select", "params": {"cond": "status = 'paid'"}},
  {"kind": "op", "op": "relix:theta-join", "params": {"on": "customer_id = id"}, "pipe": "right", "left": {"steps": [{"kind": "op", "op": "relix:input", "params": {"tab": "customers.csv"}}, {"kind": "op", "op": "relix:select", "params": {"cond": "country = 'NZ'"}}]}},
  {"kind": "op", "op": "relix:group", "params": {"spec": "region; sum(total) as revenue"}},
  {"kind": "op", "op": "relix:sort", "params": {"keys": "revenue desc"}} ] }
@issues
none
```

```recipe-case
# CR203 a join with no pipe, as the first step
@catalogue
slots
@recipe
{ "forge": 1, "steps": [
  {"kind": "op", "op": "relix:theta-join", "params": {"on": "customer_id = id"}, "left": {"steps": [{"kind": "op", "op": "relix:input", "params": {"tab": "orders.csv"}}]}, "right": {"steps": [{"kind": "op", "op": "relix:input", "params": {"tab": "customers.csv"}}]}} ] }
@issues
none
```

```recipe-case
# CR204 no pipe after other steps is a warning
@catalogue
slots
@recipe
{ "forge": 1, "steps": [
  {"kind": "op", "op": "csv:parse"},
  {"kind": "op", "op": "relix:union", "left": {"steps": [{"kind": "op", "op": "relix:input", "params": {"tab": "a"}}]}, "right": {"steps": [{"kind": "op", "op": "relix:input", "params": {"tab": "b"}}]}} ] }
@issues
warning unused-pipe /steps/1 op=relix:union
@issues-bare
warning unused-pipe /steps/1 op=relix:union
```

```recipe-case
# CR205 the piped slot must be absent
@catalogue
slots
@recipe
{ "forge": 1, "steps": [
  {"kind": "op", "op": "csv:parse"},
  {"kind": "op", "op": "relix:union", "pipe": "left", "left": {"steps": [{"kind": "op", "op": "relix:input", "params": {"tab": "a"}}]}, "right": {"steps": [{"kind": "op", "op": "relix:input", "params": {"tab": "b"}}]}} ] }
@issues
error bad-slot /steps/1/left reason=piped-slot-present slot=left op=relix:union
```

```recipe-case
# CR206 a slot that must be present is absent
@catalogue
slots
@recipe
{ "forge": 1, "steps": [
  {"kind": "op", "op": "relix:union", "left": {"steps": [{"kind": "op", "op": "relix:input", "params": {"tab": "a"}}]}},
  {"kind": "op", "op": "csv:parse"},
  {"kind": "op", "op": "relix:union", "pipe": "left"} ] }
@issues
error missing-slot /steps/0/right slot=right reason=absent
error missing-slot /steps/2/right slot=right reason=absent
```

```recipe-case
# CR207 a binary op with no slot keys: the catalogue says what is missing
@catalogue
slots
@recipe
{ "forge": 1, "steps": [
  {"kind": "op", "op": "relix:theta-join", "params": {"on": "a = b"}} ] }
@issues
error missing-slot /steps/0 reason=no-slots op=relix:theta-join
@issues-bare
none
```

```recipe-case
# CR208 a lane needs an enabled step that is not a comment
@catalogue
slots
@recipe
{ "forge": 1, "steps": [
  {"kind": "op", "op": "csv:parse"},
  {"kind": "op", "op": "relix:union", "pipe": "left", "right": {"steps": []}},
  {"kind": "op", "op": "relix:union", "pipe": "left", "right": {"steps": [{"kind": "comment", "text": "later"}, {"kind": "op", "op": "relix:input", "params": {"tab": "b"}, "disabled": true}]}} ] }
@issues
error missing-slot /steps/1/right slot=right reason=empty
error missing-slot /steps/2/right slot=right reason=empty
```

```recipe-case
# CR209 slot keys on a unary op; CR210: the slot parameter in params
@catalogue
slots
@recipe
{ "forge": 1, "steps": [
  {"kind": "op", "op": "relix:select", "params": {"cond": "a = 1"}, "pipe": "left", "right": {"steps": [{"kind": "op", "op": "relix:input", "params": {"tab": "b"}}]}},
  {"kind": "op", "op": "relix:theta-join", "params": {"on": "a = b", "right": "orders"}, "pipe": "left", "right": {"steps": [{"kind": "op", "op": "relix:input", "params": {"tab": "b"}}]}} ] }
@issues
error bad-slot /steps/0/pipe reason=not-slot-op op=relix:select
error bad-slot /steps/1/params/right reason=slot-in-params op=relix:theta-join slot=right
```

```recipe-case
# CR211 pipe that is not left, right or base; a slot that is not an object
@catalogue
slots
@recipe
{ "forge": 1, "steps": [
  {"kind": "op", "op": "relix:union", "pipe": "up", "right": {"steps": [{"kind": "op", "op": "relix:input", "params": {"tab": "b"}}]}},
  {"kind": "op", "op": "relix:union", "pipe": 1, "right": {"steps": [{"kind": "op", "op": "relix:input", "params": {"tab": "b"}}]}},
  {"kind": "op", "op": "relix:union", "pipe": "left", "right": []},
  {"kind": "op", "op": "relix:union", "pipe": "left", "right": "orders"} ] }
@issues
error bad-value /steps/0/pipe
error type /steps/1/pipe
error type /steps/2/right
error type /steps/3/right
```

```recipe-case
# CR212 a slot with no steps, and a slot with an extra key
@catalogue
slots
@recipe
{ "forge": 1, "steps": [
  {"kind": "op", "op": "relix:union", "pipe": "left", "right": {}},
  {"kind": "op", "op": "relix:union", "pipe": "left", "right": {"steps": [{"kind": "op", "op": "relix:input", "params": {"tab": "b"}}], "name": "x"}} ] }
@issues
error required /steps/0/right/steps
error unknown-field /steps/1/right/name
```

```recipe-case
# CR213 a return in a lane is bad-position, as is one in an if inside a lane; a return after the join is valid
@catalogue
slots
@recipe
{ "forge": 1, "steps": [
  {"kind": "op", "op": "csv:parse"},
  {"kind": "op", "op": "relix:union", "pipe": "left", "right": {"steps": [{"kind": "op", "op": "relix:input", "params": {"tab": "b"}}, {"kind": "return"}]}},
  {"kind": "return"} ] }
@issues
error bad-position /steps/1/right/steps/1 kind=return container=/steps/1 containerKind=op slot=right
@recipe
{ "forge": 1, "steps": [
  {"kind": "op", "op": "csv:parse"},
  {"kind": "op", "op": "relix:union", "pipe": "left", "right": {"steps": [{"kind": "op", "op": "relix:input", "params": {"tab": "b"}}, {"kind": "if", "test": {"kind": "regex", "pattern": "x"}, "then": [{"kind": "return"}]}]}} ] }
@issues
error bad-position /steps/1/right/steps/1/then/0 kind=return container=/steps/1 containerKind=op slot=right
@recipe
{ "forge": 1, "steps": [
  {"kind": "op", "op": "csv:parse"},
  {"kind": "op", "op": "relix:union", "pipe": "left", "right": {"steps": [{"kind": "op", "op": "relix:input", "params": {"tab": "b"}}]}},
  {"kind": "return"} ] }
@issues
none
```

```recipe-case
# CR214 a register above the join is visible in its params and its lane; one defined in a lane is not visible after it
@catalogue
slots
@recipe
{ "forge": 1, "steps": [
  {"kind": "op", "op": "csv:parse"},
  {"kind": "register", "name": "min-age", "steps": [{"kind": "op", "op": "table:to-json"}]},
  {"kind": "op", "op": "relix:theta-join", "params": {"on": {"ref": "min-age"}}, "pipe": "left", "right": {"steps": [{"kind": "op", "op": "relix:input", "params": {"tab": {"ref": "min-age"}}}, {"kind": "register", "name": "inner", "steps": []}]}},
  {"kind": "op", "op": "relix:select", "params": {"cond": {"ref": "inner"}}} ] }
@issues
error unknown-register /steps/3/params/cond/ref register=inner reason=out-of-scope
```

```recipe-case
# CR215 two lanes may reuse a name; a name visible at the step may not be bound in a lane
@catalogue
slots
@recipe
{ "forge": 1, "steps": [
  {"kind": "register", "name": "x", "steps": []},
  {"kind": "op", "op": "relix:union", "left": {"steps": [{"kind": "register", "name": "y", "steps": []}, {"kind": "op", "op": "relix:input", "params": {"tab": "a"}}]}, "right": {"steps": [{"kind": "register", "name": "y", "steps": []}, {"kind": "register", "name": "x", "steps": []}, {"kind": "op", "op": "relix:input", "params": {"tab": "b"}}]}} ] }
@issues
error duplicate-register /steps/1/right/steps/1/name register=x first=/steps/0
warning unused-pipe /steps/1 op=relix:union
```

```recipe-case
# CR216 container depth counts a lane as a level, as a fork's children are
@catalogue
slots
@generate
nest(n): n = 0 is the step relix:input a; each level wraps it as relix:union with left = a lane that holds the inner step and
right = a lane that holds relix:input b. The recipe is R(nest(n)).
@check
n = 7 is valid (the root list is depth 1, so the innermost lane's step is at depth 8), with no issue;
the raw JSON depth of the n = 7 recipe is under 64 (each level adds three: the step object, the slot object, the steps array);
n = 8 gives only `limit` issues with detail.limit = maxDepth.
```

```recipe-case
# CR217 slot keys in an op test are unknown fields
@catalogue
none (validateRecipe is given no catalogue)
@recipe
{ "forge": 1, "steps": [
  {"kind": "if", "test": {"kind": "op", "op": "text:has", "pipe": "left", "right": {"steps": [{"kind": "op", "op": "relix:input", "params": {"tab": "b"}}]}}, "then": []} ] }
@issues
error unknown-field /steps/0/test/pipe
error unknown-field /steps/0/test/right
```

```recipe-case
# CR218 a disabled slot step is still checked
@catalogue
slots
@recipe
{ "forge": 1, "steps": [
  {"kind": "op", "op": "csv:parse"},
  {"kind": "op", "op": "relix:union", "pipe": "left", "right": {"steps": []}, "disabled": true} ] }
@issues
error missing-slot /steps/1/right slot=right reason=empty
```

```recipe-case
# CR219 steps in lanes count toward the 500 of the whole tree
@catalogue
slots
@generate
one relix:union with left = a lane of 250 relix:input a steps and right = a lane of m relix:input b steps.
@check
m = 249 gives 1 + 250 + 249 = 500 steps and is valid;
m = 250 is not valid: a `limit` issue with detail.limit = maxSteps.
```

```recipe-case
# CR220 an ext parameter is a string; CR221: it is nothing else; CR222: it has a length limit
@catalogue
ext
@recipe
{ "forge": 1, "steps": [
  {"kind": "op", "op": "csv:parse"},
  {"kind": "op", "op": "table:filter", "params": {"expr": "age > 30 and name <> \"Bob\""}},
  {"kind": "op", "op": "table:filter", "params": {"expr": 30}},
  {"kind": "op", "op": "table:filter", "params": {"expr": {"value": "a", "enc": "utf8"}}} ] }
@issues
error bad-param /steps/2/params/expr param=expr reason="expected a string"
error bad-param /steps/3/params/expr param=expr reason="expected a string"
@check
an expr of 4096 code points is valid; one of 4097 is bad-param with constraint="length <= 4096", counted in code points
(a string of 4097 astral characters is 4097, not 8194)
```

```recipe-case
# CR223 an ext string with a lone surrogate is invalid, with the code and message that a str parameter gets
@catalogue
ext
@check
table:filter with expr "\ud800" is bad-param at /steps/1/params/expr, as for a str parameter
```

```recipe-case
# CR224 a register supplies an ext parameter; CR225: text that is not valid Relix is valid here
@catalogue
ext
@recipe
{ "forge": 1, "steps": [
  {"kind": "register", "name": "test", "steps": [{"kind": "op", "op": "table:to-json"}]},
  {"kind": "op", "op": "csv:parse"},
  {"kind": "op", "op": "table:filter", "params": {"expr": {"ref": "test"}}},
  {"kind": "op", "op": "table:filter", "params": {"expr": "age >>"}} ] }
@issues
none
@check
the grammar error of "age >>" is not a validation issue: it fails when the recipe bakes (E_COERCE, with the kind's position in the message)
```

```recipe-case
# CR226 a pack op with its pack off
@catalogue
shipped, without the fixture ops, packs = { vocabs: { relix: "relix" }, enabled: [] }
@recipe
{ "forge": 1, "steps": [
  {"kind": "op", "op": "relix:select", "params": {"cond": "a = 1"}},
  {"kind": "op", "op": "nosuch:thing"} ] }
@issues
error pack-not-enabled /steps/0/op op=relix:select vocab=relix pack=relix
error unknown-op /steps/1/op op=nosuch:thing
@issues-bare
error unknown-op /steps/0/op op=relix:select
error unknown-op /steps/1/op op=nosuch:thing
```

```recipe-case
# CR227 a pack op with its pack on: a pin equal to the hash, in previousHashes, and unknown
@catalogue
a pack op with hash H and previousHashes [P]
@check
a step with hash H or hash P gives no issue under pins "warn", "strict" and "ignore"
a step with another hash gives warning hash-mismatch (error under "strict"); a previous hash of one op does not excuse the pin of another
```

```recipe-case
# CR228 decoding a link whose only errors are pack-not-enabled
@catalogue
as CR226
@check
decodeShare of a link to the recipe of CR226 minus its unknown-op step, given packs, returns ok: false,
error.code "packs-needed", error.packs ["relix"] and the decoded recipe (with the input, input encoding, main tab name and tabs the link carried)
with a second, unrelated error it returns "invalid-recipe" with all the issues
```

```recipe-case
# CR229 the key order of a slot step; the slot parameter is not made explicit
@catalogue
slots
@recipe
{ "forge": 1, "steps": [ { "right": { "steps": [ { "op": "relix:input", "kind": "op", "params": { "tab": "b" } } ] },
  "note": "join", "pipe": "left", "params": { "on": "a = b" }, "op": "relix:theta-join", "kind": "op" } ] }
@normalised
{"forge":1,"steps":[{"kind":"op","op":"relix:theta-join","params":{"on":"a = b"},"pipe":"left","right":{"steps":[{"kind":"op","op":"relix:input","params":{"tab":"b"}}]},"note":"join"}]}
@check
the key order is kind op params hash pipe left right base step, then disabled breakpoint note
the canonical form keeps params = { on } for the join (no right) and gives the lane's relix:input its defaults { tab, format: "csv", header: true }; it is idempotent
an op with only the slot parameter has no params after resolve
```

```recipe-case
# CR230 an ext string is kept as written
@catalogue
slots
@check
"age>30" and "age > 30" stay as written, in normalise and in canonical; resolve writes the default of an omitted ext parameter as it is
```

```recipe-case
# CR231 compatibility: a recipe with no slot step and no conversion compiles to the text it has today
@catalogue
shipped; conversions
@check
the golden of section 12.2 compiles to the same text and step map with and without the catalogue's conversions;
every valid v1 and v1.1 document of the corpora compiles to the same text and lines whatever conversions are declared, and no line has an implicit entry
```

```recipe-case
# CR232 pipe left (run, with the fixture op fx:cat)
@catalogue
slots
@recipe
{ "forge": 1, "steps": [
  {"kind": "op", "op": "text:upper"},
  {"kind": "op", "op": "fx:cat", "pipe": "left", "right": {"steps": [{"kind": "op", "op": "text:lower"}]}} ] }
@text
\ forge-recipe 1
: main ( bytes -- any )
  text:upper
  [
    text:lower
  ] recipe:peek
  fx:cat
;
@lines
/steps/0 3-3 op
/steps/1 4-7 op
/steps/1/right/steps/0 5-5 op
@input
utf8 "Ab"
@output
str "ABab"
```

```recipe-case
# CR233 pipe right (run)
@catalogue
slots
@recipe
{ "forge": 1, "steps": [
  {"kind": "op", "op": "text:upper"},
  {"kind": "op", "op": "fx:cat", "pipe": "right", "left": {"steps": [{"kind": "op", "op": "text:lower"}]}} ] }
@text
\ forge-recipe 1
: main ( bytes -- any )
  text:upper
  [
    text:lower
  ] recipe:peek swap
  fx:cat
;
@lines
/steps/0 3-3 op
/steps/1 4-7 op
/steps/1/left/steps/0 5-5 op
@input
utf8 "Ab"
@output
str "abAB"
```

```recipe-case
# CR234 no pipe (run): swap, then nip; the data above is dropped
@catalogue
slots
@recipe
{ "forge": 1, "steps": [
  {"kind": "op", "op": "text:upper"},
  {"kind": "op", "op": "fx:cat", "left": {"steps": [{"kind": "op", "op": "text:lower"}]}, "right": {"steps": [{"kind": "op", "op": "text:reverse"}]}} ] }
@issues
warning unused-pipe /steps/1 op=fx:cat
@text
\ forge-recipe 1
: main ( bytes -- any )
  text:upper
  [
    text:lower
  ] recipe:peek swap
  [
    text:reverse
  ] recipe:peek nip
  fx:cat
;
@lines
/steps/0 3-3 op
/steps/1 4-10 op
/steps/1/left/steps/0 5-5 op
/steps/1/right/steps/0 8-8 op
@input
utf8 "Ab"
@output
str "abBA"
```

```recipe-case
# CR235 a register above the step is read in a lane; a register inside a lane (run)
@catalogue
slots
@recipe
{ "forge": 1, "steps": [
  {"kind": "register", "name": "q", "steps": [{"kind": "op", "op": "text:lower"}]},
  {"kind": "op", "op": "text:upper"},
  {"kind": "op", "op": "fx:cat", "pipe": "left", "right": {"steps": [{"kind": "op", "op": "regex:replace", "params": {"pattern": "^.*$", "replacement": {"ref": "q"}}}]}} ] }
@text
\ forge-recipe 1
: main ( bytes -- any )
  [
    text:lower
  ] recipe:peek :> $q
  text:upper
  [
    "^.*$" $q "" regex:replace
  ] recipe:peek
  fx:cat
;
@input
utf8 "Ab"
@output
str "ABab"
@recipe
{ "forge": 1, "steps": [
  {"kind": "op", "op": "text:upper"},
  {"kind": "op", "op": "fx:cat", "pipe": "right", "left": {"steps": [{"kind": "register", "name": "r", "steps": [{"kind": "op", "op": "text:reverse"}]}, {"kind": "op", "op": "regex:replace", "params": {"pattern": "^.*$", "replacement": {"ref": "r"}}}]}} ] }
@text
\ forge-recipe 1
: main ( bytes -- any )
  text:upper
  [
    [
      text:reverse
    ] recipe:peek :> $r
    "^.*$" $r "" regex:replace
  ] recipe:peek swap
  fx:cat
;
@input
utf8 "Ab"
@output
str "BAAB"
```

```recipe-case
# CR236 the text of CR232 to CR235 parses to the canonical JSON of its recipe, and back
@catalogue
slots
@check
for each of: pipe left, pipe right, no pipe, a register above the step read in a lane, a register inside a lane, base-and-step with pipe base,
base-and-step with no pipe, a disabled slot step, a slot step in a disabled register with a nested lane and comments, and fork and if around slot steps:
parseRecipeText(compileRecipe(r).text) deep-equals canonical(r) as JSON.stringify text, and compiling the parsed recipe gives the same text;
every valid document of the v12 corpus does the same, with its implicit lines dropped; the parser reads the slot family from the catalogue
([peek] is pipe left on a binary op and pipe base on a base-and-step op); an issue inside a lane carries the path and the line of its step
```

```recipe-case
# CR237 structure errors of the slot lines
@catalogue
slots
@errors
a lane closed with `] recipe:peek` and then `;`: bad-value constraint="block structure" line=5
a lane closed with `] recipe:peek` and then a `\ #` comment: bad-value constraint="block structure" line=6
`] recipe:peek nip` as the first lane: bad-value constraint="block structure" line=5
a second `swap`: bad-value constraint="block structure" line=8
a second `] recipe:peek` (peek then peek): bad-value constraint="block structure" line=8
three lanes: bad-value constraint="block structure" line=11
a lane at level 0 whose op line is at level 1: bad-value constraint="block structure" line=6
a lane followed by a close line, by a register close, by another block or by a return: bad-value constraint="block structure" line=6 or 7
a lane whose open line carries an annotation (`[  \ @break`): bad-value at line 3
an op line after a lane that is not a slot op (text:upper): bad-slot reason=not-slot-op
```

```recipe-case
# CR238 a disabled slot step, and a breakpoint on one
@catalogue
slots
@recipe
{ "forge": 1, "steps": [
  {"kind": "op", "op": "text:upper"},
  {"kind": "op", "op": "fx:cat", "disabled": true, "pipe": "left", "right": {"steps": [{"kind": "op", "op": "text:lower"}]}},
  {"kind": "op", "op": "text:reverse"} ] }
@text
\ forge-recipe 1
: main ( bytes -- any )
  text:upper
  \ ~ [
    \ ~ text:lower
  \ ~ ] recipe:peek
  \ ~ fx:cat
  text:reverse
;
@check
the disabled slot step and its lane step have no instruction (the step map has /steps/0 and /steps/2 only);
@break on the op line of an enabled slot step gives one breakpoint at the first instruction of its first lane, and the lane step's range lies inside the slot step's
```

```recipe-case
# CR239 a link round trip with n and t
@check
a recipe with relix:input steps for orders.csv (the main tab) and customers.csv (another tab) is encoded with i, n (the name orders.csv) and
t (one entry, customers.csv) and decodes to the same recipe, inputName, input bytes and tab; entries come in the order of inputNames;
tabs not named by a step are not carried; n is written only when a step reads the main tab, and only with i; a recipe with no named input encodes as before
```

```recipe-case
# CR240 tab bundle errors
@check
n without i: malformed
t with a length past its end; with no entries; with two equal names; with a name equal to n; with a control character in a name; with 17 entries: malformed
a bundle that inflates past maxTabsBytes: too-large
a bundle name that is not UTF-8: malformed
a repeated n or t: malformed; a bad recipe is reported before the tabs
```

```recipe-case
# CR241 a link with n and t opened by a v1.1 reader
@check
the fragment of CR239 is invalid-recipe for the v1.1 code (the issues of the slot keys or unknown-op), and not a different recipe;
the fragment of a recipe that v1.1 can open, with an added n and t, opens as before; n and t match the pattern of an ignored key
```

```recipe-case
# CR242 a bake with two inputs (fixture)
@catalogue
slots
@check
two inputs, orders and customers; a recipe reads customers through relix:input in a lane and joins it with the data above, with fx:cat and a fixture source;
the output uses both tabs
```

```recipe-case
# CR243 a missing tab, early and at run time (fixture)
@catalogue
slots
@recipe
{ "forge": 1, "steps": [
  {"kind": "op", "op": "relix:input", "params": {"tab": "missing"}} ] }
@error
E_PARAM_INVALID path=/steps/0 word=input:tab detail.param=tab detail.reason=no-such-input detail.tab=missing detail.tabs=["orders"]
@check
with inputs [orders]: the error comes before step 0 runs (steps is empty); with the early check off the primitive gives the same error and steps has the step
a bake with no inputs finds no tabs (detail.tabs is []); the first missing name in document order is reported
a tab supplied by a register adds detail.register; detail.tabs lists at most 20 names, each cut to 80 code points
```

```recipe-case
# CR244 invalid inputs: duplicate, too many, a bad name
@check
two entries named a: E_PROTOCOL path=null detail.reason=input-duplicate detail.name=a
33 entries: input-count; a name with a control character: input-name; a total over limits.maxTotalBytes: input-size
none of them runs a step
```

```recipe-case
# CR245 the per-step schema (fixture)
@check
after csv:parse, the StepReport of /steps/0 has out = { tag: "ext", kind: "table", schema: [...] }; a step that left bytes has out = { tag } only
a fork child that runs three times reports its last output; a failing step has no out and a step after it has no report
a table of 300 columns has 256 and schemaTruncated: true
```

```recipe-case
# CR246 dataInfo at a pause (fixture)
@check
a pause before /steps/1 has dataInfo equal to the out of /steps/0
```

```recipe-case
# CR247 a vector with setup and finish
@check
the vectors of section 9.1 (a table op with setup csv:parse and finish table:to-json; input:tab then Base64 with inputs) pass on core ops
```

```recipe-case
# CR248 the error path of a vector with setup
@check
an error vector with a setup of length 1 expects error.path "/steps/1"; a static violation is E_RECIPE_INVALID with path null
```

```recipe-case
# CR249 a vector with setup, finish and slots may be an example, and buildHelp copies the fields
@check
buildHelp copies setup, finish, inputs, pipe, left, right, base and step as written into the help example, each omitted when the vector has none;
a copied step that is not an op step of the catalogue fails the build
```

```recipe-case
# CR250 a binary-op vector with a lane and inputs
@check
the vector of section 9.1 (relix:theta-join, pipe left, a right lane of relix:input customers, inputs [customers]) passes on a stub baker, and the schema refuses a piped vector without its other lane
```

```recipe-case
# CR251 the pin cases of CR227 under strict
@check
under pins "strict" a pin equal to the hash or in previousHashes gives no issue and an unknown pin is an error (the recipe is not ok); under "ignore" nothing is reported
```

```recipe-case
# CR252 previousHashes limits: five entries, a malformed hash, equal to hash
@check
a catalogue op with five previousHashes, with a hash that is not 64 lowercase hex digits, or with one equal to hash fails the catalogue schema and catalogueIssues
(the equal-to-hash half is catalogueIssues, since a schema cannot compare two fields)
```

```recipe-case
# CR253 a base-and-step op: the data above is the base, and the step lane reads the accumulator
@catalogue
slots
@recipe
{ "forge": 1, "steps": [
  {"kind": "op", "op": "relix:input", "params": {"tab": "edges.csv"}},
  {"kind": "op", "op": "relix:fix", "params": {"name": "R"}, "pipe": "base", "step": {"steps": [{"kind": "op", "op": "relix:recur", "params": {"name": "Reach"}}, {"kind": "op", "op": "relix:theta-join", "params": {"on": "dst = src2"}, "pipe": "left", "right": {"steps": [{"kind": "op", "op": "relix:input", "params": {"tab": "edges.csv"}}]}}]}} ] }
@issues
none
```

```recipe-case
# CR254 a lane in both slots: fine as a first step, a warning after other steps
@catalogue
slots
@recipe
{ "forge": 1, "steps": [
  {"kind": "op", "op": "relix:fix", "params": {"name": "R"}, "base": {"steps": [{"kind": "op", "op": "relix:input", "params": {"tab": "a"}}]}, "step": {"steps": [{"kind": "op", "op": "relix:recur", "params": {"name": "R"}}]}} ] }
@issues
none
@recipe
{ "forge": 1, "steps": [
  {"kind": "op", "op": "csv:parse"},
  {"kind": "op", "op": "relix:fix", "params": {"name": "R"}, "base": {"steps": [{"kind": "op", "op": "relix:input", "params": {"tab": "a"}}]}, "step": {"steps": [{"kind": "op", "op": "relix:recur", "params": {"name": "R"}}]}} ] }
@issues
warning unused-pipe /steps/1 op=relix:fix
```

```recipe-case
# CR255 pipe "step" does not exist; the other family's keys on a slot op
@catalogue
slots
@recipe
{ "forge": 1, "steps": [
  {"kind": "op", "op": "relix:input", "params": {"tab": "a"}},
  {"kind": "op", "op": "relix:fix", "params": {"name": "R"}, "pipe": "step", "base": {"steps": [{"kind": "op", "op": "relix:input", "params": {"tab": "a"}}]}},
  {"kind": "op", "op": "relix:union", "pipe": "base", "step": {"steps": [{"kind": "op", "op": "relix:input", "params": {"tab": "b"}}]}},
  {"kind": "op", "op": "relix:fix", "params": {"name": "R"}, "pipe": "left", "right": {"steps": [{"kind": "op", "op": "relix:input", "params": {"tab": "b"}}]}} ] }
@issues
error bad-value /steps/1/pipe
error bad-slot /steps/2/pipe reason=wrong-slots op=relix:union expected=left,right
error bad-slot /steps/3/pipe reason=wrong-slots op=relix:fix expected=base,step
```

```recipe-case
# CR256 a base-and-step op needs its lanes
@catalogue
slots
@recipe
{ "forge": 1, "steps": [
  {"kind": "op", "op": "relix:input", "params": {"tab": "a"}},
  {"kind": "op", "op": "relix:fix", "params": {"name": "R"}, "pipe": "base"},
  {"kind": "op", "op": "relix:fix", "params": {"name": "R"}},
  {"kind": "op", "op": "relix:fix", "params": {"name": "R"}, "pipe": "base", "step": {"steps": []}} ] }
@issues
error missing-slot /steps/1/step slot=step reason=absent
error missing-slot /steps/2 reason=no-slots op=relix:fix
error missing-slot /steps/3/step slot=step reason=empty
```

```recipe-case
# CR257 keys of both families; the piped base also present; the slot parameter in params
@catalogue
slots
@recipe
{ "forge": 1, "steps": [
  {"kind": "op", "op": "relix:input", "params": {"tab": "a"}},
  {"kind": "op", "op": "relix:fix", "params": {"name": "R"}, "left": {"steps": [{"kind": "op", "op": "relix:input", "params": {"tab": "a"}}]}, "step": {"steps": [{"kind": "op", "op": "relix:input", "params": {"tab": "b"}}]}},
  {"kind": "op", "op": "relix:fix", "params": {"name": "R"}, "pipe": "base", "base": {"steps": [{"kind": "op", "op": "relix:input", "params": {"tab": "a"}}]}, "step": {"steps": [{"kind": "op", "op": "relix:input", "params": {"tab": "b"}}]}},
  {"kind": "op", "op": "relix:fix", "params": {"name": "R", "step": "x"}, "pipe": "base", "step": {"steps": [{"kind": "op", "op": "relix:input", "params": {"tab": "b"}}]}} ] }
@issues
error bad-slot /steps/1 reason=mixed-slots op=relix:fix
error bad-slot /steps/2/base reason=piped-slot-present slot=base op=relix:fix
error bad-slot /steps/3/params/step reason=slot-in-params op=relix:fix slot=step
```

```recipe-case
# CR258 relix:recur is valid only inside a step lane, at any depth
@catalogue
slots
@recipe
{ "forge": 1, "steps": [
  {"kind": "op", "op": "relix:recur", "params": {"name": "R"}},
  {"kind": "op", "op": "relix:fix", "params": {"name": "R"}, "base": {"steps": [{"kind": "op", "op": "relix:recur", "params": {"name": "R"}}]}, "step": {"steps": [{"kind": "op", "op": "relix:union", "left": {"steps": [{"kind": "op", "op": "relix:recur", "params": {"name": "R"}}]}, "right": {"steps": [{"kind": "op", "op": "relix:input", "params": {"tab": "a"}}]}}]}} ] }
@issues
error bad-position /steps/0 kind=relix:recur reason=outside-step-slot
warning unused-pipe /steps/1 op=relix:fix
error bad-position /steps/1/base/steps/0 kind=relix:recur reason=outside-step-slot
@recipe
{ "forge": 1, "steps": [
  {"kind": "op", "op": "relix:fix", "params": {"name": "R"}, "base": {"steps": [{"kind": "op", "op": "relix:input", "params": {"tab": "a"}}]}, "step": {"steps": [{"kind": "op", "op": "relix:union", "left": {"steps": [{"kind": "op", "op": "relix:recur", "params": {"name": "R"}}]}, "right": {"steps": [{"kind": "op", "op": "relix:input", "params": {"tab": "a"}}]}}]}} ] }
@issues
none
@recipe
{ "forge": 1, "steps": [
  {"kind": "op", "op": "relix:recur", "params": {"name": "R"}, "disabled": true} ] }
@issues
error bad-position /steps/0 kind=relix:recur reason=outside-step-slot
@issues-bare
as above: the rule is by name and needs no catalogue
```

```recipe-case
# CR259 a return in a step lane is bad-position; registers are visible in both lanes of a base-and-step op, and a register of one lane is not visible in the other
@catalogue
slots
@recipe
{ "forge": 1, "steps": [
  {"kind": "op", "op": "relix:input", "params": {"tab": "a"}},
  {"kind": "op", "op": "relix:fix", "params": {"name": "R"}, "pipe": "base", "step": {"steps": [{"kind": "op", "op": "relix:recur", "params": {"name": "R"}}, {"kind": "return"}]}} ] }
@issues
error bad-position /steps/1/step/steps/1 kind=return container=/steps/1 containerKind=op slot=step
@recipe
{ "forge": 1, "steps": [
  {"kind": "register", "name": "k", "steps": [{"kind": "op", "op": "table:to-json"}]},
  {"kind": "op", "op": "relix:fix", "params": {"name": "R"}, "base": {"steps": [{"kind": "op", "op": "relix:input", "params": {"tab": "a"}}, {"kind": "op", "op": "relix:select", "params": {"cond": {"ref": "k"}}}]}, "step": {"steps": [{"kind": "op", "op": "relix:recur", "params": {"name": "R"}}, {"kind": "op", "op": "relix:select", "params": {"cond": {"ref": "k"}}}]}} ] }
@issues
warning unused-pipe /steps/1 op=relix:fix
@recipe
{ "forge": 1, "steps": [
  {"kind": "op", "op": "relix:fix", "params": {"name": "R"}, "base": {"steps": [{"kind": "register", "name": "only", "steps": []}, {"kind": "op", "op": "relix:input", "params": {"tab": "a"}}]}, "step": {"steps": [{"kind": "op", "op": "relix:recur", "params": {"name": "R"}}, {"kind": "op", "op": "relix:select", "params": {"cond": {"ref": "only"}}}]}} ] }
@issues
error unknown-register /steps/0/step/steps/1/params/cond/ref register=only reason=out-of-scope
```

```recipe-case
# CR260 compile base-and-step, pipe base and no pipe, with the fixture op fx:then (run)
@catalogue
slots
@recipe
{ "forge": 1, "steps": [
  {"kind": "op", "op": "text:upper"},
  {"kind": "op", "op": "fx:then", "pipe": "base", "step": {"steps": [{"kind": "op", "op": "text:lower"}]}} ] }
@text
\ forge-recipe 1
: main ( bytes -- any )
  text:upper
  [
    text:lower
  ] recipe:peek
  fx:then
;
@lines
/steps/0 3-3 op
/steps/1 4-7 op
/steps/1/step/steps/0 5-5 op
@input
utf8 "Ab"
@output
str "ABab"
@recipe
{ "forge": 1, "steps": [
  {"kind": "op", "op": "text:upper"},
  {"kind": "op", "op": "fx:then", "base": {"steps": [{"kind": "op", "op": "text:lower"}]}, "step": {"steps": [{"kind": "op", "op": "text:reverse"}]}} ] }
@text
\ forge-recipe 1
: main ( bytes -- any )
  text:upper
  [
    text:lower
  ] recipe:peek swap
  [
    text:reverse
  ] recipe:peek nip
  fx:then
;
@input
utf8 "Ab"
@output
str "abBA"
```

```recipe-case
# CR261 the text of CR260 parses to the canonical JSON and back; [swap] on a base-and-step op
@catalogue
slots
@parse
\ forge-recipe 1
: main ( bytes -- any )
  text:upper
  [
    text:lower
  ] recipe:peek swap
  fx:then
;
@error
bad-slot reason=wrong-slots op=fx:then (the lane is assembled as a binary step, and fx:then has no left slot)
@check
the text of CR260 round trips: the catalogue's slot "step" decides that the closers mean pipe base with lane step, and no pipe with lanes base and step
```

```recipe-case
# CR262 input:tab as the first step and in a lane: inputNames lists both ops, a link carries both tabs
@catalogue
slots
@recipe
{ "forge": 1, "steps": [
  {"kind": "op", "op": "input:tab", "params": {"tab": "orders.b64"}},
  {"kind": "op", "op": "relix:theta-join", "params": {"on": "a = b"}, "pipe": "left", "right": {"steps": [{"kind": "op", "op": "relix:input", "params": {"tab": "customers.csv"}}]}} ] }
@issues
none
@check
inputNames lists orders.b64 at /steps/0 and customers.csv at /steps/1/right/steps/0, in document order; recipeUsesV12 is true for a recipe whose only v1.2 feature is input:tab;
a link carries both tabs under the rules of CR239; a disabled step, a disabled slot step and a { "ref" } tab are not listed
```

```recipe-case
# CR263 relix:input followed by Parse CSV: valid, and E_TYPE at run time (fixture)
@catalogue
slots
@recipe
{ "forge": 1, "steps": [
  {"kind": "op", "op": "input:tab", "params": {"tab": "a.csv"}},
  {"kind": "op", "op": "relix:input", "params": {"tab": "b.csv"}},
  {"kind": "op", "op": "csv:parse"} ] }
@issues
none
@error
E_TYPE path=/steps/2 (the data input of csv:parse is bytes and it got a relation); the same recipe without csv:parse runs
```

```recipe-case
# CR264 the lift and the end-of-recipe run are inserted, marked @implicit and dropped on parse
@catalogue
conversions
@recipe
{"forge": 1, "steps": [{"kind": "op", "op": "input:tab", "params": {"tab": "orders.b64"}}, {"kind": "op", "op": "base64:decode"}, {"kind": "op", "op": "csv:parse"}, {"kind": "op", "op": "relix:select", "params": {"cond": "status = 'paid'"}}, {"kind": "op", "op": "relix:theta-join", "params": {"on": "customer_id = id"}, "pipe": "left", "right": {"steps": [{"kind": "op", "op": "relix:input", "params": {"tab": "customers.csv"}}, {"kind": "op", "op": "relix:select", "params": {"cond": "country = 'NZ'"}}]}}, {"kind": "op", "op": "relix:group", "params": {"spec": "region; sum(total) as revenue"}}, {"kind": "op", "op": "relix:sort", "params": {"keys": "revenue desc"}}], "name": "Paid orders by region"}
@text
\ forge-recipe 1
\ name "Paid orders by region"
: main ( bytes -- any )
  "orders.b64" input:tab
  "standard" base64:decode
  csv:parse
  "" relix:from  \ @implicit
  "status = 'paid'" relix:select
  [
    "customers.csv" "csv" true relix:input
    "country = 'NZ'" relix:select
  ] recipe:peek
  "customer_id = id" relix:theta-join
  "region; sum(total) as revenue" relix:group
  "revenue desc" relix:sort
  0 relix:run  \ @implicit
;
@lines
/steps/0 4-4
/steps/1 5-5
/steps/2 6-6
/steps/3 7-8 (line 7 is the implicit relix:from)
/steps/4 9-13
/steps/4/right/steps/0 10-10
/steps/4/right/steps/1 11-11
/steps/5 14-14
/steps/6 15-16 (line 16 is the implicit relix:run)
@check
parseRecipeText of that text returns the canonical JSON, with seven steps and neither implicit line;
a catalogue with no conversions compiles with no implicit line;
@implicit on a core:exit line, a comment, a register open line, a container open line or a close line is bad-value
```

```recipe-case
# CR265 vectors for Relix ops: a source in setup, finish, and an input:tab vector with inputs
@check
the vectors of section 9.1 with relix:select (setup: relix:inline) and with input:tab pass on a fixture runtime; a relix: vector with a setup that starts with a source ignores input;
the error path of a vector with a source in setup is /steps/<setup.length>
```

```recipe-case
# CR266 a run inserted before a table op in mid-recipe, and StepReport.implicit
@catalogue
conversions
@recipe
{ "forge": 1, "steps": [
  {"kind": "op", "op": "relix:input", "params": {"tab": "a"}},
  {"kind": "op", "op": "relix:select", "params": {"cond": "a = 1"}},
  {"kind": "op", "op": "table:to-json"} ] }
@check
compiles with `0 relix:run  \ @implicit` between the last two lines; the StepReport of /steps/2 has implicit = [{ op: "relix:run", from: "relation", to: "table" }];
the same recipe in a catalogue with no conversions compiles with no extra line, reports none, and the bake fails with E_TYPE at /steps/2;
an explicit relix:from or relix:run is not doubled; a recipe that ends in a table gets no end-of-recipe run
```

```recipe-case
# CR267 needsHardKill of an op that reaches a hardKill primitive, and of a recipe whose only hard-kill word is the implicit run
@catalogue
a primitive that declares hardKill: true, an FL op that calls it, relix:run declared hard-kill, conversions
@check
buildCatalogue sets needsHardKill on both the primitive's op and the FL op over it; a primitive that does not declare it, and an op over it, are not flagged; the regex primitives still are;
a recipe whose steps are relix:input and relix:select has recipeNeedsHardKill true when relix:run is hard-kill, although no step is relix:run, and false when it is not;
recipeNeedsHardKill recurses into lanes and skips disabled steps
```

```recipe-case
# CR268 a slot parameter named neither right nor step fails buildCatalogue
@check
a catalogue build with a binary-looking op whose first parameter is a relation named other fails with a build error that names the op and the two accepted names, right and step;
the catalogue schema allows only "right" and "step" for slot
```

---

### 12.10 References with a path: conformance cases (CR301 to CR318)

Pipeline JSON v1.3 has no proposal document: the design is §3.4.1 and Appendix C. The cases follow the form of §12.8 and §12.9, and each
is asserted by the tests named after them, which cite the case numbers. The catalogue of the validator, compile and text cases is the
fixture catalogue of `packages/recipe/test/fixtures` plus the ops `x:text`, `x:nums` and `x:secret` of `test/helpers.ts`; the "(run)" cases
use the shipped bundle on a real runtime.

| case | what it fixes | test |
|---|---|---|
| CR301 | the paths of `value:get` that are well formed (the empty path, `$`, `key`, `.key`, `$.key`, `items[0].name`, `[-1]`, `[-0]`, `a["odd key"][2]`, `[""]`, `a-b`, a quoted key with escapes and non-ASCII) | `packages/recipe/src/refpath.test.ts` |
| CR302 | the malformed paths and the position and reason of each (`a b` at 1, `[01]` at 1, `[-]` at 2, `["a` at 1, `a.` at 2, `$$` at 1, a position counts code points) | `packages/recipe/src/refpath.test.ts` |
| CR303 | a valid path is accepted, an empty one too; a malformed one is `bad-value` at `<param>/path` with `detail { constraint: "value:get path", position }` | `packages/recipe/src/refpath.test.ts` |
| CR304 | `path` must be a string (`type`), at most 4096 code points (`bad-value`), and the reference object stays closed (`unknown-field`); `path` is not a member of an encoded value | `packages/recipe/src/refpath.test.ts` |
| CR305 | scope is that of a plain reference: `unknown-register` at `<param>/ref`; a step with a bad path has that error only | `packages/recipe/src/refpath.test.ts` |
| CR306 | normal form: an empty path is dropped, any other path is kept as written, in `normalise`, `resolve` and `canonical` | `packages/recipe/src/refpath.test.ts`; `packages/recipe/src/registers.test.ts` |
| CR307 | the compiled group by parameter type: `str`, `charset`, `regex`, `choice` end with `value:to-text`; `int`, `num`, `number`, `bool`, `bytes` and `key` end at `value:get`; escapes in the path literal | `packages/recipe/src/refpath.test.ts` |
| CR308 | the canonical text of such a pipeline parses back to `canonical(recipe)`, and compiling that gives the same text | `packages/recipe/src/refpath.test.ts` |
| CR309 | a malformed path in the text is `bad-value` at `<param>/path` with the position | `packages/recipe/src/refpath.test.ts` |
| CR310 | an empty path in the text, a missing `value:to-text` for a text parameter, and one for an `int` are errors | `packages/recipe/src/refpath.test.ts` |
| CR311 | a link round trip keeps the path; an empty path is dropped | `packages/recipe/src/refpath.test.ts` |
| CR312 | a reference with a path to a `key` gives no `secret-in-url`; a literal key still does | `packages/recipe/src/refpath.test.ts` |
| CR313 | `encodeShare` refuses a pipeline whose path is malformed | `packages/recipe/src/refpath.test.ts` |
| CR314 | (run) input `{"key":"ZYXWVUTSRQPONMLKJIHGFEDCBA","n":3}`, register `r` with `value:from-json`, then `text:replace` with `find` the reference `{ ref: "r", path: "key" }` and `classical:rot` with `amount` `{ ref: "r", path: "n" }`: the output is `{"nhb":"!","q":3}` | `packages/recipe/src/refpath-run.test.ts` |
| CR315 | (run) a number field into a `str` parameter is its text (`3`); a missing key is `E_RANGE` with `no key "nope" at $` | `packages/recipe/src/refpath-run.test.ts` |
| CR316 | (run) the text of the pipeline of CR314 parses and compiles back to the same text | `packages/recipe/src/refpath-run.test.ts` |
| CR317 | the checker and `value:get` agree on every path of a list of well formed and malformed ones, with the same position and reason | `packages/recipe/src/refpath-run.test.ts` |
| CR318 | an older reader's reference object is closed to `ref`, so a reference with a path is `unknown-field` there | `packages/recipe/src/refpath.test.ts` |
| CR319 | (run) a register of the raw input (no steps) into an `ext` parameter gives the value or error code that a `str` parameter gives: text, empty text, a byte order mark, bytes that are not UTF-8 (`E_COERCE`), secret bytes | `packages/recipe/src/extref.test.ts` |
| CR320 | (run) a path to a string into an `ext` parameter is that text | `packages/recipe/src/extref.test.ts` |
| CR321 | (run) a path to a number or a bool into an `ext` parameter is read as its text | `packages/recipe/src/extref.test.ts` |
| CR322 | (run) a path to a list (a matrix) or a record, and a register that holds a list, are read as compact JSON | `packages/recipe/src/extref.test.ts` |
| CR323 | (run) an ext value in a register passes as a value, not through its text | `packages/recipe/src/extref.test.ts` |
| CR324 | a reference to an `ext` parameter, with or without a path, ends with `recipe:as-param`, and the text round trips | `packages/recipe/src/extref.test.ts` |
| CR325 | the reference without `recipe:as-param` parses to the same JSON and is written with it | `packages/recipe/src/extref.test.ts` |
| CR326 | `recipe:as-param` after a reference to another type or after a literal, and `value:to-text` after one to `ext`, are errors | `packages/recipe/src/extref.test.ts` |
| CR327 | the word changes no line, result or coercion: one more instruction on the op's line and some tens of VM steps | `packages/recipe/src/extref.test.ts` |
| CR328 | (run) raw bytes into an `ext` data input stay `E_TYPE`, for a Relix op before and after its engine is loaded, a table op and `algebra:to-text` | `packs/relix/test/data-not-text.test.ts` |

```recipe-case
# CR314 a field of a register into a str parameter and into an int parameter (run)
@catalogue
(the shipped catalogue)
@recipe
{ "forge": 1, "steps": [
  { "kind": "register", "name": "r", "steps": [ { "kind": "op", "op": "value:from-json" } ] },
  { "kind": "op", "op": "text:replace", "params": { "find": { "ref": "r", "path": "key" }, "replacement": "!" } },
  { "kind": "op", "op": "classical:rot", "params": { "amount": { "ref": "r", "path": "n" } } } ] }
@text
\ forge-recipe 1
: main ( bytes -- any )
  [
    value:from-json
  ] recipe:peek :> $r
  $r "key" "error" "" value:get value:to-text "!" true text:replace
  $r "n" "error" "" value:get classical:rot
;
@input
utf8 "{\"key\":\"ZYXWVUTSRQPONMLKJIHGFEDCBA\",\"n\":3}"
@output
bytes utf8 "{\"nhb\":\"!\",\"q\":3}"
```

`text:replace` writes the key as `!`; `classical:rot` by 3 then turns `key` into `nhb` and `n` into `q`. The `find` group ends with `value:to-text` (`str`); the `amount` group does not (`int`). `parseRecipeText` of this text returns `canonical(recipe)`.

```recipe-case
# CR309 a malformed path in the text
@parse
\ forge-recipe 1
: main ( bytes -- any )
  [
    value:from-json
  ] recipe:peek :> $r
  $r "a b" "error" "" value:get value:to-text "!" true text:replace
;
@issues
bad-value /steps/1/params/find/path line=6
```

(The message is "bad path at position 1: expected . or [".)

## Appendix A. Changes in v1.1

This appendix lists every new step kind, field, reference form, issue code, limit, export and protocol field of Pipeline JSON
v1.1, with the section that defines it. It is a checklist for people who write tools against the format: an editor plugin,
a converter, a second validator. It adds no rule of its own; where it is short, the section named is the rule.

### A.1 What did not change

- A pipeline that uses neither `register` nor `return` has the same canonical JSON, the same text (byte for byte), the same
  issues and the same share fragment as in v1 (CR124 and the goldens of §12).
- `"forge"` is `1`. `RECIPE_FORMAT_VERSION`, `SHARE_FORMAT_VERSION`, the text header `\ forge-recipe 1` and the schema
  `$id` are unchanged. `PROTOCOL_VERSION` is `1`.
- The existing values of `RECIPE_LIMITS` and `SHARE_LIMITS`, and the meaning of every existing issue code, are unchanged.
- No catalogue op is added, and no op hash or catalogue `version` changes. `recipe:peek` is internal to the `recipe`
  vocabulary and is never in the catalogue (§4.3).

### A.2 Step kinds (§3.2)

| kind | fields | meaning |
|---|---|---|
| `register` | `name` (required, `^[a-z][a-z0-9-]{0,31}$`), `steps` (required), `disabled`, `breakpoint`, `note` | binds the value its children compute from a copy of the data to `name`; the data is unchanged |
| `return` | `disabled`, `breakpoint`, `note` | ends the whole pipeline with the current data; valid at the root and in `if` branches only |

`STEP_KINDS` now has eight kinds: `op`, `fork`, `subsection`, `if`, `repeat`, `comment`, `register`, `return`. Objects stay
closed: an unknown field is an error.

### A.3 Parameter values (§3.4)

| form | where it may appear | notes |
|---|---|---|
| `{ "ref": "<name>" }` | the `params` of an `op` step and of an `op` test of an `if`, for any parameter type | a `RegisterRef`; not in `fork.split` or `join`, `subsection`, a regex test, `repeat.times` or `repeat.max` |

### A.4 Issue codes (§3.7)

| code | severity | `detail` |
|---|---|---|
| `unknown-register` | error | `register`, `reason`: `not-defined`, `not-yet-defined`, `out-of-scope` or `disabled` |
| `duplicate-register` | error | `register`, `first` (the path of the visible definition) |
| `bad-position` | error | `kind`, `container` (the nearest enclosing step that is not an `if`), `containerKind` |
| `unreachable-step` | warning | `after` (the path of the `return`) |

The existing codes also report the new constructs: `bad-value` (a malformed register name or reference, a reference as a
`fork` separator, a `core:exit` line with another token, a pin on a register or return line), `limit` (`limit:
"maxRegisters"`), `type` and `unknown-field` (the shape of a reference), and `bad-kind` (a kind that is not one of the eight).

### A.5 Limits (§3.8)

| limit | value |
|---|---|
| `register` steps in a pipeline, enabled or not | 64 (`RECIPE_LIMITS.maxRegisters`) |
| characters in a register name | 32 (`RECIPE_LIMITS.maxRegisterNameChars`, with the pattern of A.2) |

The other limits are unchanged, and `register` and `return` count as steps.

### A.6 Text form (§6)

| line | meaning |
|---|---|
| `[` alone | register open |
| `] recipe:peek :> $name` | register close; `name` matches the pattern of A.2 |
| `core:exit` alone | return; nothing may come before it on the line |
| `$name` in a parameter position | a reference to a register in scope |
| `recipe:as-bytes dup` … `] if` | a lowered `if`, whose test is inline and whose closer is the core `if` |

A parser of the text form accepts these lines and rejects the others as §6.4 says. The text form of a v1 pipeline is unchanged.

### A.7 Compiled FL (§4.3, §5)

- `recipe:peek ( any body:quot -- any any )`, in the internal `recipe` vocabulary.
- Locals `$name`, bound with `:>` on the close line of a register. No word of `core` or of a bundle begins with `$`.
- `core:exit`, and the core `if` in the lowered form of an `if` that contains an enabled `return`.
- The step map uses line membership (§5.5). For a text whose lines do not decrease, which every v1 text is, the ranges are the
  same as before.

### A.8 Exports

| package | export |
|---|---|
| `@forge/recipe` | types `RegisterRef`, `RegisterStep`, `ReturnStep`, `RegisterInfo`; `STEP_KINDS`, `RECIPE_ISSUE_CODES` and `RECIPE_LIMITS` with the additions of A.2, A.4 and A.5 |
| `@forge/recipe` | `isRegisterRef(v)`, `REGISTER_NAME_RE`, `recipeUsesV11(recipe)`, `registerInfo(recipe, catalogue)`, `registersInScope(recipe, stepPath, catalogue?)` |
| `@forge/worker` | type `RegisterView { name, path, value }`; the optional `registers` field of the `paused` event; the optional `register` key of `BakeError.detail` |

`registersInScope` gives the registers that a reference in that step could use, outermost first. A path that ends at a list
means the position after its last step. Without a catalogue, `secret` is false for every register.

### A.9 Run errors and debugging (§8)

- `detail.register` is added to an error of A.3's table when the failing parameter is one a register supplies. It holds the
  name, never a value, and it is absent for an `E_RANGE` from a helper word of the op.
- A secret register (one that feeds a `key` parameter) is shown as `{ "kind": "other", "tag": …, "repr": "<redacted>" }`.
- A `return` ends the run with `ok: true` and the current data as the output.

### A.10 Share links (§7)

A link to a pipeline with registers or returns is an ordinary `v=1` fragment. A reference to a `key` parameter adds no
`secret-in-url` warning (§7.4). A v1 reader that decodes such a link gets `invalid-recipe` with the issues of the new kinds,
which is the safe failure (§7.3 step 7). The share dialog of the web app states the version requirement (UI.md §2.3).

### A.11 A v1 reader and a v1.1 pipeline

Observed on the v1 code, before this wave: a `register` step gives `bad-kind`; a `{ "ref": … }` parameter gives `unknown-field`
and `required`; a `return` in an `if` branch gives `bad-kind`; text with a `core:exit` line gives `unknown-op`; text with `[`
and `] recipe:peek :> $iv` gives `bad-value`; text with `$iv` as a parameter gives `bad-value`. The messages are less explicit
than a version error would be. That was accepted (R29): the reader fails closed and never misreads the pipeline.

### A.12 Editor plugins

The JSON needs no change in an editor plugin. A plugin that highlights, completes or checks compiled pipeline text needs `$`
locals, a qualified `core:exit` and the word `recipe:peek`. Those checks are a backlog item for the forge-plugin repository
(RECIPES-1.1.md section 4.13). They have not been verified against that plugin.

---

## Appendix B. Changes in v1.2

This appendix lists every new op field, parameter type, issue code, limit, export, catalogue field and protocol field of Pipeline JSON v1.2, with the
section that defines it, and how the wave was decided and where the code differs from the proposal. It is a checklist for people who write tools
against the format: an editor plugin, a converter, a second validator. It adds no rule of its own; where it is short, the section named is the rule.
The names of the Relix words, parameters and value mappings belong to [RELIX.md](RELIX.md); this document owns the pipeline-format mechanics only.

### B.1 What did not change, and the version test

- A pipeline that uses none of the v1.2 features has the same canonical JSON, the same text (byte for byte), the same issues and the same share
  fragment as in v1.1 (CR124, CR231 and the goldens of §12).
- `"forge"` is `1` (R31). `RECIPE_FORMAT_VERSION`, `SHARE_FORMAT_VERSION`, the text header `\ forge-recipe 1` and the schema `$id` are unchanged. The
  step kinds are still the eight of A.2: **slots are not a step kind**, they are fields of the `op` step.
- The existing values of `RECIPE_LIMITS` and `SHARE_LIMITS` and the meaning of every existing issue code are unchanged. `maxPairs` (8) is unchanged: a
  link has at most six pairs.
- No existing op's `hash` changes, and no core op has a slot, a previous hash or an `ext` parameter. The core op `input:tab` is new, and the core catalogue
  `version` changes with it, as it does with any added op.

The version decision applies the test of R29 to each item: (a) does any v1.1 pipeline, text or link change meaning or validity, and (b) does an old reader
fail closed on a new pipeline, so that it never misreads it? Run on the v1.1 code, the answers were:

| new construct | what the v1.1 code does |
|---|---|
| `pipe`, `left`, `right`, `base` or `step` on an op step | `unknown-field` at the key |
| an op `relix:theta-join` or `input:tab` that the catalogue lacks | `unknown-op` at the `op` field |
| text with `[`, a lane, then `] recipe:peek` (with or without `swap`) | `bad-value`: "expected ] followed by fork, recipe:section, …" |
| a string value for an `ext` parameter, in a catalogue that has one | `bad-param` ("unsupported parameter type"); no v1.1 catalogue has one |
| a share link with the extra keys `n` and `t` | decoded, the keys ignored (§7.1) |
| a `bake` message with an `inputs` key | refused by the message guard, answered `fatal` |

So every item is additive at the format level: **v1.2, with `"forge": 1`**. The case for a 2.0 (a clearer old-reader message, `bad-version`) was
considered and rejected: it would have needed a minimum-version writer, a second `forge` value in every tool and a second schema, for a message
that the share dialog already improves by stating the requirement before the link is made. The pin design of §3.10 was also checked against the
test: making pins survive a hash change by changing how a pin is written would make every stored pinned pipeline invalid in one reader or the other, so
the spelling is kept and the catalogue lists the hashes that still count.

### B.2 Op step fields (§3.2)

| field | on | meaning |
|---|---|---|
| `pipe` | an `op` step of a slot op | `"left"`, `"right"` or `"base"`: the slot that the data above feeds; that slot is absent |
| `left`, `right` | a binary op (`relix:theta-join`, `relix:union`, …) | a lane object `{ "steps": [ … ] }` |
| `base`, `step` | a base-and-step op (`relix:fix`, `relix:iterate`) | a lane object; the `step` lane reads the accumulator with `relix:recur` |

Objects stay closed. Slots are not accepted in the `test` of an `if`.

### B.3 Parameter values (§3.4)

| type | JSON value |
|---|---|
| `ext` | a string, at most `RECIPE_LIMITS.maxExtChars` (4096) code points, not normalised; a `{ "ref": … }` may supply it |

### B.4 Issue codes (§3.7)

| code | severity | `detail` |
|---|---|---|
| `bad-slot` | error | `reason` (`not-slot-op`, `mixed-slots`, `wrong-slots`, `piped-slot-present`, `slot-in-params`), `op`, `slot?`, `expected?` |
| `missing-slot` | error | `slot?`, `reason` (`absent`, `empty`, `no-slots`), `op?` |
| `unused-pipe` | warning | `op` |
| `pack-not-enabled` | error | `op`, `vocab`, `pack` |

Existing codes with new uses: `bad-param` (an ext string that is not a string, is too long or has a lone surrogate), `bad-position` (a `return` in a lane,
with `detail.slot`; and `relix:recur` outside a `step` lane, with `reason: "outside-step-slot"`), `bad-value`, `type`, `required` and `unknown-field` (the
shape of `pipe` and of a slot; `pipe: "step"` is `bad-value`), `limit` (steps, depth and size count lanes) and `hash-mismatch` (silent for a pin in
`previousHashes`). The `ShareErrorCode` `packs-needed` is new (§7.3).

### B.5 Limits (§3.8, §7.1, §8.2)

| limit | value | where |
|---|---|---|
| ext string | 4096 code points | `RECIPE_LIMITS.maxExtChars` |
| steps and depth | unchanged (500, 8); lanes count | `RECIPE_LIMITS` |
| tabs in a link | 16 | `SHARE_LIMITS.maxTabs` |
| inflated tab bundle | 1 048 576 bytes | `SHARE_LIMITS.maxTabsBytes` |
| tab name | 120 code points (480 bytes in the bundle) | `SHARE_LIMITS.maxTabNameChars` |
| named inputs in a run | 32, name 120 code points | `BAKE_INPUT_LIMITS` |
| schema columns in a report | 256, names cut to 120 code points | `RENDER_LIMITS.maxSchemaColumns`, `maxSchemaNameChars` |
| `previousHashes` per op | 4 | catalogue schema |
| vector `setup`, `finish`, lane steps, `inputs` | 8 each | `vectors.schema.json` |
| vector `ref` | 1000 characters (was 200) | `vectors.schema.json`, `help.schema.json` |

### B.6 Text form (§6)

| line | meaning |
|---|---|
| `[` alone, closed by `] recipe:peek` | a pending lane |
| `] recipe:peek swap` | the closer of a lane that is the left (or base) input, the first of two |
| `] recipe:peek nip` | the closer of the second lane, after a `swap` lane |
| the op line after the lanes | completes the slot step; its literals leave out the slot parameter |
| `\ @implicit` on an op line | a line the compiler inserted; the parser drops it |

`[peek]` is `pipe: "left"` on a binary op and `pipe: "base"` on a base-and-step op; `[swap]` is `pipe: "right"`; `[swap, nip]` is no pipe. The text of a
pipeline with none of these is unchanged.

### B.7 Compiled FL (§5.3)

- A lane is the quotation of `recipe:peek`, and the lanes are evaluated before any literal of the op is pushed; `swap` and `nip` are core words.
- A conversion declared by the catalogue is inserted as an ordinary line (`"" relix:from`, `0 relix:run`) marked `@implicit`; the compiler tracks the
  kind of the data over enabled steps only.
- The step map has one entry per slot step (first line of the first lane to the op line) and one per lane step; `StepLine.implicit` lists the inserted lines.

### B.8 Exports

| package | export |
|---|---|
| `@forge/recipe` | types `SlotName`, `SlotPipe`, `SlotLane`, `SlotFamily`, `PackIndex`, `PackUse`, `ImplicitLine`, `Conversion`, `CatalogueConversionView`, `ShareTab`, `InputName`, `UsesV12Options`; `OpStep` gains `pipe?`, `left?`, `right?`, `base?`, `step?`; `StepLine` gains `implicit?`; `CatalogueOpView` gains `slot?`, `previousHashes?`, `inputKind?`, `outputKind?`; `CatalogueView` gains `conversions?` |
| `@forge/recipe` | `ValidateOptions.packs?` and `DecodeShareOptions.packs?`; `ShareState` gains `inputName?` and `tabs?`; `DecodeShareResult` ok gains `inputName?` and `tabs?`; `ShareError` gains `recipe?`, `packs?`, `input?`, `inputEncoding?`, `inputName?`, `tabs?` |
| `@forge/recipe` | functions `recipeUsesSlots`, `recipeUsesV12(recipe, { catalogue?, packs? })`, `inputNames`, `dataSourcePath`, `opVocabs`, `packsUsed`, `planConversions`; constants `NAMED_INPUT_OPS`, `NAMED_INPUT_PARAM`, `RECUR_OP`, `SLOT_NAMES`, `SLOT_FAMILIES`; `RECIPE_LIMITS.maxExtChars`, `SHARE_LIMITS.maxTabs`, `maxTabsBytes`, `maxTabNameChars`; `RECIPE_ISSUE_CODES` and `SHARE_ERROR_CODES` with the additions of B.4 |
| `@forge/worker` | `BakeInput`, `BakeOptions.inputs`, `StepOutputInfo`, `SchemaColumn`, `StepReport.out`, `StepReport.implicit`, `BakeEvent` `paused.dataInfo`, `BAKE_INPUT_LIMITS`, `RENDER_LIMITS.maxSchemaColumns`, `PROTOCOL_VERSION = 2`, and from PACKS.md `BakerInit.packs`, `InitInfo.packs`, `BakeOptions.deny` |
| `@forge/ops` | `CatalogueOp.slot?`, `CatalogueOp.previousHashes?`, `Catalogue.conversions?`, `CatalogueConversion`, `SLOT_KINDS`, `SLOT_FAMILIES`, `PinsCompat`, `parsePinsCompat`, `BuildCatalogueOptions.pinsCompat`; `PrimitiveDef.hardKill?` (in `@forge/lang`); the core vocabulary `input` with the op `input:tab`; `HelpExample` gains the optional vector fields; `vectors.schema.json` gains the fields of §9.1 |

`recipeUsesSlots` is true iff some op step has `pipe`, `left`, `right`, `base` or `step`. `recipeUsesV12` is true iff `recipeUsesSlots` is true, or `inputNames`
is not empty (so a pipeline that only reads a tab with `input:tab` is a v1.2 pipeline), or (with `catalogue`) some op step has an `ext` parameter given a value, or
(with `packs`) some op is in a pack vocabulary. With no options only the first two tests run. `recipeUsesV11` is unchanged and does not report slots.
Two members are source-breaking for code that switches exhaustively on them, and neither changes what a pipeline means: the `ShareErrorCode` `"packs-needed"`, and the
`PROTOCOL_VERSION` literal type.

### B.9 Run protocol (§8)

`PROTOCOL_VERSION` is **2**: `bake` gains `inputs`, and a v1.1 worker answers a message with that key with `fatal`, so a skewed page and worker would fail at the first run;
with the bump they fail at `init` with `E_PROTOCOL`. `StepReport` gains `out` and `implicit`, `paused` gains `dataInfo`, and `BakeOptions` gains `inputs` (and, from
PACKS.md, `deny`). `BakeError` has no new code, and `BakeResult` has no new top-level field. The runner drops `catalogue-mismatch`.

### B.10 Share links (§7)

Two new optional keys, `n` (the name of the main tab) and `t` (the tab bundle). A link to a pipeline that reads no tab is byte-identical to today's. The writer MUST NOT carry a
tab that no step names.

### B.11 An older reader and a v1.2 pipeline

| new feature | what a v1.1 reader does | safe? |
|---|---|---|
| a slot key on an op step | `unknown-field` at the key; a pipeline with slots is `invalid-recipe` | yes: it fails closed |
| an op from a pack or the core op `input:tab` | `unknown-op` | yes |
| an ext parameter string | not reachable: the op is unknown (`bad-param` if it were given a catalogue with one) | yes |
| the text of a slot step | `bad-value`, "expected ] followed by fork, …" | yes |
| `n` and `t` in a link | ignored; safe because the writer MUST NOT write them unless the pipeline names a tab, and such a pipeline is invalid in v1.1 | yes |
| `@implicit` on a line | `bad-value`: not one of `@pin`, `@break` and `@note` | yes |
| a `bake` message with `inputs` | refused by the message guard (`fatal`); with protocol 2, `init` fails first with `E_PROTOCOL` | yes |
| a `previousHashes` field | an old build does not read a catalogue it was not built with | n/a |
| a vector with `setup` | an old runner rejects the file against its schema | yes |

The messages are less explicit than a version error would be, which was accepted for v1.1 (A.11) and again here. A **new reader** reads every v1 and v1.1 pipeline, text and link
unchanged, and the goldens of §12 and CR101 to CR138 stand.

### B.12 The share dialog and helpers

The share dialog says "This pipeline needs Forge 1.2 or later; older versions show an error." when `recipeUsesV12` is true, names the packs the pipeline needs, lists each tab that the
pipeline reads with its size and a check box to leave it out (selected by default), and says when a tab is missing (UI.md §2.3). `inputNames` is the list of tabs, `opVocabs` and
`packsUsed` the lists of vocabularies and packs, and `dataSourcePath` and `StepReport.out` give the editor the schema of the data at a step (§8.2).

### B.13 Where the code differs from the proposal

The proposal was approved at Gate T1 on 2026-11-23 and implemented by RW1 to RW8 and RW10. RECIPES.md describes the code; the differences that a reader of the proposal needs:

- **Depth (§3.8, CR216).** The proposal said that eight nested slot levels are valid and nine are a `limit`. The root list is depth 1 and each slot step adds one, so **seven nested
  slot steps are valid and eight are a `limit`**; the raw JSON depth of the valid case is 21, under 64. The step count (CR219) is as proposed.
- **`pipe` values (CR211).** `pipe` takes `left`, `right` or `base`, so a `pipe` that is not one of them (`"up"`, `"step"`) is `bad-value` and a non-string `pipe` is `type`.
- **The schema file (§3.9).** The alternatives of the `if`/`then` are the five rows of the two tables, as proposed, but `recipe.schema.json` factors the key tests into the
  definitions `hasPipe`, `hasLeft`, `hasRight`, `hasBase` and `hasStep` and adds `"type": "object"` to each alternative. The acceptance is the same.
- **The catalogue view (§2.3).** `CatalogueOp` carries `inputKind` and `outputKind` (the proposal wrote them only in the compiler's view of the op), and the order of the optional keys
  is `previousHashes` after `hash` and `slot` last. The schema allows only `"right"` and `"step"` for `slot`.
- **`input:tab` (§2.1).** It is an FL word (`packages/ops/vocab/input.fth`) over one private primitive, `input:_read`, not a primitive of its own; its name, header and error are as proposed. The
  error is raised with `word: "input:tab"` in both layers (CR243), and its message reads "there is no input tab named '…'".
- **The per-step schema (§8.2).** `ExtKind.schema` is optional; a kind without it gives its columns through a `view` of no rows, which is how the `table` kind reports its schema.
- **Slots in the editor (§3.2).** The editor's normal form is `apps/web/src/state/slot-normal.ts`. An empty slot that it creates is `{ "steps": [] }`, which the validator reports as
  `missing-slot` (`empty`) until the lane has a step, so a slot step is live-checked as the user builds it.
- **Pins (§3.10).** An op with no vector in either release gets no previous hash (an empty vector set asserts nothing), the script does not run the vectors, and `pins-compat.json` is
  `{}` until the first real run on the pre-sweep tag.
- **Share (§7).** `n` is written only together with `i`. A name that is not a legal tab name is `malformed` at encode time, more than 16 tabs is `too-large`, and a bundle over
  `maxTabsBytes` is `input-too-large`. `packs-needed` also carries `input`, `inputEncoding`, `inputName` and `tabs`; the `paths` of `packsUsed` name the step, or `<if step>/test` for an
  `if` test.
- **Vectors (§9).** `pipe: "base"` is a value of a vector, with the lane rules of §3.9 enforced by the vector schema too; `setup`, `finish` and lane steps refuse `disabled`; the `ref` cap of
  1000 applies to the vector and to the help example, and a check pair keeps 200. A vector for a slot op is run on a stub runner where the shipped catalogue has no slot op.
- **Conversions (§5.3).** A conversion before a slot step is made only when `pipe` names a slot; the kind is unknown after a `return`, a `fork`, a `subsection`, a `repeat` and an `if`;
  the end-of-pipeline conversion is written after the last enabled main-line step. The catalogue's `conversions` are not part of `version`.
- **Named inputs in the app (§8.2).** The main input is not named implicitly. The web app's run controller passes every tab that `inputNames` lists, by name, and reruns when one of them
  changes; a link that carries tabs opens them. (This was a bug found by RW10: until then the controller passed none and a pipeline that read a tab failed with "no input tab named".)
- **CR263.** No test runs the exact pipeline of the case (§12.9).

### B.14 Decisions

The owner decided Q1 to Q16 at Gate T1 on 2026-11-23, accepting every recommended answer, with two changes that came from RELIX.md. Where each is now:

| # | Decided | Now in |
|---|---|---|
| Q1 | v1.2 with `"forge": 1`, not 2.0 | B.1, R31 |
| Q2 | a slot op is **derived** from its header, and the name of the slot parameter (`right` or `step`) selects the family | §2.3 |
| Q3 | a lane may start with something other than a source: it runs on a copy of the data entering the step | §3.2 |
| Q4 | `pipe` on a first step is valid; the editor's normal form clears it | §3.2 |
| Q5 | an N-ary union is a chain; `relix:fix` and `relix:iterate` are op steps with the slots `base` and `step` (this replaced the first draft's answer) | §3.2 |
| Q6 | a register cannot be a slot's source; a reference is accepted in `params` only | §3.2 |
| Q7 | a link carries only the tabs an `input:tab` or `relix:input` step names, each offered by the dialog and selected by default | §7.2 |
| Q8 | `PROTOCOL_VERSION` is 2 | §8.4 |
| Q9 | no `packs` field in the pipeline; `PackIndex`, `pack-not-enabled` and `packs-needed` instead | §8.2, §7.3 |
| Q10 | `previousHashes` for pins across hash changes | §3.10 |
| Q11 | `recipe.catalogue` is the core version or absent (PACKS PK9); the runner drops `catalogue-mismatch` | §3.1 |
| Q12 | `finish` beside `setup` in vectors | §9.1 |
| Q13 | the per-step schema travels in `StepReport.out` and in `dataInfo` of `paused` | §8.2 |
| Q14 | the validator reports no `slot-type`; `fit` and `E_TYPE` do | §3.7 |
| Q15 | ext strings are not normalised | §3.6 |
| Q16 | `relix:input` reads and parses a tab; the core op `input:tab` reads it as raw bytes | §8.2 |

### B.15 Editor plugins

An editor plugin that reads the text form needs the new closers (`] recipe:peek swap`, `] recipe:peek nip`) and the annotation `@implicit`; the plugin does not read pipeline JSON, so the
JSON needs no change there. Whether the plugin's diagnostics and completion know them is a backlog item for the forge-plugin repository (checked out next to this one), as it was for v1.1.

## Appendix C. Changes in v1.3

This appendix lists what Pipeline JSON v1.3 adds, with the section that defines it, and how an older reader fails. It adds no rule of its own; where it is short, the section named is the rule. The owner approved the design on 2026-12-15.

### C.1 What did not change

- A pipeline whose references have no path has the same canonical JSON, the same text (byte for byte), the same issues and the same share fragment as in v1.2 (the goldens of §12, CR124 and CR231).
- `"forge"` is `1` (R36). `RECIPE_FORMAT_VERSION`, `SHARE_FORMAT_VERSION`, the text header `\ forge-recipe 1` and the schema `$id` are unchanged. The step kinds are the eight of A.2, and no issue code, limit or export is added.
- No catalogue op is added and no hash changes: `value:get` and `value:to-text` are the ops of the `value` vocabulary (WP V1).

### C.2 Parameter values (§3.4, §3.4.1)

| form | meaning |
|---|---|
| `{ "ref": name }` | as in v1.1: the value of the register |
| `{ "ref": name, "path": text }` | the part of the value of the register at `text`, a path of `value:get`; `text` is at most 4096 code points; an empty path is the same as none and is not written |

### C.3 Issue codes (§3.7)

No code is added. A malformed path is `bad-value` at `<param>/path`: message "bad path at position N: why", `detail` `{ constraint: "value:get path", position: N }`. A `path` that is not a string is `type`; one over 4096 code points is `bad-value`; any other member of the reference is `unknown-field`. Scope is `unknown-register` at `<param>/ref`.

### C.4 Compiled FL (§5.2)

| parameter type | group of `{ "ref": "r", "path": "p" }` |
|---|---|
| `str`, `choice`, `regex`, `charset` | `$r "p" "error" "" value:get value:to-text` |
| `int`, `num`, `number`, `bool` | `$r "p" "error" "" value:get` |
| `bytes`, `toggle`, `key`, and any other type | `$r "p" "error" "" value:get` |
| `ext` | `$r "p" "error" "" value:get recipe:as-param` (R38, added after v1.3; before it, `$r "p" "error" "" value:get`) |

### C.5 Text form (§6.2, §6.3)

The text is the compiled FL, so it round trips: the parser reads `$r "p" "error" "" value:get` (and `value:to-text` for the text types, `recipe:as-param` for `ext`, where it may be absent) as `{ "ref": "r", "path": "p" }`. An empty path, a malformed path and a `value:to-text` that does not match the parameter type are errors.

### C.6 Exports

No export of `@forge/recipe` is added (§11.5 is unchanged). `RegisterRef` gains the optional `path`; `isRegisterRef` accepts both shapes; `registersInScope`, `registerInfo` and `recipeUsesV11` treat a reference with a path as a reference.

### C.7 Share links (§7)

A reference with a path round trips in the link, in the canonical JSON of the pipeline. A reference is not a literal, so a path never gives `secret-in-url`.

### C.8 The web app (UI.md §2.3)

In Register mode a text field after the register picker holds the optional path. The grammar error is the validator's issue shown in the parameter's error list. Renaming a register keeps the paths of the references to it.

### C.9 An older reader and a v1.3 pipeline

| feature | what a v1.2 reader does | safe? |
|---|---|---|
| `{ "ref": "r", "path": "p" }` in a parameter | the reference object is closed to `ref`: `unknown-field` at `<param>/path`, and the pipeline is `invalid-recipe` (the text is not run) | yes: it fails closed |
| the same in a share link | the fragment decodes, validation fails as above, and the link is refused with `invalid-recipe` | yes |
| the text `$r "p" "error" "" value:get` | `bad-value` ("only literals may come before the operation name") or `bad-param` (the number of groups), at the line | yes |
| a v1.3 pipeline's FL run by hand | runs: it is plain FL | n/a |

The messages are less explicit than a version error would be, which was accepted for v1.1 (A.11) and v1.2 (B.11). A **new reader** reads every v1, v1.1 and v1.2 pipeline, text and link unchanged.

## Appendix D. Data into text

A change after v1.2 that adds no field, step kind, issue code or limit to the pipeline JSON: only the compiled text of some pipelines
changes. The rule is in §3.3 and §5.3; this appendix is the checklist for an implementer of a second compiler.

### D.1 What changed

- **A new internal word**, `recipe:as-data ( v:any -- any )` in the `recipe` vocabulary (§4.3), written in FL (`packages/ops/vocab/recipe.fth`):

  ```forth
  : as-data ( v:any -- any )
    v type :> t
    t "int" = t "num" = or t "bool" = or t "record" = or t "list" = or
    [ v json:compact ] [ v ] if ;
  ```

  It gives the text of `value:to-text` (it calls `json:compact`, as that word does, and not `value:to-text` itself, so the `recipe` vocabulary does not pull in `value` and its dependencies) of an `int`, `num`, `bool`, `record` or `list`, JSON null included
  (null is a record underneath), and the value itself for every other tag. It is internal (never in the catalogue) and has no pin. Because it
  calls `json:compact`, the closure of a pipeline that uses the `recipe` vocabulary now includes `json` (a small primitive module).
- **A new built-in conversion in `planConversions`** (§5.3), planned in the same walk as the catalogue conversions and reported in the same
  `Conversion` list: `{ at: "before", path, op: "recipe:as-data", from: <the tracked kind>, to: "str" }`. It is not read from
  `Catalogue.conversions`. `StepLine.implicit` lists it like any other inserted line, but the worker's `StepReport.implicit` names only
  conversions that the catalogue declares, so it never appears there.
- **The type fit of the editor** (UI.md, WP 6.1): after a `record`, `list`, `int`, `num` or `bool`, an op whose data input is `str` or `bytes`
  is green, a conversion like the lift of a table, ranked after the ops that take the data as it is. After an output of `any` the type is
  unknown, so every op is green, as before; the generic ops (data input `any`) still rank last.

### D.2 What did not change

- The `@forge/lang` coercion table (LANGUAGE §4.2): `str` and `bytes` only. A hand-written FL word that is given an `int` where it takes `str`
  is an `E_TYPE` as before; only the compiler inserts the word.
- A pipeline that has no step taking text or bytes after a non-text value compiles to the same text, and the same canonical JSON, as before. A
  pipeline that failed with `E_TYPE` at a text op after an `int`, `num`, `bool`, `record` or `list` now runs. A pipeline whose data was a `str`
  or `bytes` at that step is unchanged at run time; with an `any` output before it, the text gains one `@implicit` line.
- The parser (§6.3) drops the line, so the text still parses to the canonical JSON. The line is on an op line of its own and carries
  no pin.
- The Relix conversions: an applicable catalogue conversion (the pair `from`, `to` of a pack) is inserted first and the word is not.
- Containers (R3): `fork`, `subsection`, `repeat` and `if` still begin with `recipe:as-bytes`. A `record` or `list` entering one is now its
  JSON text, and no longer an `E_TYPE`; a `quot`, a `file` and an ext value still are.

### D.3 Decisions

| # | Decision |
|---|---|
| D1 | The compiler inserts the conversion, visible as `@implicit`, and the coercion table of `@forge/lang` does not change. |
| D2 | One word decides at run time, so an `any` output (`value:get`, `value:from-json`) needs no second mechanism, and `bytes` is never decoded as UTF-8. |
| D3 | A number or a bool is its display form and a record or a list is compact JSON, the text of `value:to-text`; null is `null`. |
| D4 | Containers get the same conversion, by the same word, in front of their `recipe:as-bytes`. |
| D5 | Not at the end of the pipeline: the output pane already shows records and lists. |

**A later word for parameters (R38).** `recipe:as-param` uses `recipe:as-data` for the value of a register reference that
supplies an `ext` parameter, and also decodes `bytes`. It is part of an op line, not an `@implicit` line: it is not in the
`Conversion` list, and the parser reads it as part of the reference. The compiled text of a pipeline with a reference to an
`ext` parameter changes; its JSON and share link do not. A reader older than R38 refuses the new text (`bad-value` or
`bad-param` at the line), as in C.9. Data is not affected: `recipe:as-data` still leaves `bytes` alone.

### D.4 A relation before a generic op, and a table as a list of records

A second change that adds no field, step kind, issue code or limit; only the compiled text of some pipelines changes.

- **The rule** (§5.3, "A relation before a generic op"). In `planConversions`, an enabled op step that is not a slot step with
  lanes, whose catalogue `input` is `any`, whose name is neither in `NAMED_INPUT_OPS` nor `RECUR_OP` and whose output kind is not the tracked kind (a source that gives a relation, such as `relix:inline`, is left as it is), gets
  `{ at: "before", path, op: <the conversion>, from: <the tracked kind>, to }` where the conversion is the one that the catalogue
  declares with `atEnd: true` and `from` equal to the tracked kind. The tracked kind then becomes `to`. It is read from
  `Catalogue.conversions` only, so the package stays kind-blind. For the Relix pack this is `relix:run` (`0 relix:run  \ @implicit`).
- **What it makes possible.** `relix:select … → value:get "[0].name"` reads a cell of a query result, and `value:length` gives its rows.
  The `value` ops read a table (an ext value of kind `table`, which `relix:run` gives) as the list of records `table:to-records` gives:
  one record for each row, keyed by the column names, a null cell as JSON null. `value:get`, `value:length`, `value:to-text` and
  `value:to-json` work on it; `value:keys` of a table is `E_TYPE` (a list has no keys), so take a row first (`[0]`). Any other ext
  kind is as before: `value:get` reads nothing into it (`E_RANGE`; the whole value with an empty path), and the other `value` ops
  are `E_TYPE`.
- **What did not change.** Every existing plan: the Relix conversions (`relix:from`, `relix:run` at the end), `recipe:as-data`, slot
  steps and containers. A table or a relation is not written as text before a text step (`recipe:as-data` leaves an ext value as it
  is), so the "Suggested next" ranking after a table is unchanged. A pipeline that has no generic op after a relation compiles to
  the text it has today, and one that had a generic op after a relation, which failed with `E_TYPE` at run time, now runs.
- **Type fit** (UI.md). A generic op still fits any data and still ranks last after a relation, as after any other kind.

## Appendix E. Changes in v1.4

This appendix lists what Pipeline JSON v1.4 adds, with the section that defines it, and how an older reader fails. The owner approved the change at Gate M0 (2026-12-21); the design is MATH.md §4.4. (It is Appendix E because Appendix D, "Data into text", already exists.)

### E.1 What did not change

- A pipeline without `options` has the same canonical JSON, the same text (byte for byte), the same issues and the same share fragment as in v1.3.
- `"forge"` is `1`. `RECIPE_FORMAT_VERSION`, `SHARE_FORMAT_VERSION`, the text header `\ forge-recipe 1` and the schema `$id` are unchanged. The step kinds are the eight of A.2, and no catalogue op is added and no hash changes.
- The options of the math packs themselves (`math.mode`, `math.angle`, `math.complex`) are declared by that pack in its manifest when it exists; this version builds the mechanism only.

### E.2 The document (§3.1)

```jsonc
{ "forge": 1, "name": "Right angle", "options": { "math.angle": "deg" }, "steps": [ /* … */ ] }
```

A top-level, optional object of scalars with keys `<pack-id>.<name>` (§3.1). The schema member is `"options": { "type": "object", "maxProperties": 32, "propertyNames": { "pattern": … }, "additionalProperties": { "oneOf": [string of at most 64, number, boolean] } }`.

### E.3 Issue codes (§3.7)

`unknown-option` (a key no pack of the build declares) and `bad-option` (wrong type or outside the choices) are new; `pack-not-enabled` also covers an option of a known pack that is off. Structural problems keep the codes `type`, `limit` and `bad-value`. Unknown and bad options are errors; they are never warnings, because an option changes what a run computes.

### E.4 Text form (§6.2, §6.3)

```text
\ forge-recipe 1
\ name "Right angle"
\ option "math.angle" "deg"
\ option "math.complex" false
: main ( bytes -- any )
  …
;
```

One `\ option` line per option, after `catalogue`, in key order. The parser reads a JSON string key and a JSON string, number or boolean value; a repeated key, a key that is not a JSON string and any other value are `bad-value` with the line. Default-valued options are not written, because the compiler works on the canonical pipeline.

### E.5 Share links (§7)

`v=1&r=<payload>` as before: `options` is a member of the pipeline JSON inside `r`. A pipeline with only default options has the fragment of the same pipeline without them (CR412).

### E.6 Running (§8.2)

`BakeOptions.options` (a `Readonly<Record<string, string | number | boolean>>`, also a member of the `bake` message options, checked by the protocol guard: at most 32 entries, keys of the `OPTION_KEY_RE` form, scalar values) and the pipeline's own `options` are merged, the former over the latter, key by key, and become `RunOptions.options`. The baker's catalogue has no pack options, so the baker checks only the **shape** of a pipeline's `options` (the structural rules of §3.1) and takes the member out before the catalogue check; the page has validated the keys and values against the manifests (§3.1) and owns that check, as it owns `catalogue-mismatch` (§3.1). The console passes the options of the UI's session settings in `BakeOptions.options` (UI work, M6.4).

### E.7 Exports

`dropDefaultOptions`, `OPTION_KEY_RE` and the types of §11.5; `RECIPE_ISSUE_CODES` gains the two codes; `PackIndex.options` and `CatalogueView.options` are optional, so a caller that does not know options is unchanged.

### E.8 An older reader and a v1.4 pipeline

| feature | what a v1.3 reader does | safe? |
|---|---|---|
| `"options": {…}` at the top level | the document is closed to its five members: `unknown-field` at `/options`, and the pipeline is `invalid-recipe` (the text is not run) | yes: it fails closed |
| the same in a share link | the fragment decodes, validation fails as above, and the link is refused with `invalid-recipe` | yes |
| the text line `\ option "k" v` | the meta lines are `name`, `description` and `catalogue`: the line is not a meta line, so the parser expects the word line and refuses with `required` at that line | yes |
| a v1.4 pipeline's FL run by hand | runs: the option lines are plain FL comments, and the options are not set (the pack words then use their defaults) | n/a |

CR413 shows the first row with the schema of v1.3 (the schema without `options`). A **new reader** reads every v1 to v1.3 pipeline, text and link unchanged.

## Appendix F. Changes in v1.5

This appendix lists what Pipeline JSON v1.5 adds: variables that are kept in the browser, which the console and the pipeline share (UI.md §5.6). The owner approved the change on 2026-12-30.

### F.1 What did not change

- `"forge"` is `1`, and the step kinds are the eight of A.2. A pipeline that uses nothing of this appendix has the same canonical JSON, text, issues and share fragment as in v1.4.
- A `register` without `keep` is what it was. The page calls it a variable for this run.

### F.2 Storing: `keep` (§3.2)

```jsonc
{ "kind": "register", "name": "A", "keep": true, "steps": [ /* Step[] */ ] }
```

The children compute a value from a copy of the data, and it is stored under the name. `keep` is `true` or absent (`bad-value` otherwise). The step binds nothing: it is in no scope, `registersInScope` and `registerInfo` leave it out, a `{ "ref": … }` does not see it, and one name may be stored any number of times. `e`, `i` and `pi` are refused as names (`bad-value`), because a formula reads them as numbers; a register of the run may still have them.

### F.3 Reading: `{ "var": … }` and `var:recall`

A parameter reads a variable with `{ "var": name }`, with an optional `path` (§3.4.2). The op `var:recall ( any name:str -- any )` puts one into the main line or a lane and ignores the data above it, as `input:tab` does.

### F.4 Text form (§6)

`] recipe:peek "A" var:sto` closes the block of a kept variable, and `"A" var:rcl` is the literal group of a reference, with the path and the last word of §5.2 after it.

### F.5 Running (§8.2)

- `BakeOptions.variables` are the variables that the run may read, as `{ name, data }` with the text of `value-text.ts`. `BakeResult.variables` says what a run that succeeded stored and deleted; a run that failed stored nothing. **The baker keeps nothing**: the host decides.
- Before the first step, the first literal name that is read, is not among them and is not stored by a step before it in document order fails the run (`E_PARAM_INVALID`, `detail.reason` `no-such-variable`, `detail.variable`), as a missing tab does. A name that is only known when the step runs fails there.
- The page keeps the changes of a run that was started with **Run**, and of no other: an auto-run runs again while the pipeline is edited, so it only says what it would store. What a run stores starts no other run; a change by the console, by hand or in another tab runs a pipeline again that reads the variable.
- The baker loads the pack of a value's kind when the pack is on. A value whose pack is off is an error that says so.

### F.6 Helpers

`isVariableRef`, `isReference`, `variableUses(recipe)` (what the enabled steps read and store, in document order), `RESERVED_VARIABLE_NAMES`, `RECALL_OP`, `RECALL_PARAM`. `opVocabs` adds `var` for a pipeline that uses a variable.

### F.7 In a link (§7)

The pair `k` holds `[[name, value], …]` as UTF-8 JSON, each value the tagged JSON of `value-text.ts`. `ShareState.variables` gives them as `{ name, data }`; the encoder writes what it is given, so the page passes the ones that the user ticked and no other. At most 64 (`SHARE_LIMITS.maxVariables`) and 262,144 bytes inflated (`maxVariablesBytes`); a name that is not legal for a kept variable, a repeated one, or a value that is not an array is `malformed`.

`decodeShare` returns them as `variables`, on success and with `packs-needed`. It has not checked that a value is one. **Decoding stores nothing**: the page asks (UI.md §5.6).

### F.8 An older reader

It refuses a pipeline that uses any of this: `keep` and `var` are `unknown-field`, and `var:recall` is `unknown-op`. The share window says so. It ignores `k`.
