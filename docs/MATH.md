# Math platform: kinds, kernel packs and topic packs (v2 of SYMBOLIC.md)

Status: **normative**. This document specifies the math platform as built. All phases, M0 to M7, are done and their gates passed (M0 to M2 on 2026-12-21, M3 and M4 on 2026-12-22, M5 and M6 on 2026-12-23, M7 on 2026-12-24). Since 2026-12-25 the eleven math packs are on channel `stable`: the public site carries them, all off by default (PLAN.md §9 item 32). A twelfth, `linalg`, joined them on 2026-12-27; it has the eigenvalues that M2.8 left out. `dimensions` and `chemistry` followed on 2027-01-02. Not built: M6.5 (the plot viewer, optional). The owner's decisions are in §14. This document was work package M0, the "SYMBOLIC.md v2" that [TOOLKIT.md](TOOLKIT.md) §9.3 calls work package SP5. It supersedes [SYMBOLIC.md](SYMBOLIC.md) (v1, 2026-11-11) and T56 for the math work only (MD1); the media and code packs stay deferred.

It builds on [PLAN.md](PLAN.md) (§1 principles, §3.5 primitives, §5 security, §7 to §9 work packages, orchestration and decisions), [LANGUAGE-0.3.md](LANGUAGE-0.3.md) (FL v0.3: §4 the `ext` value, §5 generic words, §6 tagged literals, §11 `charge`), [PACKS.md](PACKS.md) (manifest, kinds, dependency-closure loading, capabilities), [TOOLKIT.md](TOOLKIT.md) (§5.3.1 third-party vocabularies, §6 extension values, §9 the symbolic pack, T56), [RECIPES.md](RECIPES.md) (pipeline JSON, currently v1.3), [UI-TOOLKIT.md](UI-TOOLKIT.md) (viewers, ext parameters) and [UI.md](UI.md) (§4 CSP). Section references to code are to files in this repository as of the date above.

> **Project rule.** Forge is inspired by the HP 48 calculators, not compatible with them (SYMBOLIC.md S1, restated here). Command names, text syntax, error messages, tables and example text are Forge's own. No HP command names, ROM tables or documentation text are copied, and keystroke, RPL and object-format compatibility are not goals. The same independence holds for any other calculator or algebra system.

> **Packages are frozen.** `packages/*` hold frozen Phase 1 and 2 contracts (CLAUDE.md). Phase M1 (§12) changed several of them: `packages/lang` (the VM, `PrimitiveContext`, `ExtKind`), `packages/recipe` (pipeline format v1.4), `packages/worker` (run options), `packages/packs` (manifest) and the prose of the documents in §15. The owner approved these changes with this document at Gate M0; they are listed in §4. Phases M2 to M7 change no frozen contract.

## Contents

1. Goal and scope
2. Where we are (verified against the source)
3. Architecture: three layers
4. The language layer (Phase M1)
5. The kind tower
6. The kernel packs
7. Extending the kernels with data
8. Topic packs
9. Viewers and UI
10. Security and limits
11. Testing
12. Phases, gates and work packages
13. SYMBOLIC.md: what stands
14. Decisions and open questions (MD1 to MD19)
15. Changes needed in other documents

---

## 1. Goal and scope

The owner wants the level of mathematical support that the HP 48 calculators had, with **packs** that add domains, the way the HP 48's expansion libraries did. The earlier design (SYMBOLIC.md) planned one symbolic engine. This document specifies a **platform**: a small number of first-party kernel packs that define value kinds and generic arithmetic, and any number of topic packs, written in FL only, that add domain knowledge as data and words on top.

Three properties define the platform:

1. **Kinds compose.** A rational, a complex number, a quantity with a unit, a symbolic expression and a matrix are different `ext` kinds from different packs. They work together through the language's generic arithmetic: `2[m] * x`, a matrix of complex numbers with rational parts, and `(1/3) + 0.5` all work with the ordinary `*` and `+` (§5).
2. **Topic packs extend by data, not by registration.** A topic pack is FL only. It extends a kernel by returning **rule sets and tables as explicit values** that words take as arguments or merge (§7). Nothing is registered globally, and a pipeline means the same thing whichever packs happen to be enabled.
3. **Everything that can run is bounded.** Every kernel operation charges its work to the run's step counter, so `maxSteps`, the deadline and abort apply to math as to any FL word (§4.3, §10).

### 1.1 Coverage map

What "HP 48-level" means here, by capability group. The right-hand columns say where Forge puts it and in which phase.

| Capability group | Forge's home | Phase |
|---|---|---|
| Exact integers (bigint), floats | core (today) | done |
| Exact rationals, exact and approximate modes | `math` pack, kind `rat`, option `math.mode` | M2 |
| Complex numbers, principal branches | `math` pack, kind `cplx`, option `math.complex` | M2 |
| Vectors and matrices, determinant, inverse, linear systems | `math` pack, kind `matrix` | M2 |
| Rank, eigenvalues, LU, QR, LQ, Schur, singular values, least squares, the Fourier transform | topic pack `linalg` | done |
| Dimensional analysis | topic pack `dimensions` | done |
| Chemical formulas and equations | topic pack `chemistry` | done |
| Rounding, parts of a number, remainder, roots, percentages, number styles | `math` pack (`calc`, `math`), the console (UI.md §5.5) | done |
| Unit objects, conversion, unit arithmetic | `qty` pack, kind `qty`, `unitlib` tables | M3 |
| Algebraic objects, unbound names, evaluate, substitute, user functions | `symbolic` pack, kind `sym` | M4 |
| Collect, expand, simplify, pattern rewriting | `symbolic` pack | M4 |
| Derivative, integral, limits, Taylor series, sums, differential equations | topic pack `calculus` | M5 |
| Isolate a variable, polynomial roots, numeric root finding | topic pack `solving` | M5 |
| Statistics, regression, distributions, counting, gamma | topic pack `statistics` | M5 |
| Time value of money | topic pack `finance` | M5 |
| Physical constants, an equation library | topic packs `constants`, `eqlib` | M5 |
| A solver form, linked equations | `eqlib` (`eqform`), the console (UI.md §5.4) | done |
| Number theory, finite fields, elliptic curves | topic packs `numtheory`, `fields` | M5 |
| Modes (exact or approximate, angle unit, complex results) | pipeline options (v1.4) | M1, M2 |
| 2-D expression display, matrix grid | viewers | M6 |
| Plots | not built: a plot viewer was optional work (MD17) | M6.5 (not built) |
| Named variables | the console (`sto`, `rcl` and the Variables list) and the pipeline (UI.md §5.6) | done |
| Programming, loops, user words, lists, base conversion | FL and core (today) | done |

**Non-goals.** HP RPL or file compatibility; a directory tree; variables that change a result unseen (a stored variable is read only where a line asks for it, UI.md §5.6, and fills a letter of a formula only through `algebra:fill-in`, SYMBOLIC.md S9); a graphical equation editor; a general theorem prover; arbitrary-precision decimals (MD6); anything that runs code from data. When a kernel cannot find a closed form it says so with an error. It never returns a wrong answer silently (SYMBOLIC.md §1).

Two framings keep the scope honest, as in SYMBOLIC.md §1. A computer algebra system is open-ended, so "supported" means **a documented rule set with test vectors** (§11), not "everything a textbook can do". And the platform is judged by whether a topic pack written by someone else, under the rules of an untrusted unit, can add a domain (the proof pack of WP M5.4).

---

## 2. Where we are (verified against the source)

This section is the survey made before Phase M1, kept as the record: it describes the state at that date, not today's. It separates what was implemented from what was only specified. Each row names the file or section that shows it.

### 2.1 The language

| Item | State | Evidence |
|---|---|---|
| The `ext` tag | **Implemented.** `Value` has the variant `{ tag: "ext"; kind: string; v: unknown }`. | `packages/lang/src/types.ts` (the `Value` union, `"ext"` in `ParamType`); LANGUAGE-0.3.md §4.1 |
| The kind registry | **Implemented.** `registerExtKind`, `getExtKind`, `listExtKinds`, `ext`, `extText`, `extRepr`, `kindConformance`; process-wide, idempotent, last registration wins. | `packages/lang/src/ext.ts`; §4.2 |
| `ext{kind}` headers, `str` to `ext` coercion through `fromText`, equality, size metering | **Implemented.** | `packages/lang/src/vm.ts` (slot check for `ext`), `values.ts` (`coerceExt`, `equals`, `sizeOf` cases for `ext`); LANGUAGE-0.3.md §4.3 to §4.7 |
| Tagged literals `tag"text"` (X4) | **Implemented.** The reader emits a `tstr` token for a registered tag; the compiler evaluates the literal at compile time with the registered parser and emits `lit` of `ext(kind, payload)`. An unregistered tag stays `E_LEX`. | `packages/lang/src/reader.ts` (`tstr`), `compiler.ts` (`literal`, `getLiteralTag`), `ext.ts` (`registerLiteralTag`); §6 |
| Generic words (L10) | **Declared, not implemented.** `GenericWord` and `ExtMethods` exist as types, and `ExtKind.methods` is carried, but nothing reads it: `ext.ts` says "dispatch is work package L10". No `.methods` read exists in `vm.ts`, `values.ts` or `primitives.ts`. Core `+` is declared `( number number -- number )` and its body rejects a non-number with `E_TYPE`. | `packages/lang/src/ext.ts` (comment on `ExtMethods`); `packages/lang/src/vocab/core.ts` (`arith`, header of `+`); LANGUAGE-0.3.md §5 |
| `charge` and `cost` (L8) | **Not implemented.** `PrimitiveContext` has exactly `signal`, `limits` and `scope`. The only `charge` in `vm.ts` is the private `chargeStep` for combinator iterations. `PrimitiveDef` has no `cost`. | `packages/lang/src/types.ts` (`PrimitiveContext`, `PrimitiveDef`); `vm.ts` (`chargeStep`); LANGUAGE-0.3.md §11 |
| Re-entry from a kind method into generic arithmetic | **Not specified anywhere.** §5.3 lets a method call `ctx.charge` and nothing else. | LANGUAGE-0.3.md §5.3, §11.3 |
| Modes as pipeline options | **Not specified.** `RunOptions` has no field for them. | `packages/lang/src/types.ts` (`RunOptions`) |
| Reserved kind names | `RESERVED_EXT_KINDS` lists `null`, `array` (language), `table`, `relation`, `relix-expr` and `rat`. Only `rat` of the math kinds is reserved, and it is assigned to "the symbolic pack". The manifest check `kind-reserved` covers only the core names (`CORE_KIND_NAMES`: `table`, `null`, `array`); `kind-clash` refuses a name that another pack in the checked set owns. A pack-owned reserved name such as `rat` is therefore protected only against packs that are checked together with its owner. | `packages/lang/src/ext.ts`; `packages/packs/src/names.ts`, `validate.ts` (`checkKinds`); PACKS.md §1.4, §2.4 |
| FL spec text | LANGUAGE.md is still "v0.2"; v0.3 is a proposal approved at Gate T1 and folded in later (L14). `FORGE_LANG_VERSION` is `"0.0.0"`. | `docs/LANGUAGE.md` line 1 and status; `packages/lang/src/index.ts` |
| Core mathematics | `+ - *` are exact on `int` (bigint, capped by `maxIntBits`) and give `num` when either operand is `num`; `/` is **float** division, `( number number -- num )`, E_DIV_ZERO on a zero divisor (D29); `sqrt` of a negative is `E_RANGE`, `sqrt 16` is `4.0`; the transcendental words call host `Math` and refuse a non-finite result with `E_RANGE`. | `packages/lang/src/vocab/core.ts`, `numeric.ts`; `core.test.ts` (C152) |
| Limits | `DEFAULT_LIMITS`: `maxSteps` 10 000 000, `maxReturnDepth` 10 000, `maxIntBits` 65 536. `UNTRUSTED_LIMITS`: `maxSteps` 5 000 000, `maxIntBits` 16 384, `maxMillis` 10 000. | `packages/lang/src/types.ts`; `packages/worker/src/types.ts` |

**Summary.** The ext tag, the kind registry and tagged literals are implemented. Generic dispatch (L10) is declared only. `charge` (L8) is not implemented. Besides those two, M1 adds three things that no document specifies yet: re-entry, pack verbs and options (§4.2, §4.4).

### 2.2 Packs and pipelines

| Item | State | Evidence |
|---|---|---|
| Pack system | **Built.** `packs/demo` and `packs/relix` are in this repository; eight more packs come from `DarkCollective/forge-packs` at a pinned commit. | PACKS.md status line, §1.4; `forge-packs.lock.json`; PLAN.md §9 items 21, 22 |
| Manifest | Fields include `requires.packApi`, `requires.packs` (pack ids, at most 16, no ranges, acyclic), `vocabularies[]` with `internal`, `kinds[]` (`name`, `label`, `viewer`, `paramHelper`, `parser`), `conversions[]`, `entries.worker` and `.page`, `capabilities.effects` (`+async`, `+random`, `+time`, `+media`), `externalCode`, `budget`. There is no field for options, for tagged-literal tags or for contributions. | `packages/packs/src/manifest.schema.json`; PACKS.md §2.2, §2.3 (`requires.packs`), decision PK4 |
| How a pack registers a kind | The pack's worker entry default-exports a `WorkerPack` whose `registerKinds(register)` calls `register(kind)`; `packs/demo/src/worker.ts` is the model. | PACKS.md §4.5; `packs/demo/src/worker.ts`, `packs/relix/manifest.json` |
| Loading | Dependency-closure loading: the page computes the set of vocabularies a pipeline needs; `requires.packs` closes the enabled set. `sourceVocabs` finds the vocabularies a user unit names by its `USING:` forms and qualified words, **not** by tagged-literal tags. | PACKS.md §4.4, §4.1 |
| Fragment invariant | An op's catalogue entry, including its hash, depends only on core and on the packs it requires, never on which other packs are enabled. | PACKS.md §5.1 |
| Third-party code | Third-party sharing is FL-only vocabularies that import as untrusted units: no primitives, no kinds, no capabilities. Today the one untrusted unit is `user`; named third-party vocabularies are a proposal (TOOLKIT §5.3.1, steps 1 to 3). | TOOLKIT.md §5.3, §5.3.1; PACKS.md §1.2; UI.md §5.1 |
| Pipeline format | v1.3, additive over v1: `"forge": 1` stays; the document has the keys `forge`, `name`, `description`, `catalogue`, `steps` and **no other keys**. There is no options field. | RECIPES.md §3, §3.1, Appendix C |
| Viewers | A viewer per `ext` kind, text fallback when none; `rat` needs no special viewer. Parameter helpers for `ext{kind}` fields, with a dependency-free parser module shared by the worker and the page. | UI-TOOLKIT.md §1.2, §1.3, §1.9, §3; PACKS.md §4.5 |
| CSP | `script-src 'self' 'wasm-unsafe-eval'`, `img-src 'self' data: blob:`, no `eval`, no inline style, viewer DOM built with `createElement` and `textContent`; canvas works. | UI.md §4 rules 1 to 6; TOOLKIT.md §5.5 |
| Name clashes | A core pipeline vocabulary **`units`** exists (FL, exact rational conversion of text; `units:convert`). Core also has `arith` (exact decimal text arithmetic), `decimal`, `bigint`, `float`, `prime`, `set` and `search`. A pack cannot define words in a core vocabulary (`E_READONLY`). | `packages/ops/vocab/units.fth`, `arith.fth`; PACKS.md §1.1 |
| Deferral | The symbolic pack is deferred by T56 (2026-11-24): "one goal at a time", Relix first. Relix is built. | TOOLKIT.md §3 T56, §9 |

### 2.3 What changes in the earlier plan

- TOOLKIT §9.3 says the symbolic pack "starts at what SYMBOLIC.md called Stage B" and skips Stage A's record encoding and shadowing. This document keeps that, and adds the kernel split of §3.
- PACKS §1.4 lists one `symbolic` pack owning `sym`, `rat`, `cplx`, `qty`, `matrix`. This document proposes three packs (MD2).
- LANGUAGE-0.3 §5.4 decided that user-written `GENERIC:` and `METHOD:` are not proposed and that a kind's TypeScript methods are the only source of methods. This document keeps that, and it is the reason topic packs extend by data (§7).

---

## 3. Architecture: three layers

```
Layer 1  language (core, frozen contracts)       M1
           generic dispatch (L10), charge (L8), re-entry, verbs, options (v1.4)
              |
Layer 2  kernel packs (first party: TypeScript kinds + FL words)
           math       kinds rat, cplx, matrix            M2
             |
           qty        kind  qty, unitlib                 M3
             |
           symbolic   kind  sym, symlib, rewrite engine  M4
              |
Layer 3  topic packs (FL only; third parties too)        M5
           calculus  solving  statistics  finance  numtheory  fields
           constants  eqlib  linalg  dimensions  chemistry
```

The arrows are `requires.packs` (PACKS.md §2.3, decision PK4: ids only, no ranges, acyclic). The dependencies, as the manifests declare them:

| Pack | Layer | `requires.packs` | Kinds owned | Vocabularies |
|---|---|---|---|---|
| `math` | 2 | none | `rat`, `cplx`, `matrix` | internal: `rat`, `cplx`, `matrix`, `math`; public (text ops for pipelines): `calc` |
| `qty` | 2 | `math` | `qty`, `unitlib` | internal: `qty`, `unitlib`; public: `quantity` (not `units`, which core owns), `hms` |
| `symbolic` | 2 | `math`, `qty` | `sym`, `symlib` | internal: `sym`, `symlib`, `symlayout`; public: `algebra` |
| `calculus` | 3 | `symbolic` | none | `calculus` |
| `solving` | 3 | `math`, `symbolic` | none | `solving` |
| `statistics` | 3 | `math` | none | `statistics` (and internal helpers) |
| `finance` | 3 | `math`, `symbolic` | none | `finance` |
| `numtheory` | 3 | `math` | none | `numtheory` (and internal helpers) |
| `fields` | 3 | `math` | none | `fields` (and internal helpers) |
| `constants` | 3 | `math`, `qty` | none | `constants` |
| `eqlib` | 3 | `math`, `qty`, `symbolic`, `solving`, `constants` | none | `eqlib`, `engineering` (and the internal helpers `eqdata` and `eqform`) |
| `linalg` | 3 | `math`, `symbolic`, `solving` | none | `linalg` (and the internal helper `la`) |
| `dimensions` | 3 | `math`, `qty`, `symbolic` | none | `dimensions` |
| `chemistry` | 3 | `math`, `qty` | none | `chemistry` (and the internal table `elements`) |

Notes:

- `symbolic` requires `qty` because the `sym` text grammar accepts `2[m]` (§6.3) and `sym` holds `qty` leaves. The code does not import `qty`: it reaches the kind through the registry (`getExtKind("qty")`), so M3 and M4 could be built in parallel (§12; `qty` merged first, so no stub was needed).
- A topic pack owns no kind and no primitive. If a topic needs a new kind (a polynomial type, a finite-field element, a graph), that topic is first-party and its kind goes to a kernel pack or a new first-party pack with a rank in the tower (MD5, §5.2).
- **Where the code lives (MD11, decided 2026-12-21).** The three kernel packs live in this repository (`packs/math`, `packs/qty`, `packs/symbolic`): they own kinds and must move in step with `packages/lang`. Topic packs live in `DarkCollective/forge-packs`, as the eight packs of PQ16 do (PLAN.md §9 item 22).
- Packs are never loaded from a remote source and the manifest rules of PACKS.md §1.2 hold: same-origin, built with the site, off by default (PK14), with the enable offer for a shared pipeline (PACKS.md §7.4).

### 3.1 Why layers, and why three kernel packs

The HP 48's algebraic, unit, complex and matrix objects share one object system. Forge's equivalent is the `ext` mechanism plus generic words. The kernel packs split by **cost and by independent use**: a user of matrices should not pay for the symbolic engine, and a user of units should not need a CAS. The ranked dependency (`math` below `qty` below `symbolic`) is the order of the kind tower (§5.2): each pack may hold values only of kinds below its own. Splitting also lets M3 and M4 run in parallel and keeps each pack's budget (PACKS.md §3.5) small and reportable. The alternative, one pack, is MD2.

---

## 4. The language layer (Phase M1)

Four additions to the language, in this order of dependency. Each changed frozen contracts, was approved by the owner at Gate M0 and was built in Phase M1. LANGUAGE-0.3.md is the specification where it already covers the item.

### 4.1 Generic dispatch (L10), as specified

Implemented exactly as LANGUAGE-0.3.md §5: a closed list of generic `core` words (`+ - * / pow min max fpow atan2`, the unary maths words, `< > <= >=` through `compare`, `len nth cat slice rev`); header text and hashes unchanged; when no operand is `ext` the old path runs bit for bit; otherwise the candidates are the kind of the first `ext` operand (deepest first), then the kind of the other operand if it is `ext` of another kind; the first method that returns a value other than `undefined` wins; if all decline, `E_TYPE` with `detail.expected = "number"` and `detail.word`. Plain `int` and `num` operands reach a method as tagged `Value`s, and **the kind decides how to lift them**. Cases C431 to C445 are the acceptance tests.

This document adds no change to that section. It uses three consequences:

1. Dispatch order is by operand position, never by kind name or registration order (§5.3). The platform's cross-pack rule (§5.3 below) is therefore built **only** from the decline mechanism.
2. `=` and `<>` never dispatch (LANGUAGE-0.3.md §4.5), so equality between an `int` and a `rat` of the same value is false unless the producer demoted the result (§5.4).
3. A method may throw a `ForgeError` (`E_RANGE`, `E_DIV_ZERO`, `E_COERCE`) and must be pure and deterministic.

### 4.2 Re-entry: `ctx.generic` and pack verbs (new, WP M1.3)

A kind's method often needs generic arithmetic on values it contains. `cplx` adds two complex numbers whose parts may be `int`, `num` or `rat`; `matrix` multiplies elements of any scalar kind; `sym` folds constants of any numeric kind. LANGUAGE-0.3.md §5.3 as first written let a method call only `ctx.charge`. The interface added:

```ts
interface PrimitiveContext {
  // existing: signal, limits, scope; from L8: charge(n)
  /** Runs the same dispatch as the VM for a word of the closed list; throws E_TYPE if every candidate declines. */
  generic(word: GenericWord, args: readonly Value[]): Value;
  /** The same for a pack verb (below). */
  verb(name: string, args: readonly Value[]): Value;
  /** A pipeline option (§4.4), or undefined if the pipeline does not set it. */
  option(key: string): string | number | boolean | undefined;
}
```

Rules:

- `generic` with **no `ext` operand** calls the core word's own function directly, so plain-number results, errors and `maxIntBits` limits are core's.
- Nesting depth is capped at **32**. A deeper call raises `E_LIMIT_RETURN` with `detail.where = "generic"` (an existing, uncatchable code, D19). The cap is a constant of the VM, not a new field of `Limits`.
- Each call costs one step (`charge(1)`), so a method that loops over a matrix is bounded by `maxSteps` and is interruptible through the polling of §4.3.
- `generic` and `verb` are synchronous and pure. They are available to methods and to ordinary primitives.

**Pack verbs.** The closed list of core generic words has no word for `>num` (approximate), `re`, `im`, `conj` or `exact?`, which every math kind must answer. Adding them as core words would put math into the language. Instead:

- `ExtKind` gains an optional `verbs?: Readonly<Record<string, (args, ctx) => Value | undefined>>`, parallel to `methods`, with the same decline rule and the same candidate order.
- A verb is **declared by the pack that defines the words that call it**. The verb set of the platform is owned by `math` and is listed in §6.1 (`>num`, `exact?`, `re`, `im`, `conj`, `arg`). The kernel packs above `math` implement them for their kinds because they require `math`.
- A pack word that exposes a verb is an ordinary primitive: `math:>num` returns an `int` or `num` unchanged (converted by the core rule) and otherwise calls `ctx.verb(">num", [x])`.
- A verb has **no plain-number behaviour of its own**: `ctx.verb` with no `ext` operand is `E_TYPE`. The primitive that exposes it handles plain numbers first.

Alternative considered: extend the closed list of §5.2 with these words. Rejected for v1 because every core word is a hash and a catalogue change, and these verbs have no meaning outside the math packs. See MD16 (§14).

### 4.3 `charge` and `cost` (L8), as specified

Implemented as LANGUAGE-0.3.md §11: `PrimitiveContext.charge(n)` adds `n` to the step counter, throws `E_LIMIT_STEPS` past `maxSteps`, polls the abort flag, the signal and the deadline at every multiple of 1024 charged units and on `charge(0)`; the charge depends only on inputs and algorithm, so Node and a Worker stop at the same instruction; `PrimitiveDef.cost` is optional; no existing primitive changes. Cases C567 to C572.

How the kernels use it (SYMBOLIC.md S8 and S19, joined): one unit per node visited, per rule application, per generic call, and `1 + ceil(bits / 64)` per big-integer operation. This **replaces** SYMBOLIC.md's private tick budget and async yielding: a kernel primitive is synchronous and calls `charge`; the Worker watchdog (RECIPES.md §8.5, R14) stays the backstop. Limits in the style of SYMBOLIC.md §6 are named constants in each pack, tightened for untrusted runs.

### 4.4 Modes as pipeline options (new, WP M1.4)

The HP 48 has mode flags. Forge has none, because a flag stored in the runtime would make a shared pipeline depend on the viewer's state (SYMBOLIC.md S10, S18). Forge turns the modes into **pipeline options**, part of the pipeline document and the share link. The number style of the console (standard, fixed, scientific, engineering: UI.md §5.5) is not an option, because it changes what is shown and no result; in a pipeline `calc:format-numbers` writes the numbers of a text in a style.

**The options (v1):**

| Key | Values | Default | Effect |
|---|---|---|---|
| `math.mode` | `exact`, `approx` | `exact` | Whether a kernel function of an exact operand may return a `num` (§5.5) |
| `math.angle` | `rad`, `deg`, `grad` | `rad` | The unit of the real angles a math function reads (`sin`, `cos`, `tan`, `cplx:polar`) and returns (`asin`, `acos`, `atan`, `atan2`, `math:arg`); a complex result is always in radians (§6.1, MD19) |
| `math.complex` | `true`, `false` | `true` | Whether a function of a real math-kind operand may return a `cplx` (for example `sqrt` of a negative `rat`) or raises `E_RANGE` |

**Rule: modes never change what a core word does on plain numbers.** `-0.5 ln` is `E_RANGE` whatever the options are, and `2 sqrt` is `1.4142135623730951`. This is the bit-identity rule of LANGUAGE-0.3.md §5.1, and it is why options are read only by kind methods and pack words. It holds for `math.angle` too: core `asin` and `atan2` on plain numbers return radians whatever the option says. Where a user wants the effect on plain numbers, they lift explicitly (`cplx:make`, `rat:make`).

**Pipeline format v1.4** (Appendix E of RECIPES.md, written by M1.4), additive in the way v1.1, v1.2 and v1.3 were (RECIPES.md §3):

```jsonc
{ "forge": 1, "name": "…", "options": { "math.mode": "approx", "math.angle": "deg" }, "steps": [ … ] }
```

- A top-level, optional `options` object of scalar values. A pipeline without it is a v1.3 pipeline with the same canonical JSON, text and share fragment, and `forge` stays `1`, so an older reader rejects `options` with `unknown-field` and never misreads it (RECIPES.md Appendix C.9 is the precedent).
- An option equal to its default is **omitted** from the canonical form, so equal pipelines have equal text. A default may not change after release; a changed behaviour is a new key.
- Keys are `<pack-id>.<name>`. A pack declares its options in its manifest (new optional field `options`: key, label, type `choice` or `toggle`, choices, default), so the validator, the UI and the share decoder know them without loading pack code. New issue codes: `unknown-option`, `bad-option`.
- At run time `BakeOptions.options` becomes `RunOptions.options` and `ctx.option(key)`. The console passes the options of the current pipeline the same way (UI.md).
- **FL code cannot set an option.** There is no `set-mode` word in v1. Explicit alternatives exist: `math:>num` to approximate, unit literals for angles, `rat:make` to build an exact value (MD12).

### 4.5 Names, registry and manifest (WP M1.5)

- `RESERVED_EXT_KINDS` in `ext.ts` gains `cplx`, `qty`, `sym`, `matrix`, `symlib`, `unitlib` and `dec` (reserved, not built, MD6). The list is informational: `registerExtKind` refuses only `null` and `array`, so the language does not guard the pack-owned names. Ownership is enforced by the manifest check: `kind-reserved`, with the owner table `KIND_OWNERS` in `@forge/packs`, makes `@forge/packs` refuse a reserved pack-owned name unless the pack is the declared owner (a small table of name to pack id: `relation` and `relix-expr` to `relix`, `rat`, `cplx`, `matrix` to `math`, `qty` and `unitlib` to `qty`, `sym` and `symlib` to `symbolic`). The words "the symbolic pack" in the comment and in LANGUAGE-0.3.md §4.2 become the three pack names.
- `ExtKind` gains the optional `verbs` (§4.2) and an optional `rank?: number`, which the VM never reads: it is the kind's place in the tower (§5.2), published in the registry so that a method can compare ranks without importing another pack.
- The manifest `kinds[]` entry gains an optional **`tag`**, the tagged-literal tag of the kind (`rat`, `cplx`, `qty`, `sym`, `matrix`, `symlib`, `unitlib`). Reason: `sourceVocabs` finds vocabularies by `USING:` forms and qualified words only (PACKS.md §4.4), so a user unit that writes `sym"x^2"` and names no vocabulary would not load the pack and the literal would fail with `E_LEX`. With `tag`, the closure also loads the pack that owns a tag the source uses.
- Conformance cases for all of §4 start at **C595** (the next free number after LANGUAGE-0.3.md §17's C594).

### 4.6 What the language does not change

User-written generic words stay out (LANGUAGE-0.3.md §5.4). No new tag, no global flag, no `eval`, no user-defined parsing (D8). `=` does not dispatch. A plain number's behaviour is bit-identical with or without the packs.

---

## 5. The kind tower

### 5.1 The kinds

| Kind | Pack | Payload (immutable) | Holds | Text form (also `fromText`, literal tag, pipeline parameter) |
|---|---|---|---|---|
| `rat` | `math` | `{ n: bigint, d: bigint }`, `d >= 1`, `gcd(n,d) = 1` | integers | `1/3`, `-7/2` |
| `cplx` | `math` | `{ re: Value, im: Value }`, each `int`, `num` or `rat` | below `cplx` | `1/2+3i`, `1.5-2i`, `i` |
| `matrix` | `math` | `{ rows, cols, vector, cells: Value[] }` row-major; at most 4096 cells | any scalar kind below `matrix`, mixed | `[[1, 2], [3, 4]]`, vector `[1 2 3]` |
| `qty` | `qty` | `{ value: Value, unit: UnitExp }`; `value` is `int`, `num`, `rat` or `cplx` (MD13); `unit` is a record of unit symbol to non-zero integer exponent, keys sorted | below `qty` | `2[m]`, `9.81[m/s^2]` |
| `unitlib` | `qty` | tables of units and constants (§7) | n/a (a library, not a number) | §7.3 |
| `sym` | `symbolic` | a canonical expression tree (§6.3) with a cached node count and byte size | leaves of any kind below `sym` | `x^2+3*x`, `2[m]*x` |
| `symlib` | `symbolic` | sections of ordered rules and definitions (§7) | n/a | §7.2 |

`int` and `num` are core tags and rank below every kind.

**A complex number is not a `sym` leaf outside a `qty`.** `sym` has no `cplx` leaf of its own: a complex number written in an expression is the tree `re + im*i` (`i` is the constant), and `sym:eval` builds a `cplx` value from it where both parts are exact numbers. Only the value of a `qty` leaf may be a `cplx` (§6.2). The text of a `qty` with a fractional value is `1/2[m]` (§6.2); in a `sym` the value of a quantity leaf is written in parentheses, `(1/2)[m]`, which is also how the printer writes it.

**Containment rule.** A kind may hold, inside its payload, only values of kinds **below it** in the tower, plus `int` and `num`. `matrix` is the one container of scalars of any kind below it, and a matrix never holds a matrix. This is what makes the decline rule of §5.3 terminate: a method that lifts an operand only ever calls generic words on lower kinds.

### 5.2 The kind order (MD3, decided 2026-12-21)

One total order, defined by this document and published as `ExtKind.rank` (§4.5):

```
int, num  <  dec (reserved)  <  rat  <  cplx  <  qty  <  sym  <  matrix
rank:                  5         10      20      30     40       50
```

The gaps leave room for a later first-party kind (MD5) without renumbering. Reasons for each step:

- `rat` embeds in `cplx` (real part), `qty` (value), `sym` (leaf) and `matrix` (cell), so it is lowest.
- `cplx` embeds in `qty`: a quantity may hold a complex value (impedance `(3+4i)[ohm]`, phasors; MD13, decided 2026-12-21). A `cplx` is a number, a `qty` is a number with a unit, so `cplx < qty`.
- `sym` holds `qty` leaves (`2[m]*x`), so `qty < sym`. A `qty` never holds a `sym`: a unit of an unknown amount is a `sym` product, not a quantity.
- `matrix` holds cells of any scalar kind, `sym` included, so it is highest. A `sym` never holds a `matrix`: a matrix whose entries are symbolic is a `matrix` of `sym`.

The ranking is not a claim about mathematics. It is the order in which mixed operations are resolved (§5.3). Kinds with no rank (`table`, `relation`, `null`, `array`) are foreign: every math method declines them, and the dispatcher raises `E_TYPE`.

### 5.3 The decline rule

> **Every method of a math kind declines (returns `undefined`) if any operand is an `ext` value of a kind with a higher rank, or of a kind with no rank. Otherwise it handles the operation, lifting plain numbers and lower kinds as §5.4 says.**

Because the language tries the first `ext` operand's kind first and then the other (LANGUAGE-0.3.md §5.3), the **highest kind among the operands always handles the operation**, whatever the operand positions. A pack's methods need no knowledge of other packs, only of ranks. Pseudocode every math method starts with:

```ts
// self: the rank of this kind
for (const a of args) {
  if (a.tag !== "ext") continue;                 // int or num: lift
  const r = getExtKind(a.kind)?.rank;
  if (r === undefined || r > self) return undefined;   // a higher or foreign kind decides
}
```

A method that cannot handle a lower kind also returns `undefined` (`qty` handles `cplx`, MD13, so it does not decline one); if no candidate handles it the dispatcher raises `E_TYPE`. A method that **can** tell the operands are inconsistent (a dimension mismatch, `E_UNITS`, MD15) throws instead of declining, so a later candidate cannot give a misleading answer.

### 5.4 Lifting and demotion

**Lifting** (what a method does with an operand of a lower kind, or a plain number):

| Operand | into `rat` | into `cplx` | into `qty` | into `sym` | into `matrix` |
|---|---|---|---|---|---|
| `int` | `n/1` | `(n, 0)` | dimensionless value (only for `*`, `/`, `pow`; for `+ -` an `E_UNITS` mismatch) | number leaf | scalar for `* /` only; `+ -` decline |
| `num` | not a `rat` (the result is `num`, §5.5) | `(x, 0)` as `num` parts | as `int` | number leaf (float coefficient) | as `int` |
| `rat` | itself | real part | as `int` | leaf | as `int` |
| `cplx` | not lifted | itself | as `int`: a dimensionless value that is the `cplx` (MD13) | leaf | as `int` |
| `qty` | not lifted | not lifted | itself | leaf, folded into the coefficient (§6.3) | as `int`, units kept per cell |
| `sym` | not lifted | not lifted | not lifted | itself | as `int` (cells become `sym`) |

**Demotion.** A method returns the **lowest kind that represents its result exactly**. A `rat` result with `d = 1` is an `int`. A `cplx` result with `im = 0` is its real part. A dimensionless `qty` is its number. A `sym` result that is a plain number is that `int`, `num` or `rat`. A `matrix` never demotes (a 1x1 matrix stays a matrix). So `rat"1/2" rat"1/2" +` is `int` 1, and `=` on it works with an `int` 1.

**Complex demotion as built (M2.2).** A `cplx` result whose imaginary part is an exact zero or a float `+0.0` is its real part. A float `-0.0` is **kept** as a cut-side marker (the lower side of a cut; `x-0.0i` in the text), so `conj` of `x-0.0i` is `x+0.0i`, which demotes to `x`. A real `x` lifts to `x + 0i` with imaginary part `+0` (exact for an exact `x`). The text form is the real part first, then the imaginary part (`3+4i`, `-i`, `1/2-3/4i`); `4i+3` is not accepted. A `cplx` has two parts of one family, both exact (`int` or `rat`) or both `num`. Division by a zero divisor, including float zero, is `E_DIV_ZERO`, as core's `/` gives it.

**Literals and `fromText` do not demote**: the tag names the kind. `rat"4/2"` is a `rat` with `d` = 1 and `sym"2"` is a `sym` holding 2, so a pipeline parameter `ext{sym}` accepts "2". Each kind provides a word `<kind>:norm` that demotes explicitly. `=` between `rat"2"` and `2` is false (LANGUAGE-0.3.md §4.5); this is documented and a one-line `norm` fixes it.

### 5.5 The exactness rule (SYMBOLIC.md S10, kept)

- `int`, `rat`, exact `cplx`, exact `qty` and `sym` are **exact**. A `num` anywhere in the operands makes the numeric result `num`. A `cplx` with a `num` part has both parts `num`. A `sym` with a `num` leaf is still a `sym` (it holds `x` or `pi`), with a float coefficient.
- Converting a `rat` to `num` is correctly rounded (nearest, ties to even), done with bigint arithmetic, not `Number(n) / Number(d)`.
- Core `/` on two `int`s stays float division (D29, and the bit-identity rule). **Exact division is a word**, `rat:ratio ( a:any b:any -- any )`: the exact quotient of two exact numbers, demoted (`6 3 rat:ratio` is `2`, `1 3 rat:ratio` is `1/3`). This resolves SYMBOLIC.md open question 9; SYMBOLIC.md S10's "`sym:/` is exact on ints" cannot hold, because a plain `int` pair never reaches a method.
- A function of an exact operand that has no exact result (`sin` of `rat"1/2"`, `sqrt` of `rat"2"`): with `math.mode` = `exact` the method raises `E_RANGE` with `detail.reason = "no exact result"` and a message that names `math:>num` and the `symbolic` pack; with `approx` it returns `num` (MD10). A perfect square returns an exact result in both modes. With the `symbolic` pack the user writes `sym"sqrt(2)"`, which stays symbolic.
- **`rat` rules as built (M2.1).** `fpow` is the float word: it always gives a `num`, whatever the operands. `pow` takes an `int` exponent only (a `num` base, or a `num` or non-integer `rat` exponent, is `E_TYPE`; `fpow` is the float word); a negative exponent inverts. The limit on a literal's size is the default `maxIntBits`. `atan2(0, 0)` is 0, as the host gives it. **`cplx` as built (M2.2):** `fpow` accepts a `num` base with a `cplx` exponent (and the converse), approximately; `pow` is for an `int` exponent only, so `int` to a `cplx` power and `cplx` to a `num` power through `pow` are `E_TYPE`. `math:arg` and the inverse functions in degree mode: see §6.1 and MD19.
- `rat` ordering: `<`, `>`, `<=`, `>=` through `compare` against `int`, `num` and `rat`. `cplx` has no order (`E_TYPE`). `qty` orders values of one dimension; `compare` of quantities with a `cplx` value is `E_TYPE`, as `cplx` is. `sym` and `matrix` have none.

### 5.6 Limits that belong to the kinds

Every kind validates its payload at construction and declares `limits` (LANGUAGE-0.3.md §4.2): `rat` parts at most `maxIntBits` each; `matrix` at most 4096 cells and 256 per side (1024 cells untrusted; a text of at most 64 KiB, §10); `sym` as in §10; `qty` unit exponent record at most 16 symbols. **As built (M2.3 to M2.4):** the largest square matrix is 64 by 64 (4096 cells), and with no empty matrix. A method cannot ask whether the run is untrusted, so the matrix methods infer it from a lowered `maxValueBytes` and then apply the 1024-cell cap. This is an **accepted limitation (owner, 2026-12-21)**: keep the heuristic. A literal or a `fromText` cannot see the run's limits (the language is frozen here), so an untrusted run can carry a matrix literal or parameter of up to 4096 cells; every matrix method and verb (and so every `matrix:` word) refuses an operand over the cap with `E_LIMIT_VALUE` before doing any work (M2.7b), so only `len` and `=` can still read such a matrix, and its size is bounded by the 64 KiB text cap; revisit it, with an explicit signal in the language, if another kind needs the same distinction. `sizeOf` is O(1): every payload stores a precomputed byte count (the contract of LANGUAGE-0.3.md §4.2, tested by `kindConformance` in `ext.ts`).

### 5.7 Worked dispatch traces

Notation: `[a, b]` are the operands, deepest first; "candidates" is the list of §4.1.

**T1. `qty"2[m]" sym"x" *`** (a quantity times a symbol)

1. `*` is generic; operand 1 is `ext{qty}`, so the entry sequence skips the `number` check (LANGUAGE-0.3.md §5.1). Candidates: `[qty, sym]` (first `ext` operand's kind, then the other).
2. `qty` method for `*`: operand 2 is `ext{sym}`, rank 40 > 30, so it **declines**.
3. `sym` method for `*`: both operands have rank at most 40. It lifts `qty"2[m]"` to a leaf, builds `mul[2[m], x]`, and applies canonical form C1' (§6.3): the quantity folds into the coefficient and is placed first. Result: `ext{sym}` with text `2[m]*x`.
4. With the operands swapped (`sym"x" qty"2[m]" *`) the candidates are `[sym, qty]`; `sym` handles it first and the result is the same node.

**T2. `rat"1/3" 0.5 +`** (the sum `(1/3) + 0.5`)

1. Operand 1 is `ext{rat}`, operand 2 is a plain `num`. Candidates: `[rat]`.
2. `rat` method for `+`: no operand has a higher or foreign rank. The `num` operand triggers the exactness rule: `1/3` is converted to the nearest `num` (about 0.3333333333333333), added to 0.5 with float addition, and the result is checked finite. Result: a `num` close to 0.8333333333333333, not a `rat`.
3. `rat"1/3" 1 +` instead gives `rat"4/3"`: the `int` lifts to `1/1`, and the sum is `4/3`, which stays `ext{rat}`.
4. `rat"1/2" rat"1/2" +` gives the `int` 1 (demotion).

**T3. A matrix of `cplx` with `rat` parts, `M cplx"1+i" *`** where `M` is `matrix"[[1/2+3/4i, 2], [0, 1/3]]"`

1. Candidates: `[matrix, cplx]` (first `ext` operand is the matrix). `matrix` has the highest rank, so its method handles it. The second operand is a scalar of a lower kind, so `*` broadcasts: for each cell `e` it calls `ctx.generic("*", [e, s])`.
2. Cell (0,0), `[cplx(1/2, 3/4), cplx(1, 1)]`: candidates `[cplx]` (same kind). The `cplx` method multiplies as `(ac - bd) + (ad + bc)i`, calling `ctx.generic` on the parts: `1/2*1 - 3/4*1 = -1/4` (`rat` method) and `1/2*1 + 3/4*1 = 5/4`. Result `cplx(-1/4, 5/4)`.
3. Cell (0,1), `[int 2, cplx(1,1)]`: candidates `[cplx]`. The `cplx` method lifts `2` to `(2, 0)`; parts are `int`: `cplx(2, 2)`.
4. Cell (1,0), `[int 0, cplx(1,1)]`: result `(0, 0)`, which **demotes** to the `int` 0.
5. Cell (1,1), `[rat 1/3, cplx(1,1)]`: candidates `[rat, cplx]`. `rat` declines (a `cplx` is above it). `cplx` lifts `1/3` to `(1/3, 0)` and gives `cplx(1/3, 1/3)`.
6. The matrix method collects the four cells into a new `ext{matrix}` and returns it. Each `generic` call charged one step (§4.2). The viewer shows `[[-1/4+5/4i, 2+2i], [0, 1/3+1/3i]]`.

**T4. `qty"1[m]" qty"1[s]" +`** (a dimension error)

Candidates `[qty]`. The `qty` method sees two quantities of different dimension and **throws** `E_UNITS` (MD15) with `detail.dimension = { left: "L", right: "T" }`. It does not decline, because no other kind could give a correct result. `qty"1[m]" 1 +` throws the same way (a plain number is dimensionless); `qty"1[m]" 2 *` gives `2[m]`.

**T5. `cplx"1+i" qty"2[m]" *`** (a complex value in a quantity, MD13)

1. Candidates `[cplx, qty]` (the first `ext` operand is the `cplx`, then the other operand's kind). The `cplx` method is called first: a `qty` is above it in rank (§5.2), so it **declines**.
2. The `qty` method is called with `[cplx(1, 1), qty(2, {m: 1})]`. It lifts the `cplx` to a dimensionless quantity whose value is `cplx(1, 1)` (the `cplx` becomes the value; its unit record is empty).
3. For `*` it multiplies the values and combines the exponents. The values go through `ctx.generic("*", [cplx(1, 1), int 2])`: candidates `[cplx]`; the `cplx` method lifts `2` to `(2, 0)` and gives `cplx(2, 2)` (one step charged, §4.2). The exponents are `{}` and `{m: 1}`, so `{m: 1}`.
4. The result is `qty(cplx(2, 2), {m: 1})`. The unit is not empty, so it does not demote to a number; the value is kept as a `cplx` (a `cplx` with a zero imaginary part would have demoted to its real part first). The viewer shows `(2+2i)[m]`.
5. For contrast, `cplx"1+i" qty"2[m]" +` is `E_UNITS`: the `cplx` is dimensionless and `2[m]` is not. And `(1+i)[m] (1-i)[m] *` has the value `cplx(2, 0)`, which demotes to the `int` 2, so the result is `2[m^2]`.

---

## 6. The kernel packs

In the word tables of this section and of §7, a type written `symlib`, `unitlib` or `sym` stands for `ext{symlib}`, `ext{unitlib}` or `ext{sym}`; `any` is any value. The headers here are as designed; the vocabulary files of the packs are the reference.

### 6.1 `math`

Kinds `rat`, `cplx`, `matrix` (§5.1). Written in TypeScript for the kinds and their methods; words and tables in FL where FL is fast enough (PLAN.md §3.5 and §9 item 9: FL first, a primitive only where FL cannot express the work or is too slow at 64 KiB).

**Words (headers in the FL grammar, LANGUAGE.md §5.4).**

| Word | Effect | Notes |
|---|---|---|
| `rat:make` | `( n:int d:int -- any )` | exact fraction, demoted; `d` of 0 is `E_DIV_ZERO` |
| `rat:ratio` | `( a:any b:any -- any )` | exact quotient of two exact numbers (§5.5) |
| `rat:num` `rat:den` | `( any -- int )` | numerator and denominator; of an `int`, itself and 1 |
| `rat:norm` `cplx:norm` | `( any -- any )` | demote explicitly (§5.4); `qty:norm` and `sym:norm` do the same in their packs |
| `cplx:make` | `( re:any im:any -- any )` | from two real parts, demoted |
| `cplx:polar` | `( r:any theta:any -- any )` | from modulus and argument; reads `theta` in the unit of `math.angle` |
| `math:>num` | `( any -- any )` | verb: every exact number inside becomes `num`; a `sym` keeps its symbols |
| `math:exact?` | `( any -- bool )` | verb |
| `math:re` `math:im` `math:conj` `math:arg` | `( any -- any )` | verbs; of a real number, `x`, 0, `x`, 0 (for a negative number `arg` is pi, 180 in `deg` mode, 200 in `grad` mode); `norm` is not a verb |
| `math:mode` `math:angle` `math:complex?` | `( -- str )` and `( -- bool )` | read the options of §4.4 |
| `math:half-turn` | `( -- int )` | half a turn in the unit of `math.angle`: 180, 200, or 0 in radians |
| `math:log1p` `math:expm1` | `( u:num -- num )` | ln(1 + u) and e^u - 1, accurate also near 0 |
| `math:largest` `math:smallest` | `( -- num )` | the largest decimal and the smallest above 0 |
| `matrix:from-list` `matrix:to-list` | `( rows:list -- any )`, `( any -- list )` | a list of lists of scalars of any math kind |
| `matrix:identity` | `( n:int -- any )` | |
| `matrix:rows` `matrix:cols` `matrix:at` | `( any -- int )`, `( any i:int j:int -- any )` | |
| `matrix:transpose` `matrix:trace` | `( any -- any )` | |
| `matrix:det` `matrix:inv` | `( any -- any )` | fraction-free (Bareiss) elimination over generic arithmetic, so exact for `rat`, `cplx` and `sym` cells; `det` of a singular matrix is 0; `inv` of one is `E_RANGE` with `detail.reason = "singular"` |
| `matrix:solve` | `( a:any b:any -- any )` | solve `a x = b`; `a` is `m x n` with `m >= n`, `b` a vector of length `m` (result a vector of length `n`) or an `m x p` matrix (result `n x p`); an overdetermined system (`m > n`) is solved when the extra rows agree; `E_RANGE` if singular, fewer equations than unknowns, or inconsistent |
| `matrix:dot` `matrix:cross` `matrix:vnorm` | vectors | `vnorm` is the Euclidean norm |
| `matrix:null-space` | `( m:any -- list )` | an FL word: a basis of the `x` with `m x = 0`, as lists of whole numbers with no common factor, from cells that are whole numbers or fractions (`E_RANGE` for others); `dimensions` and `chemistry` stand on it, and `linalg:null-space` takes decimals and complex cells too |
| `matrix:map` | `( m:any f:quot -- any )` | an FL word over `matrix:from-list` |
| `math:trunc` `math:sign` `math:exponent` | `( any -- int )` | the whole part towards zero; -1, 0 or 1; the power of ten in scientific notation |
| `math:frac` | `( any -- any )` | what stands after the point, with the sign of the number |
| `math:round-to` | `( x:any places:int -- any )` | a half away from zero, by the decimal as it is written; negative places round to tens and so on |
| `math:remainder` | `( x:any y:any -- any )` | of whole numbers, fractions and decimals |
| `math:root` | `( x:any k:int -- any )` | the real k-th root; an odd root of a negative number is negative |
| `calc:*` | `( str ... -- str )` | the public text ops for pipelines: `fraction`, `approximate`, `round`, `number-part`, `remainder`, `root`, `percent`, `percent-share`, `pi-fraction` (a decimal as a multiple of pi: the smallest denominator up to 1000 that agrees with its digits), `random` (numbers from a seed: the first 53 bits of each eight bytes of SHA-256 of `seed:0`, `seed:1`, …, by `math:seeded`), `format-numbers`, `complex`, `polar`, `rect`, `det`, `inverse`, `transpose`, `trace`, `multiply`, `solve`, `show-matrix` and `matrix-text`, in the form of SYMBOLIC.md §3.6 |

**Function methods.** `cplx`, `rat` and `matrix` implement the generic arithmetic and maths words they have a meaning for. Everything else declines and gives `E_TYPE`. The `cplx` functions (`sqrt ln exp sin cos tan asin acos atan sinh cosh tanh pow`) use the **principal branch**, with an explicit table of branch cuts and one vector per cut (MD8; SYMBOLIC.md Q5 carried). The reference conventions are the standard ones for complex elementary functions (ISO C99 Annex G, and Kahan's analysis of branch cuts); signed zero is kept for `num` parts, which JavaScript has; exact parts have none, and on a cut they take the continuity from above for `ln`, `sqrt` and `pow`, as the table fixes.

**Verbs as built (M2.5).** The six verbs are `>num`, `exact?`, `re`, `im`, `conj` and `arg`. `norm` is not a verb: it is the per-kind words `rat:norm` and `cplx:norm`. `arg` of an exact negative number follows the mode: radians give `E_RANGE` ("no exact result") in exact mode and the `num` pi in approx mode; degrees give the `int` 180 in both. `conj` of `x-0.0i` is `x+0.0i`, which demotes to `x` (the lower side of a cut becomes the upper side).

**Options.** `math.angle` governs the **real angles** a math function reads and returns (MD19). It is **read** by `sin`, `cos`, `tan` of a `rat` (`rat"1/2" sin` reads `1/2` in degrees or radians; in degrees the angle is reduced modulo 360 exactly first, and the multiples of 30, and of 45 for `tan`, are exact) and by `cplx:polar`. It is **returned** by `asin`, `acos`, `atan`, `atan2` on a `rat` operand and by `math:arg` (on a fraction, a complex number, a matrix cell or a plain number): in `deg` mode a real result is in degrees. The result is an exact `int` where the radian result is a rational multiple of pi and the operand is an exactly known value (`asin`, `acos` of 0, +-1/2, +-1; `atan` of 0, +-1; `atan2` and `math:arg` on the axes and diagonals; `-1 math:arg` is 180), in both modes; otherwise `E_RANGE` "no exact result" in exact mode, and in approx mode the `num` `radians * 180 / pi`. **A complex result is always in radians**: `asin` of a `cplx`, or of a `rat` outside [-1, 1] with `math.complex` true, even where it demotes to a real; a complex operand of `sin`, `cos`, `tan` is in radians (its imaginary part has no angle). A `qty` with an angle unit ignores the option and converts. `math.complex` = `false` makes `sqrt` of a negative `rat` raise `E_RANGE` as core's `sqrt` does; `true` returns a `cplx`. `math.mode` as §5.5.

**Findings of M2.7 (where this section was silent, now as built).**
- `min` and `max` of mixed kinds return the operand they pick, with its own kind, as core does for `int` and `num` ("keeping its tag"): `rat"1/2" 1.0 min` is the `rat`, not a `num` made by the exactness rule. `cplx` has no order (`E_TYPE`).
- `pow` of a vector is `E_RANGE` (shape: not square), as is a non-square matrix.
- A function with no exact result for an exact operand (`abs` of an exact `cplx` such as `1+2i`, `sqrt` and the transcendental functions of a `rat` or `cplx`) is `E_RANGE` ("no exact result") in exact mode and the float answer in approx mode. `abs` of a `cplx` is its real modulus: a `num` in approx mode (`sqrt 5` for `1+2i`), never a `cplx`; `sqrt` and `ln` of a non-real `cplx` are `cplx`.
- A literal over a limit fails at load time as `E_SYNTAX`; the same text through `coerce` or `fromText` is `E_LIMIT_VALUE`.
- The offset in the error of a malformed `1/` differs: `cplx` points at the slash, `rat` after it. Not unified.

**Matrix details.** A vector is a matrix with `vector = true` and is **always one row**; a column of numbers is an n by 1 matrix (MD7, decided). A vector times a matrix is a vector (the vector read as a row), and a matrix times a vector is a vector (read as a column); a vector times a vector is `E_TYPE` pointing to `matrix:dot`. `nth` of a matrix is a row vector, and `cat`, `slice` and `rev` work on rows; there is no empty matrix (an empty `slice` is `E_RANGE`). The transpose of a vector is an n by 1 matrix. `matrix:dot` is the plain bilinear sum with no conjugation (a Hermitian product is `dot a (conj b)`). Pivoting: for exact cells the pivot of a column is the first row whose entry is not exactly zero; with any `num` cell everything is converted to the `num` family and the pivot is the entry of largest magnitude (the first of equals), singular only when every candidate is exactly 0.0. The 4096-cell cap means square matrices up to 64 by 64 (§5.6). `*` is the matrix product for two matrices, scalar broadcast for a scalar (§5.4), the dot product for two vectors of equal length is `matrix:dot`, never `*` (so `*` stays associative). `/` by a scalar only; division by a matrix is `matrix:solve` or `matrix:inv`. `pow` with an `int` exponent is repeated multiplication; negative exponents use the inverse. `len`, `nth`, `cat`, `slice`, `rev` dispatch through the structure words of LANGUAGE-0.3.md §5.2 (on rows). Eigenvalues are not in the pack; a numeric QR for real symmetric matrices was an optional work package (M2.8) and is not built.

### 6.2 `qty`

Kind `qty`, kind `unitlib`, and the **unit tables** as data (§7.3). Reference: SYMBOLIC.md §3.8, with the changes below.

- **Name.** The pack is `qty`, its value vocabulary `qty` (internal) and its pipeline vocabulary `quantity`, because core already owns the pipeline vocabulary `units` (§2.2) and a pack cannot define into a core vocabulary. The core `units` ops (text conversion of length, mass and so on) stay as they are; `quantity:convert` is the quantity-aware equivalent.
- **Representation.** `{ value, unit }` as in §5.1. `value` is `int`, `num`, `rat` or `cplx` (MD13: impedance `(3+4i)[ohm]`; the part types of a `cplx` value are those of §5.1). The unit is an exponent record of unit symbols, normalised: equal symbols merge, zero exponents drop, keys sort by code point (D30).
- **Arithmetic.** `+` and `-` need equal dimensions (the right operand converts to the left's unit); `*`, `/` and `pow` (integer exponent) combine exponents; a dimensionless result demotes to a number; `compare` for equal dimensions (a quantity with a `cplx` value has no order: `E_TYPE`, as `cplx`). A dimension mismatch is `E_UNITS` with `detail.dimension` (MD15, T4). The arithmetic on the values goes through `ctx.generic`, so a `cplx` value follows the `cplx` rules (§5.4, §5.5). `sqrt` of a quantity halves even exponents, else `E_RANGE`.
- **Affine units** (degC, degF) are accepted only by `qty:convert`; arithmetic on them is `E_TYPE` (SYMBOLIC.md S12 stands), and an affine unit with a `cplx` value is `E_TYPE` too.
- **Tables.** A **unit table** gives, for each unit symbol, its dimension (exponents of the seven SI base dimensions) and an **exact** factor to the SI coherent unit, as a rational. The base table covers SI base and derived units, SI prefixes and the common non-SI units, from the SI brochure and the exact definitions of the international yard and pound (the same sources `units.fth` cites). Standard data tables are allowed (PLAN.md §9 item 19) and each records its source in its file header. Angle units (`rad`, `deg`, `grad`, `turn`) have the one irrational factor, a rational multiple of pi: a conversion to or from `rad` gives a `num` (documented, with vectors).
- **Constants** are `qty` values named in a `unitlib` section: the SI defining constants are exact; measured constants are exact decimals with their source year in the entry and the uncertainty kept as a field that arithmetic does not propagate.
- **Words** (internal vocabulary `qty`): `qty:make ( value:any unit:str -- any )`, `qty:convert ( q:any to:str -- any )`, `qty:base ( any -- any )`, `qty:value`, `qty:unit`, `qty:dimension ( any -- str )`, and the `-with` forms that take a `unitlib` (§7). `unitlib:parse`, `unitlib:merge`, `unitlib:base` as in §7.
- **Pipeline ops** in the public vocabulary `quantity`: `convert ( str to:str -- str )`, `base ( str -- str )`.

**`qty` as built (M3.2).** Payload and text, then the method table, then the decisions.

- **Payload.** `{ value, terms, dim, factor, pi, offset, unitText, bytes }`. `value` is always demoted (a `rat` with `d` = 1 is an `int`, a `cplx` with a zero imaginary part is its real part). Each term of the unit record carries the resolution of its symbol (dimension, exact factor, power of pi, offset) from the library the quantity was made with, so arithmetic needs no library and a quantity made with a custom unit works on its own; the aggregate of the record, its canonical text and the byte size are cached. At most 16 symbols and exponents of magnitude at most 16 (`E_LIMIT_VALUE` past either, also for a product or a power); the same symbol resolved differently in two operands (two libraries that disagree) is `E_RANGE` with `reason "conflict"`.
- **Text.** `2[m]`, `1/3[m/s^2]`, `-9.81[m/s^2]`, `1.5e-7[s]`, `(3+4i)[ohm]`, `2[1]`: the value (an integer, `n/d`, a decimal with a point or an exponent, or a complex number in parentheses in the text form of `cplx`), then the unit expression in brackets, no space between. The unit is read against the base library (a literal or `fromText` of a quantity made with another library reads back only where the base defines its symbols). The canonical unit text is the one of `unitlib:unit` (`kg*m/s^2`, `1/s`, `1`), and the canonical text round-trips. `@` atoms are not units of a quantity. A text over 64 KiB, an integer over `maxIntBits`, a unit expression over 1024 code units or more than 16 symbols is `E_LIMIT_VALUE`; a malformed text, an unknown, ambiguous or offset-in-a-compound unit symbol is `E_COERCE` at the offset of the first wrong character or of the symbol (`detail.reason`, `detail.symbol`); a complex value with an offset unit is `E_TYPE`. Literals and `fromText` do not demote the kind (`qty"2[1]"` is a quantity; `qty:norm` demotes).

| Word | Behaviour |
|---|---|
| `+` `-` | equal dimensions, else `E_UNITS` (`detail.dimension = { left, right }`, a plain number's dimension is `1`); the right operand is converted to the unit of the left, exactly; a pi in the factor (degrees against radians) makes the sum a `num`; the result has the left's unit |
| `*` `/` | values through `ctx.generic`, exponents added or subtracted; `/` is exact on `int` operands (`1[m] 3[s] /` is `1/3[m/s]`); a zero divisor is `E_DIV_ZERO`; `2[m] 3[km] *` is `6[km*m]` (symbols are never merged across prefixes) |
| `pow` | an `int` exponent (or a `rat` with `d` = 1) only; a negative one is the exact reciprocal; a `rat`, `num` or quantity exponent is `E_TYPE`, as for `rat` and `cplx` (the square root is `sqrt`); every unit exponent is multiplied, so `m^17` is `E_LIMIT_VALUE`. As built (M4.12): a `num` value is raised by `fpow`, so the result is a `num` for every exponent, 0 included; 0.0 to a negative power is `E_DIV_ZERO`, a result that is not finite `E_RANGE` |
| `neg` `abs` | of the value, unit kept; `abs` of a complex value is its real modulus per the math rules (`(3+4i)[ohm] abs` is `5[ohm]`) |
| `sqrt` | every exponent must be even, else `E_RANGE` (`reason "odd exponent"`); an exact value is lifted to a fraction, so a perfect square is exact and any other follows `math.mode` (exact: `E_RANGE` "no exact result"; approx: a `num`) |
| `min` `max` `compare` and `< > <= >=` | equal dimensions, else `E_UNITS`; the operands are compared after converting the right to the left's unit; a complex value is `E_TYPE`; `min` and `max` return the operand they pick, as it was, and a tie goes to the first |
| `sin` `cos` `tan` | of a quantity of dimension 1. An **angle quantity** (`rad` and its prefixed forms, `deg`, `grad`, `turn`, `arcmin`, `arcsec`) of an exact value is **exact at the known angles**, as the `rat` kind is in degree mode (MD19): a multiple of 30 degrees for `sin` and `cos`, of 45 for `tan`, and 0 in any unit, so `90[deg] sin` is `1`, `30[deg] sin` is `1/2`, `60[deg] cos` is `1/2`, `45[deg] tan` is `1`, `100[grad] sin` is `1`, `1/2[turn] cos` is `-1`, `0[rad] sin` is `0`, in both `math.mode` values (`tan` of an odd multiple of 90 degrees is `E_RANGE`, reason `domain`). Any other exact angle follows `math.mode`: `E_RANGE` "no exact result" in exact mode (the message names `math:>num` and the option `math.mode`, as the math kinds do), a `num` in approx mode. A `num` value is always the float word. `math.angle` is ignored (the unit names the angle); any other dimensionless quantity is read as radians, a `num`; a dimension is `E_UNITS` against `1` |
| `atan2` | two quantities of one dimension (converted to a common unit): a plain number, in the unit of `math.angle` as for `rat` operands (an `int` value is read as a fraction, so `1[m] 100[cm] atan2` is the `int` 45 in degree mode); a complex value is `E_TYPE`. As built (M4.11): two `num` values give degrees in `deg` mode too (`1.0[m] 1.0[m] atan2` is the `num` 45.0) |
| `fpow floor ceil round asin acos atan exp ln log2 log10 sinh cosh tanh` | no method: `E_TYPE` |
| verbs `>num exact? re im conj` | act on the value, unit kept (`(3+4i)[ohm] math:im` is `4[ohm]`); `exact?` is a `bool` |
| verb `arg` | the argument of the value, a plain real angle in the unit of `math.angle` with the rules of `math:arg` (MD19), no unit |
| `=` | never dispatches: **structural** equality of the kind, decided at Gate M3 and kept: the same value of the same kind in the same unit. `1000[m] = 1[km]` is false and `1[m] = 1.0[m]` is false. To test across units, `compare` the two (it converts the right to the left's unit and gives 0 for equal), or convert both sides with `qty:convert` to one unit, or take `qty:base` of both, and then use `=` |

Decisions of M3.2:

- **Demotion and the angle rule.** A result with an empty unit record is its value. A result of dimension 1 whose record has **no unit that is itself dimensionless** is a pure ratio and becomes a plain number scaled by the exact factor (`2[m] 3[km] /` is `1/1500`, `1[h] 1[min] /` is `60`). A unit that is itself dimensionless (`rad`, `sr`, `deg`, `grad`, `turn`, `arcmin`, and a library's own `dozen = 12[1]`) keeps the quantity: `2[rad]` and `90[deg]` do not demote, `2[rad] 3 *` is `6[rad]`, `90[deg] 90[deg] /` is `1` (the symbols cancel), `3[rad] 1[deg] /` stays `3[rad/deg]`. `qty:base` of a dimensionless quantity is the plain number of coherent units (`90[deg] qty:base` is the `num` pi/2).
- **Plain numbers beside an angle (Gate M3).** A plain number added to, subtracted from, compared with, or `min`/`max`ed against an **angle quantity** is `E_UNITS` (`detail.dimension` as for any mismatch, `{ left: "1", right: "1" }`, and `detail.reason "bare number beside an angle"`); the message is `+: a plain number beside an angle quantity has no unit; write it as a quantity, e.g. 1[rad] or 1[deg]` (the word is the one called). `2[rad] 1 +` and `90[deg] 1 <` are errors; `90[deg] 1[rad] +` (two quantities) is unchanged, and so is multiplying or dividing an angle quantity by a plain number (`2[rad] 3 *` is `6[rad]`). A plain number beside another quantity of dimension 1 that is not in an angle unit (`2[1]`, a ratio) keeps the rule of §5.4: it is read as dimension 1.
- **Exactness.** Trig of an angle quantity is exact at the known angles (the `sin` row above; the logic of the `rat` kind is repeated in `methods.ts`, since a pack imports no other pack's source). Conversion is exact (`v * s + t` with `s` and `t` exact fractions); a different power of pi between the two units is the only inexact case and gives a `num` (`90[deg]` to `rad` is `1.5707963267948966`; `0[deg]` to `rad` is `0.0`). A `num` value makes the result a `num` (§5.5). Degrees to gradians, turns, arc minutes and seconds are exact.
- **Offset units** (`degC`, `degF`) are accepted by `qty:make` and `qty:convert` and by `+` nowhere: every method and verb is `E_TYPE` with `detail.reason "affine"`. Conversion is exact (`100[degC]` is `212[degF]`, `0[degC]` is `5463/20[K]`).
- **Matrix.** A `matrix` may hold quantity cells (`matrix:from-list`, its containment rule admits any ranked kind below `matrix`); the matrix methods call `ctx.generic` on the cells, so `matrix * qty` and `qty * matrix` scale every cell, and a vector divides by a quantity. A matrix has no text reader for a quantity cell yet (`matrix"[[2[m]]]"` is `E_SYNTAX` as a literal, `E_COERCE` from text).
- **Pipeline ops as built (M3.3).** In the vocabulary `quantity`, over text: `quantity:convert (q, to, as)`, `base (q, as)`, `arith (a, b, op add|sub|mul|div, as)`, `dimension`, `unit`, `value` and `constant (name as data)`. Later came `temperature-difference (t, from, as)` and `temperature-change (t, by, as)`: arithmetic refuses `degC` and `degF`, and these two say which of the values is a temperature and which a difference (written in `K` or `degR`). `as` is the choice `exact|decimal`. Only the bracket form is read (`2[m]`, `5[1]`), the data is trimmed and an offset in an error is in the trimmed text. A decimal in the data is a `num`, so a result prints as a decimal (write `3/2` for an exact one). `constant` prints the quantity on line 1 (a whole value as an integer, any other the nearest double, unit `1` with no brackets) and, for a measured constant, a second line `year=..., u=...`. No option affects a quantity op, except the trig rule above (and the sqrt rule of `math.mode`). `simplify` was dropped: `base` covers it, and the kind keeps symbols unmerged (`2[m] 3[km] *` is `6[km*m]`). `quantity:convert` is the quantity-aware counterpart of the core `units` ops.
- **Hours, minutes and seconds (`hms`, 2026-12-28).** `hms:to-decimal (t, as)`, `from-decimal (x, style, places)` and `arith (a, b, op, style, places)` read, write and calculate times and angles in 60ths, held as an exact number of hours or degrees; only the seconds that are printed are rounded, half away from zero. They read `2:30:15`, `2:30` (hours and minutes), `2h 30m 15s`, `12° 30' 15"`, a plain number and a quantity of time or angle such as `9015[s]`. The first part can be any size, later ones are below 60 (`E_RANGE`), and decimals stand in the last part only. A length of time is not a time of day: hours go on past 24.
- **Words.** `qty:make`, `qty:convert` (and `-with` forms taking a `unitlib`), `qty:base`, `qty:value`, `qty:unit`, `qty:dimension`, `qty:norm` and `qty:const ( name:str lib:unitlib -- any )`, which reads a constant of a library (§7.3) as a quantity in its defining unit (the year and the uncertainty take no part; a constant with a power of pi, `sigma_SB`, is a `num`). The words are FL over private TypeScript primitives (`src/prims/qty.ts`): resolving a unit, exact conversion and building the payload are exactly the work FL cannot do on the kind's payload.

### 6.3 `symbolic`

Kinds `sym` and `symlib`. The engine is written in TypeScript (speed and exactness, TOOLKIT §9.2); rules and tables are data in FL-readable text (§7). The representation of SYMBOLIC.md §3.2 stands as the **payload** of `ext{sym}` instead of a record (TOOLKIT §9.3: S3 superseded). The changes:

**Representation.** Nodes as in SYMBOLIC.md §3.2: `var`, `const` (`pi`, `e`, `i`), `add`, `mul`, `pow`, `fn`, `eq`, `lambda`, plus **leaves that are Values**: an `int`, `num`, `rat`, `cplx` or `qty` operand is stored as a leaf Value, not re-encoded. Subtraction, division and negation are `add`/`mul`/`pow` nodes, as before. The payload carries a cached hash, node count and byte size so that `sizeOf` is O(1) and `equals` is cheap to reject.

**Canonical form C1'** (SYMBOLIC.md S4, changed in one rule): C1's rules 1, 3, 4 and 5 stand. Rule 2 (fold numeric arguments into one coefficient, first) is extended: **all numeric and `qty` arguments fold into one coefficient, which may be a quantity**; `mul[2[m], 3[s]]` is the coefficient `6[m*s]`, and `mul[2[m], x]` prints `2[m]*x`. C1' still does not collect like terms (`x+x` stays two arguments) or apply identities; that is `collect` and `simplify`. So `=` is syntactic equality of canonical forms, and `sym:zero?` is the semantic test.

**Text grammar.** SYMBOLIC.md §3.2 stands, with the corrections of "`symbolic` as built" below: no implicit multiplication, `^` right-associative and tighter than unary minus (so `-x^2` is `-(x^2)` and the grammar line is `power = atom ["^" unary]`, the exponent may carry a minus: `x^-1`), `i`, `pi`, `e` reserved, `number "[" unit "]"` for a quantity, equations `lhs = rhs`, bindings `expr | x=1, y=2`. A `num` leaf is printed with the language's own float rule (`4.0`, not `4`, LANGUAGE.md §3.3; `core.test.ts` C152), so `fromText(toText(p))` round-trips. The literal is `sym"x^2+1"` (tag registered by this pack, §4.5). The parser, printer and canonicaliser are **dependency-free modules** in one directory, as PACKS.md §4.5 requires for a kind that is a pipeline parameter; the quantity unit in `[…]` is validated structurally by the page helper and fully by the Worker (UI-TOOLKIT.md §3.5), and the worker side resolves it with `getExtKind("qty")`.

**Kernel words.** The kernel is what a topic pack needs and nothing more. Internal vocabularies `sym`, `symlib` and `symlayout` (the last has the one word `layout`, which `sym:layout` aliases):

| Word | Effect | Notes |
|---|---|---|
| `sym:parse` `sym:>str` | `( str -- any )`, `( any -- str )` | `parse` always returns an `ext{sym}` (no demotion) |
| `sym:var` `sym:>sym` | `( str -- any )`, `( any -- any )` | `>sym` lifts a math value explicitly |
| `sym:eq` `sym:both` | as SYMBOLIC.md §3.4 | equation node; `both` applies a quotation to both sides |
| `sym:eval` `sym:where` | `( any env:record -- any )` | exact evaluation with environment bindings; substitution only |
| `sym:define` | `( env:record name:str params:list body:any -- record )` | lambda in an environment; cannot shadow a built-in function name |
| `math:>num` (verb) | `( any -- any )` | approximation; a symbolic result keeps float coefficients |
| `sym:collect` `sym:expand` `sym:simplify` | `( any -- any )` | fixed behaviour; `simplify` uses the base `symlib` (§7.2); `expand` predicts the term count first |
| `sym:simplify-with` | `( any lib:symlib -- any )` | `simplify` with an explicit library |
| `sym:zero?` | `( any -- bool )` | simplify then test for 0 |
| `sym:free-of` | `( any var:str -- bool )` | |
| `sym:match` | `( any pattern:any -- list )` | all bindings, up to the cap |
| `sym:rewrite-down` `rewrite-up` `rewrite` | `( any lib:symlib section:str -- any )` | apply the rules of a named section (§7.2); `rewrite` repeats with an iteration cap and cycle detection |
| `sym:coeffs` `sym:from-coeffs` | `( any var:str -- list )`, `( list var:str -- any )` | polynomial coefficients; exact |
| `sym:poly-divmod` `sym:poly-gcd` | `( any any var:str -- ... )` | polynomial division and gcd over exact coefficients (needed by `simplify` and by `solving`) |
| `sym:layout` | `( any width:int -- list )` | the 2-D text lines for the viewer (§9) |
| `symlib:parse` `merge` `base` `rules` | §7 | |
| `algebra:*` | `( str ... -- str )` | public pipeline ops: simplify, collect, expand, eval, where, fill-in, reveal, side, `linear?`, apply, approximate, rewrite, pretty, show, to-text (SYMBOLIC.md §3.6, minus the calculus and solving ops, which move to the topic packs) |

**`symbolic` as built (M4).** What the pack does that the text above leaves open, and where it differs from the first draft of this section.

- **Grammar (M4.1).** `expr = term {("+"|"-") term}`, `term = unary {("*"|"/") unary}`, `unary = ["-"] power`, `power = atom ["^" unary]`: `^` binds tighter than the unary minus on its left and is right-associative, and its exponent may be signed (`2^-3` is `1/8`; `x^-y` prints `x^(-y)`). There is no implicit multiplication (`2x` is a syntax error that says to write `*`). Any name that is not reserved and is followed by `(` is a call; the built-in functions take one argument (`atan2` two) and `d`, `int` and `sum` one or more, as their templates need. `?x` (a pattern variable) is read only in a `symlib` rule or function; a lambda is only ever the root of a payload (made by `sym:define`), never written in text; an equation `lhs = rhs` is a whole expression and cannot be an argument or an operand. **Everyday functions and comparisons.** `x!` is `factorial(x)` and binds tighter than `^` (`2^3!` is `2^(3!)`). `<`, `<=`, `>`, `>=`, `==` and `<>` compare two numbers, bind looser than `+`, do not chain, and are the calls `lt`, `le`, `gt`, `ge`, `eq` and `ne`, whose value is 1 or 0; `!=` is refused, because `x!=6` can be read two ways. Bindings `expr | x=1, y=2` are read by `parseBindings` (the algebra ops use them); `sym:parse`, `fromText` and the literal refuse a text with a `|`. A complex number is the tree `re + im*i` (§5.1); a quantity is `number "[" unit "]"` and a fractional value is written `(1/2)[m]`.
- **Canonical form C1' as built.** The printer writes the numeric (or quantity) coefficient of a product first (`2*x*y`, `2[m]*x`), which replaces the "constant last" order of the first draft; the numeric terms of a sum also come first (`x+0.0` prints `0.0+x`). Only an exact `int` 0 or 1 is an identity or an annihilator: `x+0` is `x`, `1*x` is `x`, `0*x` is 0; a float 0.0 or 1.0 is kept (`0.0*x`, `1.0*x`, `x+0.0` stay), so a float is never lost. `0^0` is 1 as in the core and the math kinds; `0^-n` is `E_DIV_ZERO` (a literal that writes it is `E_SYNTAX`); a power with a float operand never folds in the canonical form (`2.0^2` stays; `sym:eval` computes it). As built (M4.12), a quantity with a `num` value is such an operand (`9.8[m]^2` stays).
- **Methods (M4.2).** `+ - * / pow neg abs sqrt` and the function words of a `sym` build a `sym`; the result **demotes only when it is a single leaf** (`sym"x" 0 +` is a `sym`, `sym"2" 3 +` is the `int` 5). A method builds a function node (`sin`, `exp`, ...) **without applying it**: `sin` of `sym"0"` is the node `sin(0)`, and `sym:eval` applies it. `pi` names radians for the trigonometric functions, whatever `math.angle` says (exact at a multiple of pi/6 for `sin` and `cos` and of pi/4 for `tan`: `sin(pi/6)` is `1/2`; `tan(pi/2)` is `E_RANGE`). **Angles in `deg` mode, as built (M4.10, MD19).** In an evaluated expression (`sym:eval`, `math:>num` and the ops on them) a real number argument of `sin`, `cos` and `tan` is in degrees and `asin`, `acos`, `atan` and `atan2` of numbers return degrees, an exact number and its decimal alike (a `num` stays a `num`: `sin(30.0)` is `0.49999999999999994`). An argument that names `pi` in a sum, a product, the base of a power, `abs` or `sqrt` (after variables and functions are replaced; inside any other function it does not count) is wholly in radians, so `sin(pi/6+1/10)` and `sin(x)` with `x=pi/5` read radians; while it has an unknown, `math:>num` keeps the symbol `pi` there, and `sym:eval` does not run its finishing rules on a tree with such a mixed angle. **Rules in `deg` mode, as built (M4.11).** `collect`, `expand`, `simplify`, `zero?`, `simplify-with` and the rewrite words leave the value as it is: a rule of the base library applies only where it does not change whether its node names `pi` (so `asin(1) -> pi/2`, the other inverse values that are not 0, and an inverse pair that would expose `pi` are left alone; `asin(0)`, `atan(0)` and `acos(1)` still give 0), a shift by `pi` applies only where the rest of the argument names `pi` too, and `collect` and `expand` keep a trigonometric argument as written rather than add or cancel its `pi`. Inside such an argument no variable is added or cancelled either, since it may later be bound to an expression with `pi` (`sin(30+x-x)` is kept). The library text and its hash are unchanged, `rad` mode is unchanged, and a user's own rules are applied as given. The verbs `math:re`, `im`, `conj` and `arg` of an expression act on the evaluated value; a free variable is not assumed real, so an expression with an unknown is `E_RANGE` (`reason "free variable"`). `atan2` is reserved in the evaluator (a call of `atan2` is applied, and no definition may take the name). `d`, `int` and `sum` are never evaluated (a topic pack rewrites them) and their arguments are evaluated like any other, so **a variable bound in the environment is replaced even where it is an index** (`sum(k, k, 1, n)` with `k` bound): bind only names that are not indices.
- **Environments (M4.2).** `sym:eval` and `sym:where` take a record; a value is a number, a quantity, a complex number, an expression or a function made by `sym:define`; the bindings are simultaneous (`x = y, y = 1` gives `x` the value `y`). A call of a function is expanded to depth 100 and each expansion is charged. **Functions of numbers (`kernel/valuefns.ts`).** `floor ceil round trunc frac sign min max mod factorial binomial root re im conj arg log10 log2`, the comparisons and `if(condition, a, b)` have a value where every argument is a number, and stay as written elsewhere. A float is read as the decimal it is written as, so `mod(0.3,0.1)` is 0 and `round(2.675,2)` is 2.68. `root(x,n)` is the real root (`root(-8,3)` is -2, where `(-8)^(1/3)` is the principal complex power in the numeric pass). `if` evaluates only the branch it takes, so `if(x>0,ln(x),0)` has a value at 0. They are not built-ins: a function of the environment with the same name wins, but for the six comparisons. **A function of the base library's `fn` section is used by `sym:eval` without being given (Gate M4):** a call of `sec`, `csc`, `cot`, `sech`, `csch`, `coth`, `asinh`, `acosh`, `atanh`, `log2` or `log10` that the environment does not define is expanded through the library entry (read from `symlib:base`'s section `fn` once, charged as a lambda expansion, bound by the same depth cap); an environment definition of the same name wins; a built-in name is never redefined (`sym:define` refuses it, `E_COERCE` with `reason "reserved"`, and a library function cannot take a built-in or constant name either). So `sec(0)` is 1, and `cot(pi/4)` is 1. Because such a call leaves its identity's parts (`cos(pi/4)/sin(pi/4)`), a result that used the library is then simplified once with the base rules (`simplify`, `expand`, `simplify`); an evaluation that calls no library function is not touched. `sym:where` expands nothing and ignores functions; `sym:expand-calls` (2027-01-01) does only that, writing out the calls of the functions of the environment. `sym:definition` takes an equation `F(x,y) = body` apart. The ops use them for functions in the bindings of `eval`, `where` and `approximate`, and for the functions among the stored variables (`fill-in`, `reveal`, `algebra:define`; UI.md §5.6). `eval` itself reads no stored variable, so that what a pipeline needs can be told from its steps.
- **Rule engine (M4.3).** The `symlib` text grammar is the one of §7.2. Matching is modulo C1'; a pattern may match a sum or a product **partially**, binding the leftover terms or factors to `rest` (`?a + ?b` against `x + y + z` binds `?b` to `y + z`). The predicates `lt` and `gt` are false when an operand is not a number, so a rule guarded by them never fires on a symbol. `sym:rewrite` is repeated top-down passes (the order of the entries is the priority, the first match wins) until a pass changes nothing, at most 1 000 passes, with cycle detection (`E_RANGE`, `detail.cycle`); `sym:match` is the list of all matches and is an error (`E_LIMIT_VALUE`) over 256. A library function may take the name of a built-in function (the base library does), but not a constant (`pi`, `e`, `i`) or `d`, `int`, `sum`.
- **`collect`, `expand`, `simplify`, `zero?` (M4.4).** `collect` combines like terms and like factors and sorts (`x+x` is `2*x`, `x*x` is `x^2`; `x/x` is 1, the removable singularity being ignored). `expand` distributes products over sums and expands an integer power of a sum by the multinomial theorem; it **does not combine like terms** (`(x+1)*(x+2)` is `x^2+2*x+x+2`; use `collect`), then applies the base `expand` section. **`expand` refuses a power of a sum whose exponent is over 64 (`E_LIMIT_VALUE`) before any work, and a prediction of more than 5 000 terms (Gate M4 decision 1).** `simplify` is `collect` and the base `simplify` rules to a fixed point (passes capped, cycles reported); `simplify-with` uses only the `simplify` section of the library it is given, not the base. `zero?` simplifies, then tests for 0. MD9: the base rules include only identities valid for complex arguments (or guarded by `num?` and an order test); the ones that hold for real arguments only are left out (§7.2 lists them).
- **Polynomials (M4.5).** `sym:coeffs` gives the coefficients **ascending** (constant term first), `[0]` for the zero polynomial, and never a zero last coefficient; a coefficient that is symbolic (free of the variable) is kept as written and **not collected or simplified** (`a*x^2+b` has the coefficients `[b 0 a]`); the degree is at most 256 (`E_LIMIT_VALUE`). `poly-divmod` and `poly-gcd` are exact over `int` and `rat` coefficients only (a symbolic or float coefficient is `E_TYPE`). The words are in `src/kinds/sym/polyprims.ts`.
- **Layout (M4.6).** See §9.
- **Pipeline ops (M4.7).** Eight public ops in `algebra` (below; M6.1 added `show` and `to-text`, §9; `reveal`, `side`, `linear?` and `apply` followed on 2026-12-31). They are FL over the `sym` and `symlib` words, with no TypeScript of their own; the options `math.mode` and `math.angle` are read from the run and are **not parameters** (§4.4). The bindings text is `x=1, y=1/2`: pieces are separated by a comma, a semicolon or a line break, a piece with no `=` continues the previous one (so `x=atan2(1,2)` is one binding), the later binding of a name wins, and a bad binding (a reserved name, an equation as the value, no `=` in the first piece) is `E_RANGE`. `algebra:rewrite ( x rules section mode with-base )` applies the rules of the text `rules` (a `symlib` text) in the named section (default `simplify`), `mode` `fixed` (repeated top-down passes), `down` or `up` (one pass); **it applies only the given rules unless `with-base` is true, which puts them in front of the base library (Gate M4 decision 4)**. `algebra:reveal` puts in the stored variables that lead to some letters, through as many variables as it takes (a circle is `E_RANGE`), and with `others` `fill-in` the rest as well. `algebra:approximate` evaluates, then gives the decimal value (`math:>num`).
- **Where the code is.** The primitives are `src/prims/sym.ts`, `symlib.ts` and `symlayout.ts`, and `sym.ts` appends the lists of three modules under `src/kinds/sym/`: `evalprims.ts` (eval, where, define), `polyprims.ts` (the polynomial words) and `algprims.ts` (collect, expand, simplify, simplify-with, zero?); the rows of §12 that name `src/prims/sym-num.ts`, `sym-alg.ts` or `sym-poly.ts` mean these files. The rules are in `rules/functions.symlib` and `rules/simplify.symlib` (not `rules/base.symlib`), embedded by a generator (§7.2).

**What the kernel does not contain.** Derivatives, integrals, Taylor series, sums, equation isolation, polynomial roots and numeric root finding were SYMBOLIC.md S.4 to S.6. They become **FL words in topic packs** (§8) over `sym:rewrite`, `sym:coeffs`, `sym:poly-*` and `math:>num`, with their tables as `symlib` sections. Numeric loops (Gauss-Kronrod integration, Newton, Durand-Kerner) are written in FL over `math:>num` and the generic arithmetic of `cplx`; A hot loop was to move into the kernel only if FL measured too slow at the documented sizes (PLAN.md §9 item 9); the topic packs have no primitives.

**Budget.** Every kernel entry point charges as §4.3 says. The default work cap of a call is `min(2 000 000, ctx.limits.maxSteps)` charged units (SYMBOLIC.md S8's number, now accounted through `charge`).

---

## 7. Extending the kernels with data

This is the mechanism by which a topic pack, including a third-party one, adds a domain. It is the design point the owner asked for: **rule sets as explicit values passed to or merged by words**, not hidden global registration and not manifest contributions (MD4).

### 7.1 The principle

A topic pack's words return **library values**. A kernel word that can be extended takes a library argument (`sym:simplify-with`, `sym:rewrite`, `qty:convert-with`). The user, or the topic pack's own wrapper words, build the library by merging the base library of the kernel with the topic's libraries, and pass it explicitly:

```forth
: my-lib ( -- ext{symlib} )
  symlib:base calculus:lib symlib:merge finance:lib symlib:merge ;

sym"erf(2*x)" "x" my-lib calculus:deriv-with   \ the library is a value; nothing else is consulted
```

Why this and not registration or manifest contributions:

| Approach | What happens to a shared pipeline |
|---|---|
| **Explicit values (chosen, MD4)** | The result depends on the words in the pipeline and the versions of the packs it names. Enabling an unrelated pack changes nothing. |
| Global registration (a topic pack registers a rule at load) | The result depends on load order and on the enabled set: `simplify` means something different with `calculus` on. This is the "hidden global registration" the owner excluded, and it breaks LANGUAGE-0.3.md §5.3's rule that a result never depends on which pack loaded first. |
| Manifest contributions (the pack lists data files that the kernel merges) | The kernel's behaviour depends on the enabled set. That breaks the fragment invariant of PACKS.md §5.1: a catalogue entry may depend only on core and on the packs the op requires. |

A topic pack can still offer convenience: `calculus:integrate` is `integrate-with` with `calculus:lib`, so the common case is one word. The explicit form exists for composition across topics.

### 7.2 `symlib`

A `symlib` is an immutable value of kind `ext{symlib}`: **named sections**, each an ordered list of **entries**. The kernel gives no meaning to a section name except the ones it reads (`fn`, `simplify`, `expand`); a topic pack defines its own (`d` for derivative templates, `int` for integral rules, `solve` for solving strategies) and reads them through `sym:rewrite`.

| Entry | Text | Meaning |
|---|---|---|
| rule | `lhs -> rhs` or `lhs -> rhs if cond` | a rewrite rule (SYMBOLIC.md §3.10, S13: `?x` wildcards, matching modulo C1, a closed predicate set for conditions) |
| function | `fn name(?a, ?b) = body` | a definition used by `sym:eval` and `math:>num`; recursion depth capped |

Text form (also the literal `symlib"…"`, parsed at compile time under a 64 KiB cap), one entry per line, a section line `[name]` before its entries:

```
[fn]
fn sinc(?u) = sin(?u)/?u
[simplify]
sin(?u)^2 + cos(?u)^2 -> 1
[d]
sinc(?u) -> (?u*cos(?u) - sin(?u))/?u^2
[int]
int(?c*?f, ?x) -> ?c*int(?f, ?x) if free(?c, ?x)
```

**Composition.** `symlib:merge ( a b -- c )` is a pure function of its two arguments:

- Sections merge by name. Within a section the entries of `b` come **first**, then those of `a`: the later library overrides, and the argument order is the whole story.
- In the `fn` section a name defined in both with different bodies is `E_RANGE` with `detail.conflict`; an identical definition is kept once. (A rule list has no notion of conflict: order decides.)
- The result has a content hash over its canonical text (sections sorted by name, entries in order), shown by `symlib:hash`, so a pipeline or a guide can say which library it used and a test can pin it.
- Limits: at most 64 sections, 4 096 entries in all, 64 KiB of text per literal; a merge that would exceed them is `E_LIMIT_VALUE`. Matching an entry is charged (§4.3), so a large library costs steps in proportion to the work.

**As built (M4.3).** The grammar is the text form above: `#` comments, `[section]` lines (a section may stand more than once), `lhs -> rhs [if cond]`, and `fn name(?a, ?b) = body` only in section `fn`. Every pattern variable of a right side, a condition or a function body occurs in the left side (or the parameters), so the example's `[int]` rule holds `?x` in its left side. A rule has at most 32 pattern variables. A condition is `or` of `and` of `not` of the predicates `num?`, `int?`, `rat?`, `const?`, `free(e, x)`, `neq(a, b)`, `lt(a, b)`, `gt(a, b)`; `lt` and `gt` are false for an operand that is not a number. `symlib:merge a b` puts the entries of `b` first and drops a duplicate `fn` of the same body; a `fn` of the same name with another body is `E_RANGE` (`detail.conflict`). A function may take the name of a built-in function (the base library defines `sec`, ..., not `sin`), not a constant or `d`, `int`, `sum`.

**Reading.** `symlib:rules ( lib section:str -- list )` returns the entries of a section as a list of records (`{lhs, rhs, cond}` as `sym` values), so FL code can inspect, filter or extend a library, which is how a topic pack builds a library programmatically.

**The base library** is `symlib:base ( -- ext{symlib} )`: the function table (section `fn`), the simplification rules (`simplify`) and the expansion rules (`expand`). It is a constant of the pack, kept as data in `packs/symbolic/rules/functions.symlib` and `simplify.symlib` and embedded into the build by a generator (`npm run gen:rules -w @forge/pack-symbolic`; `--check` verifies it), so it is versioned with the pack and readable. The kernel applies the built-in functions itself and a library definition cannot replace them; the `fn` section holds only the derived functions.

**The rules of the base library (M4.4).** `sym:simplify` reads the section `simplify` and `sym:expand` the section `expand`; the section `fn` holds the function table (below), which **`sym:eval` uses without being given it** (§6.3). The table below is the library's text, rule for rule and in order (a test compares the two), and the hash of the library is `3862a3d79a0afc36719963be535b5d8c89e9e01953db7b8604dbbe81fdc8ebe4` (recorded in `packs/symbolic/test/simplify.test.ts`). Every rule is an identity wherever both sides are defined, for real and complex arguments, or carries the condition that makes it one. **Left out on purpose** because they hold for real arguments only and a symbol may be complex: `ln(exp(x)) = x` for a symbol, `sqrt(x^2) = abs(x)`, `ln(x^n) = n*ln(x)`, `ln(x*y) = ln(x) + ln(y)`, `asin(sin(x)) = x`, `atan(tan(x)) = x` (MD9 decides side conditions of solutions, not these). `asin` and `atan` are odd off their branch cuts only, because an exact number on a cut reads as the side `+0` (§6.1): `asin(-x)` and `atan(-x)` of a symbol stay as they are, and the parity rules for these two apply only to an argument that is provably off the cuts. Cancelling a common factor of a quotient needs the polynomial gcd and is not among the rules. A quotient `x/x` is collected to 1 (the removable singularity is ignored, as in any CAS). `sym:expand` expands an integer power of a sum only up to the exponent 64 (decided at Gate M4); the term-count cap of 5 000 in §10 alone would admit `(x+1)^500` (501 terms), so the exponent cap is what refuses it, before any work.

<!-- base-rules:start -->
| Section | Rule | Identity |
|---|---|---|
| `simplify` | `sin(?u)^2 + cos(?u)^2 -> 1` | sin^2 u + cos^2 u = 1 |
| `simplify` | `?c*sin(?u)^2 + ?c*cos(?u)^2 -> ?c` | c sin^2 u + c cos^2 u = c |
| `simplify` | `1 - sin(?u)^2 -> cos(?u)^2` | 1 - sin^2 u = cos^2 u |
| `simplify` | `1 - cos(?u)^2 -> sin(?u)^2` | 1 - cos^2 u = sin^2 u |
| `simplify` | `cosh(?u)^2 - sinh(?u)^2 -> 1` | cosh^2 u - sinh^2 u = 1 |
| `simplify` | `sin(0) -> 0` | sin 0 = 0 |
| `simplify` | `cos(0) -> 1` | cos 0 = 1 |
| `simplify` | `tan(0) -> 0` | tan 0 = 0 |
| `simplify` | `asin(0) -> 0` | asin 0 = 0 |
| `simplify` | `atan(0) -> 0` | atan 0 = 0 |
| `simplify` | `sinh(0) -> 0` | sinh 0 = 0 |
| `simplify` | `cosh(0) -> 1` | cosh 0 = 1 |
| `simplify` | `tanh(0) -> 0` | tanh 0 = 0 |
| `simplify` | `sin(pi) -> 0` | sin pi = 0 |
| `simplify` | `cos(pi) -> -1` | cos pi = -1 |
| `simplify` | `tan(pi) -> 0` | tan pi = 0 |
| `simplify` | `sin(pi/2) -> 1` | sin(pi/2) = 1 |
| `simplify` | `cos(pi/2) -> 0` | cos(pi/2) = 0 |
| `simplify` | `sin(?n) -> -sin(-?n) if num?(?n) and lt(?n, 0)` | sin(-t) = -sin t |
| `simplify` | `sin(?c*?u) -> -sin(-?c*?u) if num?(?c) and lt(?c, 0)` | sin(-t) = -sin t |
| `simplify` | `tan(?n) -> -tan(-?n) if num?(?n) and lt(?n, 0)` | tan(-t) = -tan t |
| `simplify` | `tan(?c*?u) -> -tan(-?c*?u) if num?(?c) and lt(?c, 0)` | tan(-t) = -tan t |
| `simplify` | `asin(?n) -> -asin(-?n) if num?(?n) and lt(?n, 0) and not lt(?n, -1)` | asin(-t) = -asin t for -1 <= t < 0, off the cut |
| `simplify` | `asin(?c*i) -> -asin(-?c*i) if num?(?c) and lt(?c, 0)` | asin(-t) = -asin t for imaginary t, off the cuts |
| `simplify` | `atan(?n) -> -atan(-?n) if num?(?n) and lt(?n, 0)` | atan(-t) = -atan t for a real number t |
| `simplify` | `atan(?c*?u) -> -atan(-?c*?u) if num?(?c) and lt(?c, 0) and const?(?u) and neq(?u, i)` | atan(-t) = -atan t for real t (c pi, c e) |
| `simplify` | `atan(?c*i) -> -atan(-?c*i) if num?(?c) and lt(?c, 0) and gt(?c, -1)` | atan(-t) = -atan t for imaginary t between -i and 0, off the cuts |
| `simplify` | `sinh(?n) -> -sinh(-?n) if num?(?n) and lt(?n, 0)` | sinh(-t) = -sinh t |
| `simplify` | `sinh(?c*?u) -> -sinh(-?c*?u) if num?(?c) and lt(?c, 0)` | sinh(-t) = -sinh t |
| `simplify` | `tanh(?n) -> -tanh(-?n) if num?(?n) and lt(?n, 0)` | tanh(-t) = -tanh t |
| `simplify` | `tanh(?c*?u) -> -tanh(-?c*?u) if num?(?c) and lt(?c, 0)` | tanh(-t) = -tanh t |
| `simplify` | `cos(?n) -> cos(-?n) if num?(?n) and lt(?n, 0)` | cos(-t) = cos t |
| `simplify` | `cos(?c*?u) -> cos(-?c*?u) if num?(?c) and lt(?c, 0)` | cos(-t) = cos t |
| `simplify` | `cosh(?n) -> cosh(-?n) if num?(?n) and lt(?n, 0)` | cosh(-t) = cosh t |
| `simplify` | `cosh(?c*?u) -> cosh(-?c*?u) if num?(?c) and lt(?c, 0)` | cosh(-t) = cosh t |
| `simplify` | `sin(asin(?u)) -> ?u` | sin(asin u) = u |
| `simplify` | `cos(acos(?u)) -> ?u` | cos(acos u) = u |
| `simplify` | `tan(atan(?u)) -> ?u` | tan(atan u) = u |
| `simplify` | `exp(ln(?u)) -> ?u` | exp(ln u) = u |
| `simplify` | `ln(exp(?n)) -> ?n if num?(?n)` | ln(exp x) = x for a real number x |
| `simplify` | `sqrt(?u)^2 -> ?u` | sqrt(u)^2 = u |
| `simplify` | `exp(0) -> 1` | exp 0 = 1 |
| `simplify` | `ln(1) -> 0` | ln 1 = 0 |
| `simplify` | `ln(e) -> 1` | ln e = 1 |
| `simplify` | `exp(?a)*exp(?b) -> exp(?a+?b)` | exp a * exp b = exp(a+b) |
| `simplify` | `exp(?u)^?n -> exp(?n*?u) if int?(?n)` | exp(u)^n = exp(n u) for an integer n |
| `simplify` | `sqrt(0) -> 0` | sqrt 0 = 0 |
| `simplify` | `sqrt(1) -> 1` | sqrt 1 = 1 |
| `simplify` | `abs(0) -> 0` | abs 0 = 0 |
| `simplify` | `abs(?n) -> ?n if num?(?n) and gt(?n, 0)` | abs x = x for a positive number |
| `simplify` | `abs(?n) -> -?n if num?(?n) and lt(?n, 0)` | abs x = -x for a negative number |
| `simplify` | `abs(abs(?u)) -> abs(?u)` | abs(abs u) = abs u |
| `simplify` | `(?u^?a)^?n -> ?u^(?a*?n) if int?(?n)` | (u^a)^n = u^(a n) for an integer n |
| `simplify` | `1^?u -> 1` | 1^u = 1 |
| `simplify` | `i^2 -> -1` | i^2 = -1 |
| `simplify` | `i^3 -> -i` | i^3 = -i |
| `simplify` | `i^4 -> 1` | i^4 = 1 |
| `simplify` | `i^-1 -> -i` | 1/i = -i |
| `simplify` | `i^-2 -> -1` | i^-2 = -1 |
| `simplify` | `i^-3 -> i` | i^-3 = i |
| `simplify` | `i^-4 -> 1` | i^-4 = 1 |
| `simplify` | `i^?n -> i^(?n-4) if int?(?n) and gt(?n, 4)` | i^n = i^(n-4) |
| `simplify` | `i^?n -> i^(?n+4) if int?(?n) and lt(?n, -4)` | i^n = i^(n+4) |
| `simplify` | `sin(pi/6) -> 1/2` | sin(pi/6) = 1/2 |
| `simplify` | `sin(pi/4) -> sqrt(2)/2` | sin(pi/4) = sqrt(2)/2 |
| `simplify` | `sin(pi/3) -> sqrt(3)/2` | sin(pi/3) = sqrt(3)/2 |
| `simplify` | `sin(2*pi/3) -> sqrt(3)/2` | sin(2 pi/3) = sqrt(3)/2 |
| `simplify` | `sin(3*pi/4) -> sqrt(2)/2` | sin(3 pi/4) = sqrt(2)/2 |
| `simplify` | `sin(5*pi/6) -> 1/2` | sin(5 pi/6) = 1/2 |
| `simplify` | `sin(3*pi/2) -> -1` | sin(3 pi/2) = -1 |
| `simplify` | `sin(2*pi) -> 0` | sin(2 pi) = 0 |
| `simplify` | `cos(pi/6) -> sqrt(3)/2` | cos(pi/6) = sqrt(3)/2 |
| `simplify` | `cos(pi/4) -> sqrt(2)/2` | cos(pi/4) = sqrt(2)/2 |
| `simplify` | `cos(pi/3) -> 1/2` | cos(pi/3) = 1/2 |
| `simplify` | `cos(2*pi/3) -> -1/2` | cos(2 pi/3) = -1/2 |
| `simplify` | `cos(3*pi/4) -> -sqrt(2)/2` | cos(3 pi/4) = -sqrt(2)/2 |
| `simplify` | `cos(5*pi/6) -> -sqrt(3)/2` | cos(5 pi/6) = -sqrt(3)/2 |
| `simplify` | `cos(3*pi/2) -> 0` | cos(3 pi/2) = 0 |
| `simplify` | `cos(2*pi) -> 1` | cos(2 pi) = 1 |
| `simplify` | `tan(pi/6) -> sqrt(3)/3` | tan(pi/6) = sqrt(3)/3 |
| `simplify` | `tan(pi/4) -> 1` | tan(pi/4) = 1 |
| `simplify` | `tan(pi/3) -> sqrt(3)` | tan(pi/3) = sqrt(3) |
| `simplify` | `tan(2*pi/3) -> -sqrt(3)` | tan(2 pi/3) = -sqrt(3) |
| `simplify` | `tan(3*pi/4) -> -1` | tan(3 pi/4) = -1 |
| `simplify` | `tan(5*pi/6) -> -sqrt(3)/3` | tan(5 pi/6) = -sqrt(3)/3 |
| `simplify` | `tan(2*pi) -> 0` | tan(2 pi) = 0 |
| `simplify` | `asin(1) -> pi/2` | asin 1 = pi/2 |
| `simplify` | `asin(1/2) -> pi/6` | asin(1/2) = pi/6 |
| `simplify` | `acos(1) -> 0` | acos 1 = 0 |
| `simplify` | `acos(0) -> pi/2` | acos 0 = pi/2 |
| `simplify` | `acos(1/2) -> pi/3` | acos(1/2) = pi/3 |
| `simplify` | `acos(-1) -> pi` | acos(-1) = pi |
| `simplify` | `atan(1) -> pi/4` | atan 1 = pi/4 |
| `simplify` | `sin(?u+pi) -> -sin(?u)` | sin(u + pi) = -sin u |
| `simplify` | `cos(?u+pi) -> -cos(?u)` | cos(u + pi) = -cos u |
| `simplify` | `tan(?u+pi) -> tan(?u)` | tan(u + pi) = tan u |
| `simplify` | `sin(?u+2*pi) -> sin(?u)` | sin(u + 2 pi) = sin u |
| `simplify` | `cos(?u+2*pi) -> cos(?u)` | cos(u + 2 pi) = cos u |
| `simplify` | `cosh(?u)^2 - 1 -> sinh(?u)^2` | cosh^2 u - 1 = sinh^2 u |
| `simplify` | `1 + sinh(?u)^2 -> cosh(?u)^2` | 1 + sinh^2 u = cosh^2 u |
| `simplify` | `sinh(ln(?u)) -> (?u - 1/?u)/2` | sinh(ln u) = (u - 1/u)/2 for u not 0 |
| `simplify` | `cosh(ln(?u)) -> (?u + 1/?u)/2` | cosh(ln u) = (u + 1/u)/2 for u not 0 |
| `simplify` | `sinh(?u)/cosh(?u) -> tanh(?u)` | sinh u / cosh u = tanh u |
| `simplify` | `sin(?u)/cos(?u) -> tan(?u)` | sin u / cos u = tan u |
| `simplify` | `2*sin(?u)*cos(?u) -> sin(2*?u)` | 2 sin u cos u = sin 2u |
| `simplify` | `cos(?u)^2 - sin(?u)^2 -> cos(2*?u)` | cos^2 u - sin^2 u = cos 2u |
| `simplify` | `exp(?n*ln(?u)) -> ?u^?n if int?(?n)` | exp(n ln u) = u^n for an integer n |
| `simplify` | `ln(e^?n) -> ?n if num?(?n)` | ln(e^x) = x for a real number x |
| `simplify` | `exp(1) -> e` | exp 1 = e |
| `simplify` | `exp(i*pi) -> -1` | exp(i pi) = -1 (Euler) |
| `simplify` | `exp(-i*pi) -> -1` | exp(-i pi) = -1 |
| `simplify` | `exp(2*i*pi) -> 1` | exp(2 i pi) = 1 |
| `simplify` | `exp(i*pi/2) -> i` | exp(i pi/2) = i |
| `simplify` | `exp(-i*pi/2) -> -i` | exp(-i pi/2) = -i |
| `simplify` | `(?c*sqrt(?u))^2 -> ?c^2*?u if num?(?c)` | (c sqrt u)^2 = c^2 u |
| `simplify` | `abs(i) -> 1` | abs i = 1 |
| `simplify` | `abs(pi) -> pi` | abs pi = pi |
| `simplify` | `abs(e) -> e` | abs e = e |
| `simplify` | `abs(?c*?u) -> abs(-?c*?u) if num?(?c) and lt(?c, 0)` | abs(-u) = abs u |
| `simplify` | `abs(?c*?u) -> ?c*abs(?u) if num?(?c) and gt(?c, 0)` | abs(c u) = c abs u for a positive number c |
| `simplify` | `(?c*?u)^?n -> (-?c*?u)^?n if num?(?c) and lt(?c, 0) and int?(?n) and int?(?n/2)` | (-u)^n = u^n for an even integer n |
| `simplify` | `(?c*?u)^?n -> -(-?c*?u)^?n if num?(?c) and lt(?c, 0) and int?(?n) and not int?(?n/2)` | (-u)^n = -u^n for an odd integer n |
| `expand` | `exp(?a+?b) -> exp(?a)*exp(?b)` | exp(a+b) = exp a * exp b |
| `expand` | `sin(2*?u) -> 2*sin(?u)*cos(?u)` | sin 2u = 2 sin u cos u |
| `expand` | `cos(2*?u) -> cos(?u)^2 - sin(?u)^2` | cos 2u = cos^2 u - sin^2 u |
| `expand` | `ln(?c*?u) -> ln(?c) + ln(?u) if num?(?c) and gt(?c, 0)` | ln(c u) = ln c + ln u for a positive number c |

The function table (section `fn`, M4.8): the derived functions that have no built-in of their own, each with its body. The kernel applies the built-ins itself and a definition cannot take their names. A test `define`s each from the library and checks a vector.

| Section | Definition | Identity |
|---|---|---|
| fn | `fn sec(?u) = 1/cos(?u)` | sec u = 1/cos u |
| fn | `fn csc(?u) = 1/sin(?u)` | csc u = 1/sin u |
| fn | `fn cot(?u) = cos(?u)/sin(?u)` | cot u = cos u/sin u |
| fn | `fn sech(?u) = 1/cosh(?u)` | sech u = 1/cosh u |
| fn | `fn csch(?u) = 1/sinh(?u)` | csch u = 1/sinh u |
| fn | `fn coth(?u) = cosh(?u)/sinh(?u)` | coth u = cosh u/sinh u |
| fn | `fn asinh(?u) = ln(?u + sqrt(?u^2 + 1))` | asinh u = ln(u + sqrt(u^2 + 1)), principal branches |
| fn | `fn acosh(?u) = ln(?u + sqrt(?u + 1)*sqrt(?u - 1))` | acosh u = ln(u + sqrt(u + 1) sqrt(u - 1)), principal branches |
| fn | `fn atanh(?u) = (ln(1 + ?u) - ln(1 - ?u))/2` | atanh u = (ln(1 + u) - ln(1 - u))/2, principal branches |
| fn | `fn log2(?u) = ln(?u)/ln(2)` | log2 u = ln u / ln 2 |
| fn | `fn log10(?u) = ln(?u)/ln(10)` | log10 u = ln u / ln 10 |

On their cuts the formulas of `asinh` and `atanh` take, for an exact argument, the side that keeps the function odd, which is not always the side `+0` of §6.1: `atanh(x)` for a real `x > 1` is the limit from below (`atanh(2)` has the imaginary part `-pi/2`), and `asinh(-y*i)` for `y > 1` is the limit from the left (`asinh(-2*i)` has the real part `-1.317`).

Each rule and each function has a reference in `packs/symbolic/rules/*.symlib` (DLMF, the NIST Digital Library of Mathematical Functions, chapters 4 and 1.9, or Abramowitz and Stegun chapter 4) and a vector in `packs/symbolic/test/rules.vectors.json` (M4.8: the rules added after M4.4 are in that file, the earlier ones in `simplify.test.ts`).

<!-- base-rules:end -->

### 7.3 `unitlib`

A `unitlib` has the sections `unit`, `prefix`, `const`, in the form below, and the same merge rule (later overrides; a unit symbol defined twice with different dimension or factor is a conflict).

```
[unit]
furlong = 201.168[m]
nmi     = 1852[m]
kn      = 1852/3600[m/s]
[const]
c   = 299792458[m/s]
```

`qty:convert-with ( q to:str lib:unitlib -- any )` and the library-aware `qty:make-with` read it. The base library is `unitlib:base`. A topic pack such as `constants` returns its own `unitlib` with the constants section, and the user merges it into the one passed to the conversion word.

**`unitlib` as built (M3.1, with the words of M3.2).**

- **Merge.** Agreeing duplicate definitions are allowed (the same dimension, factor, power of pi and offset), and the later spelling and attributes win; a symbol defined differently is `E_RANGE` with `reason "conflict"` and both definitions in the detail. A library of constants written against the base is open (its entries name units it does not define) until merged with the base; an entry resolves in the merged library.
- **Atoms.** `@L @M @T @I @Th @N @J` are the coherent SI units of the seven base dimensions (so the table can define the base units); `@pi` is the number pi, never evaluated. An angle unit is a rational factor times `pi^k` (`deg = 1/180[@pi]`), so the ratio of two angle units is exact (`deg/grad` is 10/9) and a conversion to or from `rad` keeps a power of pi and is a `num`.
- **Attributes and offsets.** A unit takes `{prefix}` (an SI prefix may stand before it, never two, never on an offset unit); a constant takes `{year=2022, u=1.5e-15}` (the year of its source and the standard uncertainty, kept and never propagated). An offset unit is `1[K] + 273.15` (the offset is in coherent units, `coherent = value * factor + offset`) and stands alone in an expression.
- **Unit expressions.** `*` and `/` bind left to right to the one factor after them (`kg*m/s^2`; `J/(kg*K)` needs the parentheses), `^` binds tighter, an exponent applies to the symbol after any prefix (`km^2` is `(km)^2`), and `1` is no unit. An exact symbol match wins over a prefix reading (`min` is the minute); more than one prefix reading with no exact match is `E_RANGE` `"ambiguous"`.
- **The base table's policy.** SI base and derived units, the SI prefixes (ronna to quecto), the non-SI units of the SI brochure, and the exact international and US customary units; no data units (bit, byte) and no month; the year is the Julian one of 365.25 days; the names other calculators use are second names (`acre` for `ac`, `knot` for `kn`); the dalton is measured and lives in the constants library (`unitlib:constants`: the SI defining constants and the other exact ones, then CODATA 2022 measured values with year and uncertainty; it defines `eV` too, as the base library does).
- **Limits.** A text of 64 KiB, 64 sections, 4096 entries, symbols of 32 code points, 64 digits per number, exponents of 16 in an expression, 16 symbols per expression, 8 nested parentheses, factors of 4096 bits, dimension and pi exponents of 127; every one is `E_LIMIT_VALUE`.
- **Words.** `unitlib:base ( -- unitlib )`, `unitlib:constants ( -- unitlib )`; a constant is read with `qty:const` from the merge `unitlib:base unitlib:constants unitlib:merge`.

### 7.4 Other data a topic pack adds

| Data | Form | Why no new kind |
|---|---|---|
| An equation library | a `record` of name to `sym` (an equation or an expression), with a `record` of named variable descriptions | equations are expressions; records exist (LANGUAGE-0.3.md §9.6) |
| A table of numbers (a statistical table, critical values) | an FL constant or a `table` value (core kind) | `table` is core (PACKS.md §1.3) |
| A new function with a derivative and a definition | an `fn` entry and a `d` entry in a `symlib` | `sym:eval` expands `fn`; the derivative section is read by `calculus` |
| A new unit | a `unit` entry | |
| A new simplification | a `simplify` entry | |

### 7.5 Determinism

A pipeline that merges libraries gets the same result in every browser, in Node and in a Worker, because: merge is a pure function of ordered arguments; matching is by canonical form and the order of entries; sorting is by code points; no step reads the clock or the enabled set; and every result is metered by `charge`. A kernel word that takes no library argument uses the base library of its own pack, never "all libraries of enabled packs".

### 7.6 Rules for a third-party topic pack

TOOLKIT §5.3.1 says shared vocabularies are untrusted FL: no primitives, no kinds, no capabilities, untrusted limits, metadata rendered as text. A topic pack written under those rules works with this design because the **only things it needs from outside FL are tagged literals and kernel words**, both available to an untrusted unit:

1. It reads only registered tags (`sym"…"`, `symlib"…"`, `unitlib"…"`, `matrix"…"`, `qty"…"`); the parser runs at compile time in trusted code, bounded by §10, so source text cannot execute anything (D8).
2. It calls only public words of kernel packs. An untrusted unit may call any op (PACKS.md §4.4), subject to the untrusted limits (`UNTRUSTED_LIMITS`: `maxSteps` 5 000 000, `maxIntBits` 16 384).
3. It exposes its extension as a word returning a library value, and wrapper words that merge it with the base.
4. Today the single untrusted unit is `user` (UI.md §5.1); with the named third-party vocabularies of TOOLKIT §5.3.1 step 1 it becomes a named vocabulary. The design does not depend on which.

First-party topic packs are written to the same profile so that the proof pack of M5.4 is representative: a lint rule in the pack build (WP M5.0) refuses a primitive, a kind or a capability in a topic pack (MD5).

**What `internal` means (as built).** The kernel vocabularies a topic pack needs (`rat`, `cplx`, `matrix`, `math`, `qty`, `unitlib`, `sym`, `symlib`, `symlayout`) are marked `internal` in their manifests. The "public words" of point 2 are the words of these vocabularies that are not private (no leading `_`). `internal` only keeps a vocabulary out of the op catalogue: its words are not ops, and a pipeline step that names one is refused. It is not access control. FL calls them as usual, in a pack or in an untrusted unit, as the proof pack does (`rat:*`, `math:*`, `symlib:*`, `sym:*`; §8.2).

---

## 8. Topic packs

Each topic pack is FL only, has a manifest with `requires.packs`, a vocabulary of the same name, test vectors in the existing `vocab/<name>.test.json` form, at least one Guide (PACKS.md §3.7), and a budget. Source of truth for tables: published standards (PLAN.md §9 item 19).

| Pack | Content | Requires | Notes |
|---|---|---|---|
| `calculus` | derivative (rule-driven, `d` section), Taylor polynomial, sums, antiderivative (`int` section: table, linearity, substitution, a bounded set of by-parts patterns, partial fractions over exact roots), definite integral (exact through the antiderivative; numeric Gauss-Kronrod G7/K15 otherwise) | `symbolic` | SYMBOLIC.md S.4, S.5 content, rewritten as FL words and rule sections |
| `solving` | isolate a variable, quadratic and polynomial roots (rational-root theorem, deflation, quadratic formula), all complex roots numerically (Durand-Kerner), numeric root with a safeguard (Newton with bisection), small linear systems through `matrix:solve` | `math`, `symbolic` | SYMBOLIC.md S.6 content; side conditions (MD9) |
| `statistics` | descriptive statistics over lists and `matrix` (exact for `rat`), regression, distributions (normal, t, chi-square, F, binomial, Poisson), factorials, combinations, permutations and gamma, confidence intervals | `math` | computes its special functions in FL; core `arith` stays |
| `finance` | time value of money (present and future value, annuities, amortisation, rate solving), exact over `rat` | `math`, `symbolic` | the proof pack of M5.4 is written under third-party rules |
| `numtheory` | primes, factorisation, CRT, continued fractions, Pell and Diophantine helpers | `math` | on core integer words (`gcd`, `invmod`, `powmod`) and `rat` |
| `fields` | arithmetic in GF(p), small GF(p^n), elliptic curves over GF(p), as teaching tools next to Forge's crypto ops | `math` | FL over lists and integers (no new kind, MD5); the internal `gf` vocabulary of the `cryptanalysis` pack (GF(2^m)) is a possible reuse, not a dependency |
| `constants` | physical constants as a `unitlib` section (SI defining constants exact, measured constants with source year) | `math`, `qty` | standard data (PLAN.md §9 item 19) |
| `eqlib` | an equation library: 417 named equations in 21 topics and 30 sets of linked equations, as `sym` values and variable descriptions, with a solve-for helper | `math`, `qty`, `symbolic`, `solving`, `constants` | Forge's own selection from standard textbooks; no HP equation library |

**Profile of a topic pack** (checked by a build rule): no `src/prims`, no `kinds`, no `capabilities.effects`, no `externalCode`, no `paramHelper`; vocabularies only; `requires.packs` limited to kernel packs and other topic packs. A pack that needs more is first-party and goes through the kernel list (MD5). Work package M5.0 built this check: `packs:gen` fails with `topic-profile` (PACKS.md §2.4) for any pack whose `requires` closure holds `math`, `qty` or `symbolic`, other than the first-party kind owners, when it breaks the profile (a page entry and `capabilities.csp` are refused too, as more than vocabularies).

**Known gap.** `topic-profile` finds primitives by the files under `src/prims/`. A primitive defined inline in the pack's `src/worker.ts` (with `definePrimitive`, in `registerKinds` or in the provider) is not detected; review of `src/worker.ts` covers it for now.

**Excluded from the first wave**: graph theory, lattices, signal processing beyond the discrete Fourier transform (in `linalg` since 2026-12-28), special-function libraries beyond the statistics need. They fit the same model and wait for owner priority.

### 8.1 As built (M5)

The eight packs, `linalg` since 2026-12-27, and `dimensions` and `chemistry` since 2027-01-02, live in `DarkCollective/forge-packs`, each FL only, channel `stable` (the eight were `internal` until 2026-12-25), with a vocabulary of its name, vectors, one Guide and a budget. The table above gives the requirements as built; `finance`, `solving`, `constants` and `eqlib` require more than the first design did, and `statistics` computes its special functions in FL (no `fn` entries).

| Pack | Ops | What it refuses, and its limits |
|---|---|---|
| `calculus` | `derivative`, `limit`, `taylor`, `summation`, `antiderivative`, `definite-integral`, `numeric-integral`, `differential-equation`, `numeric-differential-equation` (Dormand and Prince, or for a stiff equation the linearly implicit Euler method extrapolated to order 8, with the Jacobian from the rules for derivatives); words on expressions and the rule library `calculus:lib` | trig and inverse trig of the variable in `math.angle` `deg`; no closed form is `E_RANGE`; an antiderivative is differentiated back before it is returned; `definite-integral` is exact only when the integrand is shown continuous on the interval (`1/x` from -1 to 1 is refused); an infinite limit of an integral is `oo` or `-oo`, taken as the limit of the antiderivative (continuity is shown up to a million) or, for a polynomial times `exp` of a quadratic, from the moments of the Gaussian; `limit` works on series with powers, logarithms and exponentials, compares its answer with values near the point, and refuses an exponential of an exponential; `differential-equation` puts each formula for y back into the equation, and gives an equation between x and y where y cannot be freed; a sum without a closed form needs integer bounds at most 1000 apart; `numeric-integral` gives up after 200 intervals, is checked against one pass over small intervals so that a narrow peak is not missed, and its error estimate is not a bound; `numeric-differential-equation` is Dormand and Prince's method of order 5, shows 8 digits and gives up after 6 000 steps for a row |
| `solving` | `isolate`, `quadratic`, `polynomial`, `roots`, `root`, `linear` | a form that cannot be inverted (`x^(3/2)=c` is not isolated, in either mode); `isolate` solves rational equations (the unknown in denominators, more than once) as one fraction, leaving out and naming the roots where a denominator is zero, with decimals read as the fractions they write, and refuses them where the fraction's degree is over 32, where letters leave a degree over 2 it cannot split, or where the unknown also stands in a function or under a root; `polynomial`, `quadratic` and `roots` take polynomials only; `polynomial` takes degree at most 32, does not search coefficients over 10^10, and in exact mode refuses a factor it cannot write exactly, with no partial list; periodic equations give principal solutions and a line naming the rest; `linear` at most 32 equations and 16 unknowns |
| `statistics` | `count`, `total`, `mean`, `median`, `mode`, `minimum`, `maximum`, `data-range`, `quantile`, `variance`, `standard-deviation`, `frequencies`, `histogram`, `summary`, `covariance`, `correlation`, `regression`, `residuals`, `polynomial-fit`, `multiple-regression`, `curve-fit`, `curve-predict`, `normal`, `student-t`, `chi-square`, `f-distribution`, `binomial`, `poisson`, `mean-interval`, `proportion-interval`, `factorial`, `combinations`, `permutations`, `gamma` | a result with no exact form (most roots and distribution values, gamma between whole numbers) needs `approx`; counts are exact, `histogram` makes at most 1000 bins, factorials up to 5000 and products of up to 5000 factors; `binomial` is exact for a fraction `p` and at most 1000 trials; `polynomial-fit` degree 1 to 8; at most 8 explanatory variables |
| `finance` | `present-value`, `future-value`, `payment`, `number-of-periods`, `rate-per-period`, `effective-rate`, `nominal-rate`, `compound`, `simple-interest`, `net-present-value`, `internal-rate`, `amortisation`, `amortisation-totals`, `percent-change`, `break-even` | rates above -100%; at most 1200 periods (600 in a schedule) and 600 cash flows; several rates are all listed, and with more than one sign change only up to 30 periods (31 flows); a calculation aid, not advice |
| `numtheory` | `primality`, `next-prime`, `prev-prime`, `factor`, `divisors`, `divisor-count`, `divisor-sum`, `totient`, `carmichael`, `mobius`, `crt`, `diophantine`, `order`, `primitive-root`, `jacobi`, `sqrt-mod`, `continued-fraction`, `sqrt-continued-fraction`, `convergents`, `best-approximation`, `pell` | primality is proven below about 3.3e24, above it "probable prime"; `primality` takes 1000 digits, `next-prime` and `prev-prime` 300, most others 100; factoring has a step limit (factors of up to 10 or 11 digits are usually found) and never shows a composite as a prime |
| `fields` | `gfp`, `gfp-calc`, `gfpn`, `gfpn-field`, `gfpn-order`, `gfpn-table`, `poly`, `poly-divmod`, `poly-gcd`, `poly-irreducible`, `poly-roots`, `ec-check`, `ec-add`, `ec-double`, `ec-negate`, `ec-multiply`, `ec-order`, `ec-count`, `ec-points` | for study only, not constant time; GF(p^n) has `n` from 2 to 16 and `n` times the bits of `p` at most 64; tables up to 64 elements; polynomials up to degree 64 (irreducibility 32); curves need a prime above 3 of at most 521 bits |
| `constants` | `describe`, `value`, `group`, `search`; the unit library `constants:lib` (110 constants in 9 groups) | an unknown or empty name or group; a value that is not whole is printed as the nearest decimal |
| `eqlib` | `list`, `search`, `show`, `solve`, `evaluate` (417 equations in 21 topics), `sets` and `solve-set` (linked equations); the internal vocabularies `eqdata`, the table and its numbers, and `eqform`, the engine of these ops and of the console's solver form (UI.md §5.4), with a search from a guess where no formula is found, and 30 ready sets of linked equations. The vocabulary `engineering` has functions with no one-line formula, always as decimals: `pipe-friction` (64/Re, then Colebrook's equation; Darcy or Fanning), `gas-compressibility` (Dranchuk and Abou-Kassem, reduced temperature 1.05 to 3 and pressure 0 to 30), `black-body-fraction` (Planck's law, no fit) and `silicon-density` (Misiakos and Tsamakis, 78 to 340 K); a value outside the range of a fit is `E_RANGE` | `solve` refuses what `solving:isolate` cannot invert; `evaluate` needs units on values, prints decimals and gives principal angles only; a result is a line `name = value[unit]`, which is input for the next equation, and remarks (a value found by a search, a letter that is not fixed) are lines that start with `#`, which `evaluate` and `solve-set` leave out |
| `linalg` | `rank`, `row-reduce`, `null-space`, `eigenvalues`, `eigenvectors`, `lu`, `qr`, `lq`, `schur`, `singular-values`, `matrix-norm`, `condition-number`, `least-squares`, `fourier` | at most 64 rows and columns, 12 for eigenvalues and `schur`, 32 for `qr`, `lq` and `condition-number`, 16 by 256 (either way round) for singular values and least squares; LU factors, the column and row norms and condition numbers of real cells, least squares, and transforms with sides of 1, 2 or 4 are exact for exact cells, the rest have square roots and need `approx` or a decimal cell; exact for exact cells, where eigenvalues are the roots that `solve:polynomial` finds of the characteristic polynomial (else `E_RANGE` in exact mode); an eigenvalue with radicals has no exact eigenvector; decimals (a decimal cell, or `approx`) come from the shifted QR method, and each decimal eigenvector is checked against `a x = k x`; a repeated decimal eigenvalue can come out as several close ones; the Schur form of a real matrix is real, with a block of two rows for a complex pair, by the double-shift QR method |
| `dimensions` | `groups` (the pure numbers of the Buckingham pi theorem), `law` (the form of the law for one letter), `combine` (a product of powers with a wanted unit), `check` (whether the units of a formula agree) | at most 20 letters; exponents are exact, from `matrix:null-space`; values are decimals to 6 digits; the name beside a group says that its units are those of a well-known number, not that it is that number; `check` walks sums, products, powers with a number as exponent, `sqrt`, `abs` and the functions of a plain number, with at most 8 terms in a sum and 8 factors in a product, and cannot see a wrong plain number |
| `chemistry` | `balance`, `yield`, `molar-mass`, `composition`, `empirical`, `element`; the internal vocabulary `elements`, the 118 elements with the abridged standard atomic weights of IUPAC | at most 60 substances; an equation with no answer, with an element on one side only, with a substance on the wrong side, or with two reactions in one is `E_RANGE` with the reason; an element with no standard weight has no mass; no isotopes, no structural formulas; a charge after two or more digits needs `^` (`SO4^2-`); `empirical` takes ratios up to 12 within half a percent |

### 8.2 What the proof pack showed (M5.4)

`finance` is one FL file that loads unchanged as a pack and as an untrusted unit. Writing it showed the gaps below in the kernel words. "Candidate" marks those that look worth a kernel follow-up package; none is decided.

| Finding | Candidate |
|---|---|
| `sym:eval` reads only the `fn` section of the base library. A pack's own `fn` entries are not expanded until they are put into the environment with `sym:define` (`finance:with-functions` does this) | yes |
| `symlib:rules` returns parameter names as `?r`, and `sym:define` wants plain names, so the pack strips the `?` from names and body | yes |
| The words a third-party author needs are in `internal` vocabularies (§7.6) | no, documentation |
| No public word prints a fraction as a decimal (`value:to-text` refuses a `rat`) or rounds to a number of places (`round` gives an integer, halves away from zero). *Since 2026-12-29 there are `calc:round` and `math:round-to`.* A decimal such as `0.1` is read from text exactly by `util:decimal-ratio`, which gives the numerator and denominator (an `ext{rat}` slot reads `1/3` but not `0.1`; `str>num` and `sym:parse` give a `num`). `statistics` and `finance` each wrote their own reader and writer, `finance` its own rounding | yes |
| The integer square root is `util:isqrt` (with `util:lcm` and `util:prime?`), in an internal vocabulary: callable from any vocabulary, not an operation. `arith` uses it; `statistics` and `numtheory` still have copies of it. The extended gcd is public only as the text op `arith:ext-gcd`, not as a word on integers | yes |
| No word converts a `num` to a fraction. No `lgamma` or `erf` in the kernel (`statistics` has its own, in its internal `statspecial`). The math pack's internal `math` vocabulary has `math:log1p` and `math:expm1`, which keep accuracy near 1 and near 0. `sort` refuses a list that mixes `int` and `rat`, and since a whole fraction is an `int`, a list of exact numbers often does | yes |
| A test vector has no options field, so `approx` cases are tested in vitest (vectors can only expect the refusal) | yes (test format, not a kernel word) |
| A quantity text (`2[eV]`) cannot be read with a chosen unit library in one step: `qty:make-with` takes the number and the unit text apart, so `eqlib` splits the text itself | yes |

---

## 9. Viewers and UI

Everything here follows UI-TOOLKIT.md §1 and §3 and UI.md §4: DOM from `createElement` and `textContent`, no `innerHTML`, no inline style, no MathML in v1 (SYMBOLIC.md S21 stands, MD17), text fallback always present.

| Kind | Viewer | Parameter field |
|---|---|---|
| `rat`, `cplx`, `qty` | none: the text fallback (UI-TOOLKIT.md §1.9 already says `rat` needs none) | `ext{kind}` text field, `fromText` check **As built (M6.3):** `rat`, `cplx` and `qty` have a helper: a dependency-free shape check (the parser module of the kind, which never refuses a text `fromText` accepts), then the kind's own `fromText` in the worker, with the line and column of its offset; `qty` also completes common unit names inside an open `[`. The second number of `calc:complex`, the argument of `calc:rect` and the second quantity of `quantity:arith` are typed (`ext{cplx}`, `ext{qty}`), so they are checked as typed and hold at most 4,096 code points; a longer one comes from a register. So that they accept what they did as `str`, `fromText` of `rat`, `cplx`, `matrix` and `qty` ignores white space (9 to 13 and 32) before and after the text; literals and inner parts stay strict. A register gives them what it gave a `str` parameter, so it may hold the raw input (RECIPES.md R38). |
| `sym` | **2-D expression text viewer.** The kind's `view` returns lines of text from `sym:layout` (fraction bars, raised exponents on their own line, radical signs, cut to a width); the page draws them in a `<pre>`, and the canonical text under it in a second `<pre>` that is always there (it is the whole viewer when the view is missing or damaged); the view also carries the node count, the width, a `cut` flag when the lines were cut to the rows the host asked for, and an optional note. The layout is wrapped between the terms of a top-level sum or equation at the width (8 to 512, else `E_RANGE`; at most 2 000 lines, with a final `…`), and a single term still wider is cut with `…`. It is output only and not parsed back. The viewer also offers Copy as infix text. **As built (M6.1):** the public op `algebra:show` ends a pipeline in a `sym` value (read, no simplification), so that the viewer is reached; both regions are in the tab order and scroll by keyboard, the picture is hidden from assistive technology and the text is its accessible form; a note above says what is cut or why there is no picture; Download gives `expression.txt`; "Convert to bytes" offers `algebra:to-text`. The page is 1.50 kB gzip, within the 2 000 byte budget, which is unchanged. | `ext{sym}` field, live check through `fromText`, completion of function and unit names. **As built (M6.3):** the helper is in `packs/symbolic`: `kinds/sym/shape.ts` is the dependency-free parser module of tier 1 (syntax only, never refusing a text `fromText` reads), tier 2 is `fromText` in the worker (`onExtCheck("sym")`), and completion offers the functions and constants from two letters on (all of them on request with nothing typed) and common units inside `[`. The expression parameters of `calculus:taylor`, `summation`, `definite-integral`, `numeric-integral` (point, limits) and `solving:root` (ends) are `ext{sym}`. A register that supplies one gives it what it would give a `str` parameter (RECIPES.md R38): bytes, numbers and record fields are read as their text. The page budget is 4 500 bytes gzip (3.6 kB used). |
| `matrix` | **Grid viewer.** `view` returns the dimensions and the first N cell texts (each cell cut); the page builds a `<table>` with row and column headers, scrolling, and a footer "3 by 4, exact". Cells of any scalar kind are text. **As built (M6.2):** `view` sends the rows, columns, vector flag, whether every cell is exact (null for a cell of a kind that does not say) and the texts of the first 100 rows, each cell cut at 48 code units; the page draws a native `<table>` numbered from 1 in a focusable scroll region with sticky headers, under a summary line (no footer). A vector has no row numbers. Copy and Download (`matrix.txt`) give the text form; "Convert to bytes" adds `calc:matrix-text`, and a declared conversion lets a `calc` op follow `calc:show-matrix`, the op that gives a pipeline a `matrix` value. | `ext{matrix}` field with a bracket-matching check **As built (M6.3):** the check covers the characters, the brackets and rows of equal length, then the cells are read by `fromText` in the worker. `calc:multiply` `b` and `calc:solve` `b` are `ext{matrix}`: they are checked as typed and hold at most 4,096 code points here, and a longer matrix comes from a register, which may hold the raw input, or a list of lists (RECIPES.md R38). |
| `symlib`, `unitlib` | text fallback with a section index and entry count in the summary line | none (libraries are built in FL, not typed in a field) |
| plot (not built: M6.5, MD17) | designed as a `plot` kind holding sampled series, drawn on a `<canvas>` with the 2D API: sizes by attribute, colours from the design tokens, an accessible text alternative (the data as a table), no `blob:` navigation | none |

**Options in the UI (M6.4).** The three options of §4.4 appear as a small "Math" control with three choices, stored in the pipeline's `options` and written to the share link (so it is visible and shared, UI.md §4 rule 12 style), never in a hidden preference. The status bar shows the active non-default options. The console passes the same values to its runs. **As built (M6.4a):** the control is generic over the declared options: a button per enabled pack with options in the pipeline toolbar, which opens a strip of selects and check boxes with a Reset button (UI.md §1.7); a pack that is off under an option is explained in the pack notice, which can also remove the option.

**Pipeline use.** Text ops (`algebra`, `calc`, `quantity`) take and return text. A step whose data input is `ext{sym}` after another op gets the value by `fromText` coercion (LANGUAGE-0.3.md §4.4); an `ext` result shown at the end of a pipeline uses its viewer, and "Convert to bytes" offers the text op (UI-TOOLKIT.md §1.5, `bytesOps`). **As built (M6.1):** `algebra:show` ( str -- ext{sym} ) is the way to the `sym` viewer and `algebra:to-text` ( ext{sym} -- str ) is its `bytesOps` op. The pack declares the conversion `sym` to `str` by `algebra:to-text`, so the compiler inserts it before a step that takes `str` (RECIPES.md §5.3); a step that takes `bytes` needs the op added by hand.

---

## 10. Security and limits

Pipelines and shared URLs are untrusted (PLAN.md §1, §5) and a CAS is the classic source of exponential blow-up. The rows of SYMBOLIC.md §6 stand, with these changes: the **budget** is `charge` (§4.3), the primitives are synchronous, and limits are named constants per pack that a caller can only tighten.

| Threat | Mitigation | Error |
|---|---|---|
| Huge input text (parameter, literal) | 64 KiB cap on any `fromText` and literal body of `sym`, `symlib`, `unitlib`, `matrix`; a literal over the cap fails at compile time (LANGUAGE-0.3.md §6.4) | `E_LIMIT_VALUE`; `E_SYNTAX` for a literal |
| Huge or deep tree | `sym` at most 20 000 nodes (10 000 untrusted), depth 500; all walkers iterative with an explicit stack | `E_LIMIT_VALUE` |
| Huge matrix | at most 4 096 cells and 256 per side (1 024 cells untrusted); `inv` and `det` charge per cell operation | `E_LIMIT_VALUE`, `E_LIMIT_STEPS` |
| Expansion blow-up (`(x+1)^500`) | `expand` predicts the term count first and refuses above 5 000 terms, and refuses a power of a sum with an exponent over 64 before any work (decided at Gate M4); any power in an expression has the exponent cap 1 000 | `E_LIMIT_VALUE` |
| Names, functions, bindings, matches, polynomials | a name at most 64 code points; a function at most 16 parameters; an environment at most 256 bindings; `sym:match` at most 256 matches (more is an error, not a cut list); a rule at most 32 pattern variables; a polynomial of degree at most 256 (accepted at Gate M4) | `E_LIMIT_VALUE` |
| Integer growth | `maxIntBits` (65 536; 16 384 untrusted); rationals count as two integers; `2^(2^40)` is refused before computing | `E_LIMIT_VALUE` |
| Rule loops, cycles, exponential matching | iteration cap 1 000 passes, a set of recent canonical forms detects cycles and reports them, every match attempt is charged | `E_LIMIT_STEPS`, or `E_RANGE` with `detail.cycle` |
| Method re-entry loops | `ctx.generic` depth cap 32 (§4.2), one step per call | `E_LIMIT_RETURN` |
| Library growth | 64 sections, 4 096 entries, a line at most 1 024 code units, merges charged | `E_LIMIT_VALUE` |
| Unbounded numeric loops | `calculus:numeric-integral` at most 200 intervals more than it starts with, which is 1 and, where the check finds a missed peak, at most about 60, for each of at most three parts when a limit is infinite; `calculus:numeric-differential-equation` at most 6 000 steps for a row (3 000 with the method `stiff`, each of 36 evaluations) and 200 rows; `solving:root` at most 200 steps and `solving:roots` at most 500 sweeps (ranges of the ops' parameters: the words `solve:root` and `solve:roots` take any count, under `maxSteps`); a sum added term by term has integer bounds at most 1 000 apart | `E_RANGE`, `E_LIMIT_STEPS`; a count outside a parameter's range is `E_PARAM_INVALID` (`E_RECIPE_INVALID` in a pipeline) |
| Recursive user functions | lambda expansion depth 100, each charged, cannot shadow a built-in | `E_LIMIT_STEPS` |
| A primitive stalls the Worker | `charge` polls abort and deadline every 1 024 units; the Worker watchdog is the backstop (RECIPES.md §8.5) | `E_ABORTED`, `E_LIMIT_TIME` |
| Code from data | none: conditions are a closed predicate set; `fn` entries are expression trees; the engine never builds JS or FL source; tagged-literal parsers are registered by TypeScript only (D8) | n/a |
| Text injection | all output is text (UI.md §4 rule 6); names follow the name grammar; library text is parsed, never evaluated | `E_COERCE` |
| An option a pipeline sets | validated against the manifest declaration; unknown keys refused (`unknown-option`) | validator issue |
| A hostile third-party library | explicit values, merged by pure functions under the untrusted limits; a conflicting `fn` is an error, not an override | `E_RANGE` |

Error mapping follows SYMBOLIC.md §6: syntax error to `E_COERCE` (`E_SYNTAX` for a literal), domain error to `E_RANGE` or `E_DIV_ZERO`, "no closed form" and "no exact result" to `E_RANGE` with `detail.reason`, a dimension mismatch to `E_UNITS` with `detail.dimension` (MD15, decided 2026-12-21; LANGUAGE-0.3.md §15.1). **A matrix shape mismatch stays `E_RANGE` with `detail.shape` (`{ left, right }` as `[rows, cols]`) and `detail.reason = "shape mismatch"`**; MD15 does not cover it. All `E_LIMIT_*` are uncatchable by `try` (D19).

---

## 11. Testing

- **Vector tables** for every public op in `vocab/<name>.test.json` (PACKS.md §10.3), run in Node and in Chromium Workers. Value-level words with no pipeline form are tested by vitest files in the pack. Every word has the happy path, the degenerate case, every documented error code, each limit at the boundary and just over, and a regression vector per bug. Each work package states its own coverage row, as the agent briefs require.
- **Kind conformance.** Every kind runs `kindConformance` (`ext.ts`) with a small and a large sample. Every method set runs the shared **tower tests**: for each pair of kinds and each generic word, the result of `(a, b)` and `(b, a)` positions is checked against a reference table (the decline rule), demotion is checked, and plain-number words are checked bit for bit against a build without the packs.
- **Property tests** with a seeded generator (reproducible failures): `fromText(toText(p)) = p` for each kind; canonicalisation is idempotent; `simplify` is idempotent; `eval` agrees with direct float evaluation; `det` and `inv` agree (`A * inv(A) = I` exactly over `rat`); `convert` there and back is the identity; derivative agrees with a central difference; an antiderivative differentiates back; `expand` then evaluate equals evaluate. `fast-check` was not added (M2.0; PLAN.md §6 names it, no `package.json` has it; SYMBOLIC.md Q7).
- **Language conformance.** Cases C431 to C445 (dispatch), C567 to C572 (`charge`) and the new cases from C595 for re-entry, verbs, options and `rank`.
- **Independent cross-check, local, not committed** (M7.1, 2026-12-24). Seeded random cases, about 107,000, were compared with an independent algebra system installed only for the run: arithmetic, `pow` and polar (21,000), complex functions and branch cuts (11,800), matrices (6,000), units (5,700, plus the 110 constants), expressions (20,000), calculus (10,200), solving (5,500), statistics, finance, number theory and fields (19,200), and the equation library (7,800). Exact results agree exactly for rational and complex arithmetic, matrices, unit factors and dimensions, statistics, finance, number theory and fields; every library equation is dimensionally consistent and its solutions substitute back. Decimal complex functions are mostly within 4e-16 by norm. Conventions found: `int` over `int` is a float; a `num` part is rounded to a double before a function sees it, so published accuracy figures assume a representable argument; in exact mode only the arithmetic words, `pow`, `sqrt` and `abs` answer for `cplx`; `calc:polar` of a negative whole number gives a decimal pi; `67/10%` reads as 67 divided by 10%; derivatives involving `abs` hold for real arguments only; symbolic closed sums assume a ratio other than 1; a dimensionless conversion target gives a plain number; a primality answer at or above the proven bound is "probable prime". The bugs it found were fixed in M7.1b (branch cuts of `asin` and `atan` in `simplify`, `atan` near its poles, unit factors above 2^53, a complex power that underflows), M7.1c (range conditions of `solving:isolate` on the cuts, Student t beyond 1e150, `taylor` at a branch point, `linear` with a zero coefficient, accuracy of rates and distributions) and M7.1d (cases the ops promise but refused: repeated quadratic factors, one over the square root of a quadratic, definite integrals with parameters, checks by substitution). The affected areas were run again on the fixed build: no wrong answer was left; what still differs is the rounding of an argument to a double, the accuracy of repeated roots, a series of a term that is identically 0, and the sign of a zero imaginary part in `fpow`.
- **Limit tests.** Each row of §10 has a test that the error fires with the right code and detail, and that a Worker run of `(x+1)^500` ends in an error, not a hang.
- **UI and CSP.** The hostile-input tests of UI-TOOLKIT.md §1.4 run on the `sym` and `matrix` viewers; axe on the grid; the production-header run (§12, M7.3).

---

## 12. Phases, gates and work packages

Conventions as PLAN.md §7 to §8 and SYMBOLIC.md §8: each work package (WP) is sized for one sub-agent in its own git worktree on a `wp/<id>` branch, owns an explicit file set (disjoint for parallel WPs), and is reviewed by the orchestrator, who merges and re-runs `npm run lint && npm run typecheck && npm test && npm run build`, `npm run e2e` and `npm run size`. Agent class: **So** (Sonnet) for spec-critical work, **Ha** (Haiku) for tables, vectors and docs. Every new source file carries the Apache-2.0 header; commits carry no attribution; nothing is pushed without the owner. WP ids carry a dot; decision ids are `MD` numbers. Where a WP owns a file another WP also touches, the later one lists the earlier as a dependency; the "Owns" column is exhaustive.

```
M0 spec --> M1 language --> M2 math --> M3 qty ----+--> M4 symbolic --> M5 topic packs --> M6 UI --> M7 close-out
                              |                    |
                              +--------------------+  (M3 and M4 run in parallel after M2;
                                                        M4 uses a stub qty kind until M3 lands)
```

### M0: this specification

| WP | Deliverable | Owns | Depends on | Agent | Done when |
|---|---|---|---|---|---|
| M0 | MATH.md; the status line of SYMBOLIC.md; a pointer in TOOLKIT §9.3 | `docs/MATH.md`, one line each in `docs/SYMBOLIC.md` and `docs/TOOLKIT.md` | none | So | Statements about current code and docs are checked against the source; committed on `wp/m0-math-spec` |

**Gate M0 (passed 2026-12-21).** The owner accepted MD1 to MD6 as recommended (MD7 to MD18 stayed open at that date). Approval resumes the work superseding T56 for math, authorises the frozen-contract changes of §4 and §15, and turns this document from proposal to plan. M1 may start.

### M1: language (frozen-contract changes; all Sonnet)

M1.1 to M1.3 touch `vm.ts`, `types.ts` and `primitives.ts` and therefore run **in sequence**; M1.4 is disjoint from them and runs in parallel after M1.3's types are merged.

| WP | Deliverable | Owns | Depends on | Agent | Done when |
|---|---|---|---|---|---|
| M1.1 | `charge` and `cost` (L8) | `packages/lang/src/vm.ts` (charge part), `primitives.ts`, `types.ts` (`PrimitiveContext.charge`, `PrimitiveDef.cost`), tests, flips C567 to C572 | M0 | So | C567 to C572 pass; a primitive reaches `maxSteps` at the same step in Node and in a Worker; no existing step count changes |
| M1.2 | Generic dispatch (L10) per LANGUAGE-0.3.md §5, `generic: true` metadata, `sort` by `compare` | `vm.ts` (dispatch), `values.ts`, `primitives.ts`, `types.ts`, `meta.ts`, tests, flips C431 to C445 | M1.1 | So | C431 to C445 pass; plain numbers bit-identical; overhead within 2% on the 10^6-step benchmark; no word hash changes |
| M1.3 | `ctx.generic`, `ctx.verb`, `ExtKind.verbs`, `ExtKind.rank`, `ctx.option` and `RunOptions.options` (language side) | `vm.ts`, `types.ts`, `ext.ts`, `index.ts`, tests, new cases from C595 | M1.2 | So | a test pair of toy kinds shows decline, lift and re-entry; depth cap 32 gives `E_LIMIT_RETURN`; a method that calls `generic` in a loop hits `maxSteps` deterministically; `kindConformance` still passes |
| M1.4 | Pipeline v1.4: `options`, validator issues, share codec, manifest `options` and `kinds[].tag`, `sourceVocabs` tag scan, run plumbing | `packages/recipe/*`, `packages/worker/src/*` (options through `BakeOptions`), `packages/packs/src/manifest.schema.json`, `validate.ts`, `docs/RECIPES.md` Appendix D (written as Appendix E) | M1.3 (types) | So | a v1.3 pipeline round-trips unchanged; an `options` pipeline round-trips JSON, text and URL; an older reader refuses it with `unknown-field`; a source that writes `sym"x"` and names no vocabulary loads the owning pack |
| M1.5 | Reserved names, owner table, registry text, doc updates | `packages/lang/src/ext.ts` (`RESERVED_EXT_KINDS`), `packages/packs/src/names.ts`, `validate.ts`, tests, `docs/LANGUAGE-0.3.md` §4.2, §5, §11 (status notes), `docs/PACKS.md` §1.4, `docs/TOOLKIT.md` §9 | M1.3 | So | the manifest check refuses a pack that claims `cplx`, `qty`, `sym`, `matrix`, `symlib`, `unitlib` or `dec` without being the owner; PACKS §1.4 lists the three kernel packs |

**Gate M1 (passed 2026-12-21, owner confirmed).** `npm run lint && npm run typecheck && npm test && npm run build`, `npm run e2e`, `npm run size`; the language conformance cases pass; the dispatch overhead is measured and reported; the owner confirms the frozen-contract changes. **M2 starts only after this gate.**

### M2: `math` pack

M2.0 writes the manifest with **all** kinds, vocabularies and the `calc` ops declared, so later WPs add files only.

| WP | Deliverable | Owns | Depends on | Agent | Done when |
|---|---|---|---|---|---|
| M2.0 | Pack skeleton: manifest, worker and page entries, budget, shared bigint helpers (correctly rounded `rat` to `num`, gcd), options reader, tower-test helper, decision on `fast-check` | `packs/math/manifest.json`, `package.json`, `src/worker.ts`, `src/page.ts`, `src/kernel/*`, `src/rank.ts`, tests | Gate M1 | So | pack builds and loads, off by default; `packs:gen --check` passes; kind-name check passes **As built:** the manifest and entries register stub kinds `rat`, `cplx`, `matrix` and their tags (placeholders that throw "not implemented in M2.0" from `src/kinds/<kind>/kind.ts`, replaced by M2.1 to M2.3, so `worker.ts` never changes); the options reader is `src/kernel/options.ts`, not `src/options.ts` (M2.5 uses it and adds no file of that name); the seeded generator and tower helpers are in `test/helpers/`; the rank table and decline rule, then `src/rank.ts`, are now in `@forge/packs/kernel`, shared with `qty` and `symbolic`; channel `internal`; `fast-check` is not added (recommendation in the M2.0 report). |
| M2.1 | `rat` kind, literal, methods (all arithmetic, compare, `pow`, rounding words), `rat` words | `src/kinds/rat/*`, `src/prims/rat.ts`, `vocab/rat.fth`, tests | M2.0 | So | `kindConformance`; the T2 trace; `rat:ratio`; demotion; exactness rule vectors |
| M2.2 | `cplx` kind and methods, principal-branch functions, branch-cut table | `src/kinds/cplx/*`, `src/prims/cplx.ts`, `vocab/cplx.fth`, the branch-cut table in the pack README, tests | M2.0, M2.1 | So | one vector per cut and per function; `math.complex` honoured; the T3 trace cells |
| M2.3 | `matrix` kind: payload, text, methods (`+ - *`, scalar broadcast, `pow`, structure words), `matrix:from-list` and accessors | `src/kinds/matrix/*`, `src/prims/matrix.ts` (kind part), `vocab/matrix.fth` (part 1), tests | M2.1, M2.2 | So | the T3 trace; size and shape limits; mixed-kind cells |
| M2.4 | Linear algebra words: `det`, `inv`, `solve`, `transpose`, `trace`, `dot`, `cross`, `vnorm`, `map` | `src/kinds/matrix/linalg.ts`, `src/prims/matrix.ts` (appended after M2.3 merges, as built; there is no `src/prims/linalg.ts`), `vocab/matrix.fth` (part 2), tests | M2.3 | So | `A * inv(A) = I` exactly over `rat` and `cplx`; singular matrices; charges per cell |
| M2.5 | Pack verbs and mode words: `math:>num`, `exact?`, `re`, `im`, `conj`, `arg`, `mode`, `angle`, `complex?`; `math.*` options in the manifest | `src/prims/math.ts`, `vocab/math.fth`, `src/kernel/options.ts` (written in M2.0), tests | M2.1 to M2.3 | So | each verb on each kind; `math.mode` exact and approx vectors; plain numbers unchanged |
| M2.6 | Pipeline ops `calc:*` and their vectors | `vocab/calc.fth`, `vocab/calc.test.json`, `vocab/rat.test.json`, `cplx.test.json`, `matrix.test.json` | M2.1 to M2.5 | Ha | vectors pass in Node and in the browser |
| M2.7 | Tower tests across math kinds, hostile-text tests for `fromText` | `test/tower.test.ts`, `test/hostile.test.ts` | M2.1 to M2.5 | So | every pair and word in the reference table; no hang on malformed text |
| M2.8 | Optional, **not built** here: numeric eigenvalues of a real symmetric matrix (QR). The topic pack `linalg` has them, for any square matrix (§8.1) | `src/prims/eigen.ts`, `vocab/matrix.fth` (part 3) | M2.4 | So | residual bounds; iteration cap |

**Gate M2.** The traces T2 to T5 of §5.7 pass (T1 needs `sym` and waits for Gate M4); branch-cut table reviewed by the owner; `npm run size` shows the pack's budget; production-header page run passes.

**Gate M2 (passed 2026-12-21, owner approved).** The `math` pack has kinds `rat`, `cplx` and `matrix`, linear algebra (M2.4), verbs and mode words (M2.5), 11 `calc` ops (M2.6), and tower and hostile tests (M2.7); M2.8 (eigenvalues) is deferred and optional. Decisions MD7, MD8 and MD19 are recorded in §14. The budget is set from the measured build (PACKS.md §3.5): total 65 000, worker 65 000, page 2 000 bytes gzip, against measured 53 613, 53 537 and 76 (about 20% headroom, rounded up to 1000; the page budget keeps 1000 over the measured page), with room for M2.8.

### M3: `qty` pack (parallel with M4)

| WP | Deliverable | Owns | Depends on | Agent | Done when |
|---|---|---|---|---|---|
| M3.0 | Skeleton: manifest (requires `math`), entries, budget | `packs/qty/manifest.json`, `package.json`, `src/worker.ts`, `src/page.ts`, tests | Gate M2 | So | loads with the `math` closure |
| M3.1 | `unitlib` kind: text grammar, parse, merge, hash, limits; base table: SI base and derived units, prefixes, common non-SI units, exact factors with the source cited | `src/kinds/unitlib/*`, `src/tables/*`, tests | M3.0 | So | merge conflicts detected; every factor checked against its definition |
| M3.2 | `qty` kind: payload, unit exponent record, methods, `convert`, `base`, affine units, angle rule, `compare` | `src/kinds/qty/*`, `src/prims/qty.ts`, `vocab/qty.fth`, tests | M3.1 | So | T4 (`E_UNITS`) and T5 (a `cplx` value); dimension errors; conversion round trip; dimensionless demotion; complex values **As built:** §6.2 (payload, text, method table, decisions); `qty:norm` and `qty:const` are extra, and `unitlib:constants` is wired here (M3.4 owns the table). |
| M3.3 | Pipeline ops `quantity:*` and vectors | `vocab/quantity.fth`, `vocab/quantity.test.json` | M3.2 | Ha | vectors pass in Node and in the browser |
| M3.4 | Base constants section (SI defining constants, selected measured constants with source year) | `src/tables/constants.unitlib`, tests | M3.1 | Ha | each value checked against its source; none from a calculator's ROM |

**Gate M3.** Quantity arithmetic and conversion vectors pass; the `units` core vocabulary is unchanged and still passes.

**Gate M3 (passed 2026-12-22, owner approved).** The `qty` pack has the kinds `qty` and `unitlib`, a base unit table of 88 units and 26 prefixes, a constants library with the 7 SI defining constants and CODATA 2022 measured values, the error `E_UNITS`, complex quantities, and 7 `quantity` pipeline ops; decisions MD11, MD13 and MD15, and the three Gate M3 decisions (exact trig of an angle quantity at the known angles; `=` on quantities stays structural; a plain number beside an angle quantity is `E_UNITS`), are in §6.2 and §14. The budget is set from the measured build (PACKS.md §3.5): total 57 000, worker 57 000, page 2 000 bytes gzip, against measured 47 310, 47 240 and 80 (about 20% headroom, rounded up to 1000).

### M4: `symbolic` pack (parallel with M3)

| WP | Deliverable | Owns | Depends on | Agent | Done when |
|---|---|---|---|---|---|
| M4.0 | Contract: payload types, limits, charge weights, skeleton (requires `math`, `qty`) | `packs/symbolic/manifest.json`, `package.json`, `src/worker.ts`, `src/page.ts`, `src/kernel/types.ts` | Gate M3 | So | pack builds; shapes match §6.3 **As built:** the real `qty` pack is used (it merged at Gate M3), so there is no `qty` stub and no `src/test-support/qty-stub.ts`; the tower tests of M4.1 and M4.2 load the real `qty`. The manifest declares both kinds (placeholders in `src/kinds/<kind>/kind.ts`, as for `math` and `qty`), the vocabularies `sym`, `symlib` (internal) and `algebra` (public, no op yet), and the limits, charge weights and work cap are named constants in `src/kernel/types.ts`. |
| M4.1 | `sym` kind: C1', dependency-free parser, printer, `fromText`, `sym"…"` tag, `sym:parse`, `>str`, `var`, `>sym`, `eq`, `both` | `src/kernel/{canon,parse,print}.ts`, `src/kinds/sym/*`, `src/prims/sym.ts`, `vocab/sym.fth` (part 1), tests | M4.0 | So | round-trip and idempotence on 100 000 random trees; error offsets; depth 500 and node cap; T1 with the stub |
| M4.2 | `sym` methods (arithmetic, functions, compare declines), `eval`, `where`, `define`, `>num` verb, constant folding over `rat`, `cplx` | `src/kernel/eval.ts`, `src/kinds/sym/methods.ts`, `src/prims/sym-num.ts`, `vocab/sym.fth` (part 2) | M4.1 | So | exact identities; eval against float; the decline rule against every math kind **As built:** §6.3; the primitives are `src/kinds/sym/evalprims.ts` and `verbs.ts` (there is no `sym-num.ts`), appended to `src/prims/sym.ts`. |
| M4.3 | Rewrite engine and `symlib`: matcher modulo C1', `match`, `rewrite-*`, cycle detection, the `symlib` kind (text, merge, hash, `rules`) | `src/kernel/rules.ts`, `src/kinds/symlib/*`, `src/prims/symlib.ts`, `vocab/symlib.fth`, tests | M4.1 | So | match vectors modulo commutativity; non-terminating set reports the cycle; merge conflict and ordering vectors; determinism across Node and Worker |
| M4.4 | `collect`, `expand`, `simplify`, `simplify-with`, `zero?`, and the **base library** as a `symlib` literal | `src/kernel/simplify.ts`, `src/prims/sym-alg.ts`, `vocab/sym.fth` (part 3), `rules/base.symlib` | M4.2, M4.3 | So | idempotence; `(x+1)^500` refused; the rule table matches the doc text **As built:** the primitives are `src/kinds/sym/algprims.ts`; the rules are `rules/functions.symlib` and `rules/simplify.symlib` (M4.8). |
| M4.5 | Polynomial kernel: `coeffs`, `from-coeffs`, `poly-divmod`, `poly-gcd`, `free-of` | `src/kernel/poly.ts`, `src/prims/sym-poly.ts`, tests | M4.2 | So | exact over `rat`; gcd vectors; degree caps **As built:** the primitives are `src/kinds/sym/polyprims.ts`. |
| M4.6 | `sym:layout` and the `view` of the kind | `src/kernel/layout.ts`, `src/kinds/sym/view.ts`, tests | M4.1 | So | layout vectors; width cut; no text longer than the cap |
| M4.7 | Pipeline ops `algebra:*` (text), their vectors | `vocab/algebra.fth`, `vocab/algebra.test.json` | M4.4 | Ha | vectors pass in Node and in the browser |
| M4.8 | Base function table and simplification rule data, with vectors per entry | `rules/functions.symlib`, `rules/simplify.symlib`, vector files | M4.3 | Ha | each rule has a vector and a reference to the identity it states |
| M4.9 | Gate M4: the four owner decisions applied (library `fn` in `sym:eval`; the rest recorded), the M4 docs pass, the budget | `packs/symbolic/**`, `docs/MATH.md` | M4.1 to M4.8 | So | the full CI and the production-header check pass; this section and §6.3, §7.2, §9, §10 describe the pack as built |

**Gate M4.** `sym` passes the tower tests with `qty` and the `math` kinds (using the real `qty` if M3 has merged); the base library hash is recorded; limit tests of §10 pass; budget reported.

**Gate M4 (passed 2026-12-22, owner approved).** The `symbolic` pack has the kinds `sym` and `symlib`, a hand-written kernel (parser, printer, canonical form C1', evaluator, rewrite engine, polynomial kernel, 2-D layout), the base library of 10 functions and 123 rules (119 simplify, 4 expand), and 8 `algebra` pipeline ops; `symlayout:layout` and `sym:layout` give the viewer's lines. Four decisions were taken at the gate: **(1)** `sym:expand` keeps the exponent cap of 64 for a power of a sum (and the 5 000-term cap), refusing before any work; **(2)** `sym:eval` uses the base library's `fn` entries (`sec`, `csc`, `cot`, `sech`, `csch`, `coth`, `asinh`, `acosh`, `atanh`, `log10`) when the environment has no definition of the name, and an environment definition wins; **(3)** the limits M4.0 chose are accepted as in §10 (64 code points per name, 16 parameters, 256 bindings, 256 matches, 32 pattern variables, polynomial degree 256); **(4)** `algebra:rewrite` applies only the user's rules unless `with-base` is set. The base library hash is `3862a3d79a0afc36719963be535b5d8c89e9e01953db7b8604dbbe81fdc8ebe4`. The budget is set from the measured build (PACKS.md §3.5): total 113 000, worker 112 000, page 2 000 bytes gzip, against measured 93.47 kB, 92.50 kB and 0.97 kB (about 20% headroom, rounded up to 1000; the page budget keeps 1000 over the measured page); the M6.1 viewer will need a larger page budget.

### M5: first topic packs (FL only)

| WP | Deliverable | Owns | Depends on | Agent | Done when |
|---|---|---|---|---|---|
| M5.0 | Topic-pack profile: the build rule of §8 (no prims, kinds, capabilities), a template pack, the guide template | the pack-build check in `packages/packs/src/gen/*` (owner-approved), `docs/PACKS.md` §2.4 row | Gate M4 | So | a topic pack with a primitive fails the build **As built:** `templates/topic-pack/` in forge-packs; the check has the gap named in §8. |
| M5.1 | `calculus`: derivative rules (`d`), Taylor, sum, antiderivative (`int` rules and strategy words), definite integral, numeric integral | `forge-packs: packs/calculus/*` | M5.0 | So | table vectors; derivative against central difference; antiderivative differentiates back; GK15 accuracy **As built:** §8.1; `definite-integral` and `numeric-integral` are separate ops. |
| M5.2 | `solving`: isolate, polynomial roots, numeric roots, small linear systems | `packs/solving/*` | M5.0 | So | every returned root checked by substitution; no silent wrong answers; side conditions per MD9 **As built:** §8.1. |
| M5.3 | `statistics`: descriptive, regression, distributions, intervals | `packs/statistics/*` | M5.0 | So | exact results over `rat`; distribution tables against standard published values **As built:** §8.1; special functions are FL, and the pack needs `math` only. |
| M5.4 | **Proof pack under third-party rules**: `finance` written as a single untrusted `user`-style unit with no manifest privileges (no primitive, kind, capability), using only public kernel words and returning a library value; run under `UNTRUSTED_LIMITS` | `packs/finance/*` (kept as a plain `.fth` file, plus the pack wrapper for first-party shipping) | M5.0 | So | the same source loads as an untrusted unit and as a pack; its vectors pass under `UNTRUSTED_LIMITS`; it composes with `calculus:lib` through `symlib:merge` in a test **As built:** one file, `vocab/finance.fth`; every vector gives the same answer as a pack and as an untrusted unit; §8.2. |
| M5.5 | `numtheory` | `packs/numtheory/*` | M5.0 | So | vectors against standard values **As built:** §8.1. |
| M5.6 | `constants` and `eqlib` data packs | `packs/constants/*`, `packs/eqlib/*` | M3.4, M4 | Ha | each value and equation has a source line; no HP tables **As built:** §8.1. |
| M5.7 | `fields` (GF(p), GF(p^n), elliptic curves) | `packs/fields/*` | M5.0 | So | group-law and field-axiom property tests **As built:** §8.1. |
| M5.8 | Guides, one per pack, and examples | `packs/*/guides/*`, `packs/*/examples/*` | M5.1 to M5.7 | Ha | the guide checks of PACKS.md §3.7 pass **As built:** one Guide in each of the eight packs. |
| M5.9 | Library pins: record the content hash of every shipped `symlib` and `unitlib` in a test | `forge-packs: test/library-hashes.test.ts` | M5.1 to M5.6 | Ha | a library change without an updated hash fails **As built:** each pack pins its own libraries in `test/library-hash.test.ts` (forge-packs has no test runner of its own, so there is no single file): `calculus:lib` and the private `calculus:_shapes`, `constants:lib`, `finance:lib`, and here `symlib:base`, `unitlib:base` and `unitlib:constants`. Each file says how to update a pin on purpose. |

M5.1 to M5.3 and M5.5 to M5.7 are disjoint and run in parallel. **Gate M5.** All topic packs enable in the pack manager and each load closure is correct; the proof pack passes untrusted; `npm run size` per pack is within budget. Passed on 2026-12-23.

### M6: UI

| WP | Deliverable | Owns | Depends on | Agent | Done when |
|---|---|---|---|---|---|
| M6.1 | `sym` viewer (2-D text) and copy/download | `packs/symbolic/src/page/*` | Gate M4 | So | hostile-input tests; layout in all four places of UI-TOOLKIT.md §1.1. **As built:** the viewer stayed in `src/kinds/sym/view.ts`; `algebra:show` and `algebra:to-text` (§9); `e2e/sym-view-packs.spec.ts` |
| M6.2 | `matrix` grid viewer | `packs/math/src/page/*` | Gate M2 | So | axe passes; keyboard navigation; large matrix is windowed. **As built:** nothing is windowed, because the cap of 4096 cells is under the 5,000 cells that the table viewer draws whole (UI-TOOLKIT.md §1.7). Also in `packs/math`: `calc:show-matrix` and `calc:matrix-text` (`vocab/calc.fth`) and the conversion in the manifest. |
| M6.3 | Parameter helpers: `ext{sym}`, `ext{matrix}`, `ext{qty}`, `ext{rat}`, `ext{cplx}` | `packs/*/src/page/helpers/*` | M6.1, M6.2 | So | live check through `fromText`; completion; the dependency-free parser rule holds. **As built (M6.3):** `ext{sym}` is in `packs/symbolic/src/ui/*` and `src/kinds/sym/shape.ts` (§9); `e2e/param-helper-sym-packs.spec.ts`. `ext{matrix}` also has a grid (`matrix-grid.ts`, UI-TOOLKIT.md §3.7), which the Input pane uses too |
| M6.4 | The "Math" options control, share link round trip, status bar notice | `apps/web/src/*` (options UI), `e2e` spec | M1.4 | So | an options pipeline shares and reopens identically; e2e and axe pass. **As built (M6.4a, the app):** `apps/web/src/{state/option-ops.ts,packs/option-view.ts,recipe/forge-pipeline-options.ts}`, `e2e/options-packs.spec.ts` |
| M6.5 | Optional, **not built**: plot viewer and a `plot` kind (canvas) | `packs/plot/*` (new first-party pack) | M5.1 | So | canvas under the production CSP; text alternative; no console message |
| M6.6 | Gate e2e `gate-m-math-packs.spec.ts` | `apps/web/e2e/gate-m-math-packs.spec.ts` | M6.1 to M6.4 | So | the pipeline of the gate runs in the browser. **As built:** the name ends in `packs.spec.ts` so that it runs against the build with the internal packs. The gate pipelines are: (A) a matrix with an exact inverse that has fractions, a register with no steps that holds the raw input, `calc:inverse`, `calc:multiply` with `b` from the register, `calc:show-matrix`, whose grid is the identity; (B) a `calculus` op with a typed `ext{sym}` limit holding a function completed from the list, then `algebra:show`; (C) `math.angle` and `math.mode`, set in the Math control, changing the result of pipelines through these features. The spec also covers the share link and JSON round trip, the eleven maths packs on at once, hostile links, axe and 375 px |

**Gate M6 (passed 2026-12-23, owner approved).** Criterion: E2E, axe and the CSP check pass under production headers. M6.1 to M6.4 and M6.6 are built; M6.5 (the optional plot viewer) is not built. `e2e/gate-m-math-packs.spec.ts` (12 tests) runs gate pipelines A, B and C of the M6.6 row under the production headers, with no CSP violation, console message or request to another origin, and axe in three themes and at 375 px. Decided on the way (owner, 2026-12-23): parameters that hold a matrix, a complex number, a quantity or an expression are typed `ext{kind}`, with typed text of at most 4,096 code points; a register reaches them as text through `recipe:as-param` (RECIPES.md R38), and raw bytes as a data input are still refused (`E_TYPE`), never read as text. The maths packs are still on channel `internal`.

### M7: close-out

| WP | Deliverable | Owns | Depends on | Agent | Done when |
|---|---|---|---|---|---|
| M7.1 | Throwaway independent cross-check (§11) | none retained | Gate M5 | So | every disagreement explained; script deleted; summary added to this document |
| M7.2 | Budgets and limits: each row of §10 tested in a Worker; size and start-up report; dispatch overhead remeasured | `packs/*/test/limits.test.ts` | Gate M5 | So | all rows pass; reports recorded |
| M7.3 | `npm run gate2:browser -w @forge/worker`; the built app served with the production headers by `node apps/web/scripts/serve-prod.mjs`; a run with all math packs enabled | none (checks) | M7.2, Gate M6 | So | no CSP violation, no console message, pipelines run |
| M7.4 | Fold-in and close-out docs: MATH.md becomes normative, SYMBOLIC.md marked superseded, decisions into PLAN.md §9, TOOLKIT.md updated, user guides | `docs/*` | M7.1 to M7.3 | Ha | the documents agree; broken-link check passes |

**Budgets and limits report (M7.2, 2026-12-24).** Every row of §10 has tests at the limit and one past it, in `packs/*/test/limits.test.ts` and the tests they name; hostile links also run in the browser's Worker (`apps/web/e2e/limits-packs.spec.ts`). Size, gzip: core and UI shell of the internal build 195.88 kB of 250. Packs, total of budget in kB: math 60.20 of 65, qty 50.21 of 57, symbolic 104.41 of 113, calculus 38.66 of 39, statistics 36.29 of 41, solving 46.51 of 48, numtheory 22.83 of 27, fields 29.62 of 36, constants 12.95 of 16, eqlib 24.20 of 29, finance 19.46 of 23. The next feature in calculus needs a larger budget or trimming. Start-up, internal build under the production headers on a local server, 21 cold loads each, medians: the catalogue is ready after 79 ms with no packs (463 operations) and after 119 ms with all eleven maths packs (595 operations); the first result of a shared link is there after 460 ms with no packs, and with the packs after 442 ms (a core op) and 443 ms (a maths op), so the packs do not delay a first run. Dispatch, the 10^6-step benchmark on plain numbers, 15 rounds of fresh processes in rotating order: a repeat of the same run differs by -0.22% (the noise; interquartile -0.59% to 0.26%); generic dispatch without packs costs 1.30% against the language before it (0.38% to 1.57%); all eleven packs cost a further 2.04% (1.74% to 3.26%). The method is new, so the figure is not comparable with the +0.75% of M1.2.

**Production check (M7.3, 2026-12-24).** The internal build ran under the production headers (CSP from `infra/site.tf`, COOP `same-origin`, COEP `require-corp`) with all eleven math packs on. The 1 249 test vectors of the 132 math ops that need no setup were opened as share links in Chromium: 682 results and 563 documented errors were compared automatically and were as expected. The other four are values shown by the matrix and expression viewers, checked by hand (`apps/web/e2e/gate-m-math-packs.spec.ts` also covers the two viewers). The three vectors that need a setup step were not part of this run; the unit tests cover them. There was no CSP violation, console message, failed request or request to another origin, and `gate2:browser` passes.

**Gate M7 (passed 2026-12-24, owner approved).** Criterion: the owner accepts the platform. The owner also decided MD12, MD16, MD17 and MD18 as built (§14).

---

## 13. SYMBOLIC.md: what stands

What stands from SYMBOLIC.md: the representation (§3.2), canonical form C1 as C1', the text grammar, the limits table (§6), the testing approach (§7) and most word lists, moved to the packs of §6 and §8. Per decision of SYMBOLIC.md §9:

| ID | Decision | Status here |
|---|---|---|
| S1 | Inspired by, not compatible with the HP 48 | **Stands** (restated at the top) |
| S2 | Two stages | **Superseded** (TOOLKIT §9.3): one stage on FL v0.3 plus the additions of §4 |
| S3 | Expression is `int`, `num` or `record` | **Superseded**: `ext{sym}` payload (§6.3) |
| S4 | Node shape and canonical form C1 | **Changed**: C1 stands as C1' (§6.3), nodes are payload fields and Value leaves |
| S5 | Generic arithmetic by shadowing | **Superseded** by generic dispatch (LANGUAGE-0.3.md §5; decided T37) |
| S6 | Value vocabularies internal in `INTERNAL_VOCABS`; ops in `algebra`/`units` | **Superseded**: the manifest's `vocabularies[].internal`; the unit ops are in `quantity` (name clash) |
| S7 | Hand-written TypeScript engine, exception to FL first | **Changed**: small TypeScript kernel (kinds, canonicalisation, matcher, numerics) plus FL words and data (TOOLKIT §9.2); open question Q1 carried as MD14 |
| S8 | Tick budget, async, `E_LIMIT_STEPS` | **Changed in mechanism**: `charge` (§4.3) replaces the private ticks and async yielding. (TOOLKIT §9.3 lists S8 as standing; the intent stands, the mechanism does not.) |
| S9 | No directory or global variable store; environments are records | **Stands** |
| S10 | Exact by default, `/` exact on ints, no global flags | **Changed**: exact by default stands; exact division is the word `rat:ratio` because plain ints never reach a method; no global flags stands, the vehicle is pipeline options (§4.4) |
| S11 | Exact complex numbers, principal branch | **Stands** (kind `cplx`; branch table, MD8) |
| S12 | Affine units only in `convert` | **Stands** |
| S13 | Rewrite rules, wildcards, closed predicates, caps | **Stands**; extended by libraries (§7) |
| S14 | Angles are radians | **Changed**: radians by default; `math.angle` option and angle units (Q4 answered) |
| S15 | One registered `ext` tag | **Done**: implemented as LANGUAGE-0.3.md §4 with a process-wide registry |
| S16 | Generic words as method tables, or `any` with handlers | **Superseded**: LANGUAGE-0.3.md §5 chose a third design (kind methods, closed list); built in M1.2 |
| S17 | Tagged string literal | **Done** in the language (X4); the `symbolic` pack registers `sym"…"` (M4.1) |
| S18 | `rat`/`cplx` are ext types; modes are pipeline options | **Changed**: kinds in the `math` pack, not `@forge/ops`; options are pipeline v1.4 (M1.4) |
| S19 | `PrimitiveContext.charge` | **Specified** (LANGUAGE-0.3.md §11), implemented in M1.1 |
| S20 | Named, tightened limits; iterative walkers | **Stands** (§10) |
| S21 | Output is text; 2-D layout is text; no MathML | **Stands** (MD17) |

**Open questions of SYMBOLIC.md §9:** Q1 (own CAS or npm) carried as MD14. Q2 (MathML) closed by S21, reopenable (MD17). Q3 (is B2 needed) answered: yes, T37. Q4 (angle) answered (S14 row). Q5 (branch cuts) carried as MD8. Q6 (matrices) carried as MD7. Q7 (property-test library) carried to M2.0 and M4.0. Q8 (`E_UNITS`) decided as MD15 (a new code). Q9 (exact `/`) answered (§5.5). Q10 (how much integration) becomes the scope of M5.1. Q11 (conditions on solutions) carried as MD9.

---

## 14. Decisions and open questions

MD1 to MD6 were decided at Gate M0 on 2026-12-21: the owner accepted each as recommended (marked under each heading; the options and reasoning are kept as the record). MD7 and MD8 were decided at Gate M2 on 2026-12-21, and MD19 (the angle unit of results) was added and decided then. MD11, MD13 and MD15 were decided by the owner on 2026-12-21 (work package M1.6), and MD14 on 2026-12-22. MD9 and MD10 were decided by the owner on 2026-12-22 (work package M5.2). MD12, MD16, MD17 and MD18 were decided at Gate M7 on 2026-12-24, as built (§12).

### MD1. Resume symbolic and math now, superseding T56

**Decided (owner, 2026-12-21): as recommended.**

T56 (2026-11-24) deferred symbolic math until after Relix. Relix has since been built (PACKS.md status; TOOLKIT §13.6 Gate T4 note).

- **A. Resume now (recommended).** Supersede T56 for the symbolic pack and SP5; keep T56's deferral of the media and code packs. The prerequisites (the `ext` tag, the registry, tagged literals, packs) exist. M1 is the only change to frozen contracts, and its three parts (dispatch, `charge`, re-entry) are also what the table and relation words of TOOLKIT §6.4 want.
- B. Resume only M1 (the language work) and defer the packs. Keeps the language ready; produces no user-visible capability.
- C. Keep deferring.

### MD2. Three kernel packs or one

**Decided (owner, 2026-12-21): as recommended.**

- **A. Three: `math`, `qty`, `symbolic` (recommended).** Independent cost and use (§3.1), parallel M3 and M4, smaller budgets, the kind tower mirrored by the dependency graph.
- B. One `symbolic` pack owning all five kinds, as PACKS.md §1.4 plans today. One manifest and one enable switch; a user of matrices pays for the CAS; no parallelism between M3 and M4; the pack becomes the largest first-party pack.
- C. Two: `math` (with `qty`) and `symbolic`. Compromise if the owner wants fewer switches; `qty` then needs `math`'s release cadence.

### MD3. The kind order

**Decided (owner, 2026-12-21): as recommended.**

- **A. `rat < cplx < qty < sym < matrix`, ranks 10 to 50, with `dec` reserved at 5 (recommended).** Containment drives it (§5.2): each kind holds only lower kinds, `matrix` holds any scalar.
- B. `rat < cplx < matrix < qty < sym`: matrices of symbols become `sym` of matrices. Rejected in this draft: a `sym` would have to hold a `matrix` leaf and every matrix operation would exist twice.
- C. `rat < qty < cplx < sym < matrix`: a complex quantity is a `cplx` of quantities. Makes impedance natural but forces `cplx` to hold `qty` and every `cplx` method to handle units; MD13 reaches the same use more cheaply.

### MD4. Rule sets as explicit values, or manifest contributions

**Decided (owner, 2026-12-21): as recommended.**

- **A. Explicit values (recommended).** `symlib` and `unitlib` values, merged in FL (§7). Deterministic, pipeline-local, compatible with PACKS.md §5.1's fragment invariant and with third-party FL-only packs.
- B. Manifest contributions (a pack lists rule files that the kernel merges when the pack is enabled). Words like `simplify` improve automatically, as the HP 48 libraries did, but behaviour depends on the enabled set, breaking the fragment invariant and shared pipelines; and third parties could not use it (no manifest).
- C. Both: explicit by default, plus an ambient "all enabled libraries" word that is excluded from pipelines. Adds a hidden-state path to the platform; not recommended.

### MD5. Third-party packs stay FL-only; a topic that needs a new kind is first-party

**Decided (owner, 2026-12-21): as recommended.**

- **A. Yes (recommended).** Matches TOOLKIT §5.3.1 and PACKS.md §1.2. A topic pack owning no kind and no primitive is checkable by a build rule (M5.0). Topics that need a kind (polynomials as a kind, finite-field elements, graphs) are first-party, take a rank in the tower (a gap in §5.2) and need a MATH.md amendment.
- B. Allow a registered third-party pack with kinds. Contradicts T7 and the CSP model (same-origin code only).
- C. Allow third parties to define *data-only* kinds (a record schema with a text form) that the VM treats as `ext` without TypeScript. Adds a new kind-definition language; not proposed.

### MD6. Arbitrary-precision decimal kind `dec`

**Decided (owner, 2026-12-21): as recommended.**

- **A. Defer; reserve the name and rank 5 (recommended).** `rat` is exact for every decimal, and core already has the `decimal` and `arith` text operations (exact decimal text arithmetic, rounding to a number of places). A `dec` kind would add rounding modes and fixed-point output, which only the `finance` pack is likely to want.
- B. Plan it now as a fourth kind of `math`, below `rat` (it lifts exactly into `rat`), with a digit cap and rounding modes.
- C. Never.

### MD7. Vectors: a separate kind, one-column matrices, or a flag

**Decided (owner, 2026-12-21): C, one kind `matrix` with a `vector` flag, always one row**; a column of numbers is an n by 1 matrix (§6.1).

- A. A `vec` kind. Clean for dot and cross products; doubles the method table and the viewer.
- B. A vector is an n by 1 matrix. Simple; the printed form and `*` ambiguity hurt (a row times a column is a 1 by 1 matrix, not a scalar).
- **C. One kind `matrix` with a `vector` flag (recommended).** One method set and one viewer; `*` stays the matrix product; `matrix:dot` is the inner product; the flag chooses the text form `[1 2 3]` and which words accept it.

### MD8. Branch cuts and signed zero

**Decided (owner, 2026-12-21): accepted as built in M2.2**: C99 Annex G / Kahan principal branches (the table is in `packs/math/README.md`); a result whose imaginary part is an exact 0 or a float `+0.0` demotes to a real number, `-0.0` is kept as a cut-side marker, and an exact value on a cut takes the upper or right side (§5.4).

Principal values for `sqrt`, `ln`, `pow`, `asin`, `acos`, `atan` and the hyperbolic functions need an explicit table. **Proposed:** continuity as in ISO C99 Annex G for `num` parts (signed zero distinguishes the two sides), continuity from above (counter-clockwise) for exact parts, one vector per cut. The owner reviewed the table at Gate M2.

### MD9. Side conditions on solutions

**Decided (owner, 2026-12-22): a solution carries its conditions (as recommended).** A solution is a record `{ value, conditions }`; `conditions` is a possibly empty list of `sym` predicates (for example a nonzero divisor); the text op prints them after the solution; nothing is dropped silently. The `sym` grammar has no "not equal" or "in range" operator, so a predicate is written as a call node that no evaluator applies (`neq(a,0)`, `principal_sqrt(r)`), which needs no kernel change.

**As applied in M5.** `solving` returns each solution with its conditions and prints them after `if` (`x = b*a^-1  if a != 0`); `eqlib:solve` adds the conditions under which the equation holds.

`isolate` and the solvers divide by expressions and invert functions (`t = (v - u)/a` needs `a` not equal to 0; `x = ±sqrt(y)` over the reals needs `y` at least 0). The proposal as decided: a solution list entry is a record `{ value, conditions }` where `conditions` is a (possibly empty) list of `sym` predicates, and the text op prints them after the solution; nothing is dropped silently ("never a silent wrong answer", SYMBOLIC.md §1). Carried from SYMBOLIC.md Q11.

### MD10. Exact mode when there is no exact result

**Decided (owner, 2026-12-22): A (as recommended).** In `math.mode` `exact` a result with no exact form is `E_RANGE` with a hint to use `approx`; in `approx` it is a `num`. Never silently inexact.

**As applied in M5.** `calculus`, `solving`, `statistics` and `finance` refuse with `E_RANGE` and a hint in exact mode and give a decimal in `approx`. `finance` keeps the policy in one word (`_inexact`) and marks its decimals with `~`. Ops that are numeric by purpose give decimals in either mode (`solving:roots` and `root`, `statistics:curve-fit` and `curve-predict`, `calculus:numeric-integral`, `eqlib:evaluate`, the display in `constants`).

- **A. `E_RANGE` with a hint, in `exact` mode; `num` in `approx` (recommended).** Never silently inexact (§5.5).
- B. Return `num` and record the implicit conversion in the run's coercions. Convenient; hides loss of exactness.
- C. Auto-lift to `sym` if the `symbolic` pack is enabled. Dependence on the enabled set; breaks the invariant of PACKS.md §5.1.

### MD11. Where the packs live

**Decided (owner, 2026-12-21): kernels here, topics in forge-packs (as recommended).** The kernel packs (`math`, `qty`, `symbolic`) live in this repository's `packs/`; topic packs live in `DarkCollective/forge-packs` with the existing eight.

Kernel packs in this repository's `packs/` (they move with `packages/lang`); topic packs in `DarkCollective/forge-packs` (PQ16). Alternative: everything in `forge-packs`. Needed the owner's confirmation because PLAN.md §9 item 22 names only the eight existing packs.

### MD12. FL-level mode setting

**Decided (owner, 2026-12-24): no FL-level mode setting.** Options come from the pipeline or the UI; FL can read them but not set them.

**Proposed:** none in v1 (§4.4). Options come from the pipeline or the UI. A scoped word `with-options ( quot opts -- )` is possible later, but it would make a word's meaning depend on a dynamic scope. Alternative: add it now. The owner chooses.

As built: there is no FL-level mode word. FL can read the options (`math:mode`, `math:angle`, `math:complex?`) but cannot set them; they come from the pipeline or the UI.

### MD13. Complex quantities

**Decided (owner, 2026-12-21): allow now.** A `qty` value may be `int`, `num`, `rat` or `cplx` (impedance `(3+4i)[ohm]`). Every `qty` method handles `cplx` values by going through `ctx.generic`; `cplx` still declines when a higher-ranked operand is present, and `qty` lifts a `cplx` operand to a dimensionless quantity whose value is that `cplx` (T5). An affine unit with a `cplx` value, and the order of complex quantities, are `E_TYPE`.

`qty` held `int`, `num` or `rat`. Impedance and phasors want `(3+4i)[ohm]`. Proposed: not in v1; the order allows adding it later by letting `qty` hold `cplx` (`cplx < qty`), with no change to the other packs. Alternative: allow now (every `qty` method handles `cplx` values).

### MD14. Hand-written kernel or an npm library

**Decided (owner, 2026-12-22): hand-written kernel (as recommended).** The `symbolic` kernel (canonical form, parser, printer, matcher, numerics) is TypeScript in the pack, with no computer-algebra npm library; the large rule sets are `symlib` data (§7). Reconsidered only if M4.1 to M4.4 cost much more than planned.

SYMBOLIC.md Q1, with its 2026-12-08 correction: npm dependencies are allowed in packs (PACKS.md §1.2), so the dependency policy no longer decides it. **Proposed:** hand-written TypeScript kernel (the kernel is now small: canonical form, matcher, numerics; the large rule bodies are data), reconsidered if M4.1 to M4.4 cost more than planned. The bundle budget, the CSP (no `eval` or `new Function`) and output control stay the criteria.

### MD15. A dedicated error code for dimension mismatch

**Decided (owner, 2026-12-21): a new code, `E_UNITS`.** A dimension mismatch between quantities (`2[m] 3[s] +`) raises `E_UNITS` with `detail.dimension` (the two dimensions); it is catchable like `E_TYPE`. Added to `packages/lang` by work package M1.6 (LANGUAGE-0.3.md §15.1). A matrix shape mismatch stays `E_RANGE` with `detail.shape`.

`E_UNITS`, or `E_TYPE` with `detail.dimension` (proposed: no new code, as SYMBOLIC.md Q8). A new code is a language change and would be added in M1 if wanted.

### MD16. Pack verbs: a `verbs` table, or core words

**Decided (owner, 2026-12-24): an `ExtKind.verbs` table and `ctx.verb`.** No math word is added to the language.

**Proposed:** an `ExtKind.verbs` table and `ctx.verb` (§4.2), so the language gains no math word. Alternative: extend the closed list of LANGUAGE-0.3.md §5.2 with `>num`, `re`, `im`, `conj`, `exact?`. Simpler for users (they are core words); costs a language change, new word hashes and a catalogue version bump.

As built: an `ExtKind.verbs` table and `ctx.verb` (§4.2); no math word was added to the language.

### MD17. MathML and plots

**Decided (owner, 2026-12-24): no MathML and no plot viewer.** M6.5 is not built; expressions are drawn as text.

MathML stays out of v1 (S21). A canvas plot viewer is proposed as optional work (M6.5), in its own pack. The owner decides whether either is wanted at all.

As built: there is no MathML and no plot viewer (M6.5 is not built); expressions are drawn as text (§9).

### MD18. Which options exist in v1

**Decided (owner, 2026-12-24): three options, `math.mode`, `math.angle` and `math.complex`, and no others.**

Three (`math.mode`, `math.angle`, `math.complex`). Not proposed: a display precision or a number-format option (output format is a viewer concern), a "results as symbolic" mode (the explicit `>sym` word does it). The owner may add or remove.

As built: these three options exist, declared in the `math` pack's manifest, and no others.

### MD19. The angle unit of results (added at Gate M2)

**Gradians (2026-12-31).** `grad` is a third value of the option. It follows every rule of `deg`, with 200 for 180: the known angles are exact (100/3 gradians are 30 degrees), and an argument written with pi stays in radians.

**Decided (owner, 2026-12-21): degrees in `deg` mode.** `math.angle` governs the real angles a math function reads and returns. In `deg` mode `asin`, `acos`, `atan`, `atan2` (on a `rat` operand) and `math:arg` return degrees, exact where the angle is a whole number of degrees at an exactly known operand, else `E_RANGE` (exact mode) or the `num` `radians * 180 / pi` (approx). Complex results stay in radians. Plain-number core words are unchanged (§4.4). The alternative was radians always (only the angles a function reads converted), the behaviour of M2.1 to M2.5 before this decision.

---

## 15. Changes needed in other documents

Each was to be done by the work package named, after Gate M0. The last column says where it stands.

| Document | Change | WP | Status |
|---|---|---|---|
| SYMBOLIC.md | Status line: superseded by MATH.md (after approval) | M0 (draft text), M7.4 | done |
| TOOLKIT.md | §9.3: a one-line pointer to MATH.md; T56 note when MD1 is decided | M0, M1.5 | done |
| LANGUAGE-0.3.md | §4.2 reserved names; §5.3 re-entry, verbs and `rank`; §11 unchanged; new cases from C595 | M1.3, M1.5 | done (§4.2, §5.3, cases C595 to C611) |
| LANGUAGE.md | the fold-in of v0.3 (L14) as already planned | outside this plan | not part of this plan |
| RECIPES.md | Appendix D "Changes in v1.4"; §3 options; issue codes | M1.4 | done, as Appendix E (Appendix D was already in use) |
| PACKS.md | §1.4: three packs, reserved names; §2.2 manifest `options` and `kinds[].tag`; §4.4 tag scan; §2.4 topic-pack profile check | M1.4, M1.5, M5.0 | done |
| UI-TOOLKIT.md | §1.9: viewers for `sym` and `matrix`; §3: helpers; options control | M6 | done (§1.9, §3) |
| UI.md | Math options control in the settings description; no CSP change (canvas needs none) | M6.4 | done (§1.7: a button per pack with options) |
| PLAN.md | §9: the decisions of §14 once decided | M7.4 | done (§9 items 24 to 31) |
| OPS-CANDIDATES.md | a "Math" section listing the topic packs | M7.4 | done ("Math") |
