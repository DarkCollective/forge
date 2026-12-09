# Pipeline JSON v1.2, the Relix wave: historical note

Status: **implemented and folded into [RECIPES.md](RECIPES.md)**. This file is kept as a record. It is not a specification: RECIPES.md ("Pipelines, operations and the run host: Phase 2 specification, v1, v1.1 and v1.2") is the single reference, and its [Appendix B, "Changes in v1.2"](RECIPES.md#appendix-b-changes-in-v12) lists every new op field, parameter type, issue code, limit, export, catalogue field and protocol field, with its section number, for the author of a tool that reads the format.

## What it was

SP2 of the toolkit programme ([TOOLKIT.md](TOOLKIT.md) §13.3) wrote a proposal for the Relix wave of the pipeline format, approved by the owner at Gate T1 on 2026-11-23 with every recommended answer of its open questions accepted (two changes came from [RELIX.md](RELIX.md): `relix:fix` and `relix:iterate` are in the format as the slots `base` and `step`, and `relix:input` reads and parses a tab while a core op `input:tab` reads it as raw bytes). It followed the precedent of [RECIPES-1.1.md](RECIPES-1.1.md): a separate proposal first, approval by the owner, implementation by work packages, and then a fold-in. The wave keeps `"forge": 1`, so an older reader rejects a v1.2 pipeline with `unknown-field`, `unknown-op` or `bad-value` and never misreads it. Work packages RW1 to RW8 and RW10 implemented it, each with its tests, and RW9 folded the result into the main documents:

| WP | What |
|---|---|
| RW1 | the model for slots: types, `RECIPE_ISSUE_CODES` and limits, the schema, the validator rules, `normalise`, `resolve`, `pinRecipe`, the helpers, and the corpus `packages/recipe/test/corpus/v12/` |
| RW2 | ext parameters in the pipeline layer |
| RW3 | compilation, step map and text for slots and for the implicit conversions (`planConversions`, `@implicit`) |
| RW4 | the catalogue: `slot`, `previousHashes`, `conversions`, `SLOT_KINDS`, `SLOT_FAMILIES`, `hardKill`, rule 4 for `ext` |
| RW5 | protocol 2, named inputs, the core op `input:tab`, the per-step schema |
| RW6 | share: `n`, `t`, the tab bundle, `packs-needed`, `PackIndex`, `opVocabs`, `packsUsed` |
| RW7 | pins: `previousHashes` in the pin check, and the script `pins:compat` |
| RW8 | vectors and help examples: `setup`, `finish`, `inputs` and the slot fields |
| RW9 | this fold-in |
| RW10 | the web app's format-facing work: the run controller passes named tabs, the share dialog lists them, the issue texts |

The 68 conformance cases of the proposal (CR201 to CR268) were fenced `recipe-proposed` while their feature did not exist. They are now in RECIPES.md §12.9, with their numbers, fenced `recipe-case`. Each case is asserted by the tests named in its row of the index there.

## Where each section went

The source code still cites sections of this proposal (for example "RECIPES-1.2.md section 7.4" in `packages/worker/src/core.ts`). This table gives the section that now holds the text, as RECIPES-1.1.md does for its proposal.

| Proposal section | Now in |
|---|---|
| 1 What the wave contains | Appendix B, B.1 to B.12 |
| 2 Versioning: the facts | Appendix B.1 and B.11, R31 |
| 3 Ext parameters (X3) | §2.2 rule 4, §3.4 (the `ext` row, the coercion row, "Ext parameters"), §3.5, §3.6, §3.7 (`bad-param`), §3.8 |
| 4 Slots: the model and the JSON | §3.2 ("Slots on an `op` step"), §2.3 (`slot`, the families), R32 |
| 5 Slots: validation, scope and limits | §3.7 ("Slot rules", `relix:recur`, paths), §3.8, §3.9 (the schema) |
| 6 Compilation, step map, canonical text and implicit conversions | §5.2, §5.3 ("Slot steps", "Implicit conversions between ext kinds"), §5.4, §5.5, §6.2, §6.3, §6.4, §6.5, §2.3 (`conversions`), R35 |
| 7 Named inputs and the per-step schema (X5) | §8.2 ("Named inputs", "The per-step schema"), §2.1 (the vocabulary `input`), §8.4 |
| 8 Pack ops | §3.7 (`pack-not-enabled`, "Pack ops"), §7.3 ("Packs"), §8.2 ("Pack ops"), §3.1 (`catalogue` and packs), §3.10, R34 |
| 9 Pins across hash changes | §3.10, §2.3 (`previousHashes`) |
| 10 Op test vectors with setup steps | §9.1 ("Setup, finish, inputs and slots"), §9.3, §2.7 (help examples) |
| 11 Share URL | §7.1, §7.2, §7.3, §7.5 |
| 12 Run protocol | §8.2, §8.4, §11.5 |
| 13 Internal vocabularies: the §2.2 correction | §2.2 rule 2 (done by the proposal's own work package, before the fold-in) |
| 14 Lists: issue codes, limits, types, catalogue and protocol fields | Appendix B.4, B.5, B.8, B.9; §3.7, §3.8, §2.3 |
| 15 Conformance cases (CR201 to CR268) | §12.9 |
| 16 What an old reader does | Appendix B.11 |
| 17 Decisions (Q1 to Q16) | Appendix B.14 |
| 18 Work packages | the table above, and PLAN.md |
| 19 Answers to the asks of RELIX.md | `needsHardKill` for engine words: §2.3; the conversions: §5.3; `setup` in vectors and help examples: §9.1, §2.7; the slot parameter: §2.3; the 4096-character limit: §3.4 |

### The open questions

The owner accepted every recommended answer. Where each is now:

| # | Decided | Now in |
|---|---|---|
| Q1 | v1.2 with `"forge": 1`, not 2.0 | Appendix B.1, R31 |
| Q2 | a slot op is derived from its header; the name of the slot parameter selects the family | §2.3 |
| Q3 | a lane may start with something other than a source | §3.2 |
| Q4 | `pipe` on a first step is valid; the editor's normal form clears it | §3.2 |
| Q5 | N-ary union is a chain; `relix:fix` and `relix:iterate` have the slots `base` and `step` | §3.2 |
| Q6 | a register cannot be a slot's source | §3.2 |
| Q7 | a link carries only the tabs that a step names, offered by the dialog | §7.2, UI.md §2.3 |
| Q8 | `PROTOCOL_VERSION` is 2 | §8.4 |
| Q9 | no `packs` field in the pipeline | §8.2, R34 |
| Q10 | `previousHashes` for pins across hash changes | §3.10 |
| Q11 | `recipe.catalogue` is the core version or absent; the runner drops `catalogue-mismatch` | §3.1 |
| Q12 | `finish` beside `setup` in vectors | §9.1 |
| Q13 | the per-step schema travels in `StepReport.out` and in `dataInfo` | §8.2 |
| Q14 | the validator reports no `slot-type` | §3.7 |
| Q15 | ext strings are not normalised | §3.6 |
| Q16 | `relix:input` reads and parses a tab; `input:tab` reads raw bytes | §8.2 |

## Where the code differs from the proposal

The implementing packages made corrections and refinements. RECIPES.md describes the code, and Appendix B.13 lists them. The ones that matter to a reader of the proposal:

- **Depth.** Seven nested slot steps are valid and eight are a `limit` (the proposal said eight and nine): the root list is depth 1. The raw JSON depth of the valid case is 21.
- **`pipe` values.** `pipe` takes `left`, `right` or `base`; `"step"` is `bad-value`.
- **The schema file** factors the key tests into `hasPipe`, `hasLeft`, `hasRight`, `hasBase` and `hasStep`.
- **`CatalogueOp`** carries `inputKind` and `outputKind`, with the key order of RECIPES.md §2.3.
- **`input:tab`** is an FL word over a private primitive (`input:_read`).
- **The per-step schema** falls back to a `view` of no rows when a kind has no `schema` function.
- **Pins.** An op with no vector gets no previous hash; the script does not run the vectors; `pins-compat.json` is `{}` until the first run on the pre-sweep tag.
- **Vectors.** `pipe: "base"` is a value of a vector, with the lane rules enforced by the vector schema; `setup`, `finish` and lane steps refuse `disabled`.
- **The web app** passes the tabs that a pipeline reads to the run (a bug found and fixed by RW10).
- **CR263** is not ran by a test of its own.

## Open items

- **The help dialog** does not yet show the steps before and after an example's op (UI-TOOLKIT.md §9.1); `help.json` carries them.
- **The first real run of `pins:compat`** waits for the FL v0.2 sweep.
- **Editor plugin.** A backlog item for the forge-plugin repository, as for v1.1: whether its diagnostics and completion know `] recipe:peek swap`, `] recipe:peek nip` and the annotation `@implicit`. The plugin does not read pipeline JSON.
- **The proposal's edits to other documents** (section 19.2: TOOLKIT.md, UI.md, PLAN.md) were made by the work packages that own those documents; UI.md §2.3 now has the pointers listed in "Slots, named tabs and packs".
