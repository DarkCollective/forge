/*
 * Copyright 2026 Darkcollective, LLC
 *
 * Licensed under the Apache License, Version 2.0 (the "License");
 * you may not use this file except in compliance with the License.
 * You may obtain a copy of the License at
 *
 *     http://www.apache.org/licenses/LICENSE-2.0
 *
 * Unless required by applicable law or agreed to in writing, software
 * distributed under the License is distributed on an "AS IS" BASIS,
 * WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
 * See the License for the specific language governing permissions and
 * limitations under the License.
 */

/*
 * Recipe type contracts, Phase 2. See docs/RECIPES.md (the spec) for the meaning of everything here.
 *
 * This file declares TYPES ONLY, plus constants. It contains no implementation logic. Each future
 * module imports its contracts from here.
 *
 * Module map (file in packages/recipe/src -> RECIPES.md section -> work package):
 *   limits.ts, pointer.ts        3.8, 3.7  limits and JSON pointer helpers          WP 2.2
 *   encoding.ts                  3.4       {value, enc} <-> bytes, normal forms     WP 2.2
 *   normalise.ts                 3.6       normalise, resolve, canonical            WP 2.2
 *   validate.ts                  3.7       validateRecipe (structure + catalogue)   WP 2.2
 *   literals.ts                  5.2       FL literal rendering of every param type WP 2.2
 *   compile.ts, stepmap.ts       5         compileRecipe, resolveStepIps            WP 2.2
 *   text.ts                      6         parseRecipeText                          WP 2.3
 *   share.ts                     7         encodeShare, decodeShare                 WP 2.3
 *   recipe.schema.json           3.9       the JSON Schema                          WP 2.2
 */
import type { Breakpoint, EncodingName, ParamSpec, ParamType, SourcePos } from "@forge/lang";

// ---------------------------------------------------------------------------------------------
// Constants (RECIPES.md sections 3.1, 3.8, 5.1, 7.1)
// ---------------------------------------------------------------------------------------------

/** Value of `Recipe.forge`. */
export const RECIPE_FORMAT_VERSION = 1 as const;

/** Value of the `v` key of a share fragment. */
export const SHARE_FORMAT_VERSION = 1 as const;

export const STEP_KINDS = [
  "op",
  "fork",
  "subsection",
  "if",
  "repeat",
  "comment",
  "register",
  "return",
] as const;
export type StepKind = (typeof STEP_KINDS)[number];

/** Limits applied by `validateRecipe` to every recipe, whatever its source. */
export const RECIPE_LIMITS = Object.freeze({
  /** Steps in the whole tree, children included. */
  maxSteps: 500,
  /** Nesting depth of container steps; the root `steps` list is depth 1. */
  maxDepth: 8,
  /** UTF-8 size of the recipe's JSON text. */
  maxJsonBytes: 262_144,
  /** Raw JSON nesting depth accepted before any recursive check runs. */
  maxJsonDepth: 64,
  maxParamsPerStep: 32,
  maxNameChars: 120,
  maxDescriptionChars: 2000,
  maxNoteChars: 500,
  maxCommentChars: 2000,
  /** Hard cap of `repeat.times` and `repeat.max`. */
  maxRepeat: 1000,
  /** `repeat.max` when `until: "stable"` omits it. */
  defaultRepeatCap: 100,
  /** Regex source length, equal to `DEFAULT_LIMITS.maxRegexLength`. */
  maxRegexChars: 1024,
  /** `register` steps in the whole tree, enabled or not (RECIPES-1.1.md section 2.8). */
  maxRegisters: 64,
  /** Characters of a register name; the name pattern expresses it. */
  maxRegisterNameChars: 32,
  /** Code points of an `ext` parameter's text (RECIPES-1.2.md section 3.2); the content is the bake's to check. */
  maxExtChars: 4096,
  /** Entries of `options` (section 3.1, v1.4). */
  maxOptions: 32,
  /** Characters of an option key, `<pack-id>.<name>`. */
  maxOptionKeyChars: 64,
  /** Characters of a text option value. */
  maxOptionValueChars: 64,
});

/** An option key: `<pack-id>.<name>`, both lower-kebab (RECIPES.md section 3.1, v1.4). */
export const OPTION_KEY_RE = /^[a-z][a-z0-9]*(-[a-z0-9]+)*\.[a-z][a-z0-9]*(-[a-z0-9]+)*$/;

/** The value of a pipeline option: a scalar (v1.4). A declared option is a `choice` (text) or a `toggle` (boolean). */
export type OptionValue = string | number | boolean;

/** Limits applied by the share codec to untrusted fragments. */
export const SHARE_LIMITS = Object.freeze({
  /** Length of the fragment text, without the leading `#`. */
  maxFragmentChars: 65_536,
  /** Size of the inflated recipe JSON. */
  maxRecipeBytes: RECIPE_LIMITS.maxJsonBytes,
  /** Size of the inflated input. */
  maxInputBytes: 1_048_576,
  /** Number of `key=value` pairs. */
  maxPairs: 8,
  /** Number of other tabs in the tab bundle (RECIPES-1.2.md section 11.2). */
  maxTabs: 16,
  /** Size of the inflated tab bundle. */
  maxTabsBytes: 1_048_576,
  /** Length of a tab name, in code points (480 bytes in the bundle). */
  maxTabNameChars: 120,
  /** Number of variables that a link carries (Appendix F.7). */
  maxVariables: 64,
  /** Size of the inflated variables. */
  maxVariablesBytes: 262_144,
});

/** The four slot names of an op step (RECIPES-1.2.md section 4.1), in document order. */
export const SLOT_NAMES = ["left", "right", "base", "step"] as const;
export type SlotName = (typeof SLOT_NAMES)[number];

/** The values `OpStep.pipe` may take: the slots the data from above can feed (`"step"` does not exist). */
export type SlotPipe = "left" | "right" | "base";

/** One family of slots (RECIPES-1.2.md section 4.5): which slots an op has and which of them the data above may feed. */
export interface SlotFamily {
  /** The two slots, in document order. */
  readonly slots: readonly [SlotName, SlotName];
  /** The slots that `pipe` may name. */
  readonly pipeable: readonly SlotPipe[];
  /** The slot that is the op's data input. */
  readonly data: SlotName;
}

/**
 * The slot families, keyed by the name of the slot parameter (`CatalogueOpView.slot`): `right` makes a binary op,
 * `step` a base-and-step op (RECIPES-1.2.md section 4.5).
 */
export const SLOT_FAMILIES: Readonly<Record<"right" | "step", SlotFamily>> = Object.freeze({
  right: Object.freeze({
    slots: Object.freeze(["left", "right"] as const),
    pipeable: Object.freeze(["left", "right"] as const),
    data: "left",
  }),
  step: Object.freeze({
    slots: Object.freeze(["base", "step"] as const),
    pipeable: Object.freeze(["base"] as const),
    data: "base",
  }),
});

/** The op that reads the accumulator inside a `step` lane (RECIPES-1.2.md section 5.2). Used by name. */
export const RECUR_OP = "relix:recur";

/** The ops that read an input tab by name (RECIPES-1.2.md section 7.1). Used by name. */
export const NAMED_INPUT_OPS: readonly string[] = Object.freeze(["input:tab", "relix:input"]);

/** The parameter of `NAMED_INPUT_OPS` that holds the tab name. */
export const NAMED_INPUT_PARAM = "tab";

/** The op that reads a kept variable (format 1.5). Used by name. */
export const RECALL_OP = "var:recall";

/** The parameter of `RECALL_OP` that holds the name. */
export const RECALL_PARAM = "name";

/** The words that a compiled recipe stores and reads kept variables with. */
export const STORE_WORD = "var:sto";
export const READ_WORD = "var:rcl";

/** The word that gives a value beforehand to a word that asks for it while it runs (UI.md section 5.7). */
export const ANSWER_WORD = "ask:as";

/** The vocabulary that holds the words compiled recipes call (FL: `recipe:section` and so on). */
export const RECIPE_VOCAB = "recipe";

/** Default name of the word a recipe compiles to. */
export const DEFAULT_RECIPE_WORD = "main";

/** The internal vocabulary the baker loads the compiled word into, so user words can never collide with it. */
export const DEFAULT_RECIPE_VOCAB = "bake";

// ---------------------------------------------------------------------------------------------
// Recipe JSON v1 (RECIPES.md section 3)
// ---------------------------------------------------------------------------------------------

/** A value with an explicit text encoding. */
export interface Encoded {
  readonly value: string;
  readonly enc: EncodingName;
}

/**
 * A reference to a register, `{ "ref": name }` (RECIPES-1.1.md section 2.4). Since format 1.3 it may carry a
 * `path` (RECIPES.md section 3.4.1): the part of the register's value at that path, in the grammar of `value:get`.
 * An empty path is never written.
 */
export interface RegisterRef {
  readonly ref: string;
  readonly path?: string;
}

/**
 * A reference to a kept variable, `{ "var": name }` (format 1.5, RECIPES.md section 3.4.2): the value it has when the step
 * runs, what this pipeline stored before included. `path` is that of a register reference.
 */
export interface VariableRef {
  readonly var: string;
  readonly path?: string;
}

/** The JSON value of a parameter (RECIPES.md section 3.4; a reference is RECIPES-1.1.md section 2.4). */
export type ParamValue = number | string | boolean | Encoded | RegisterRef | VariableRef;

export type ParamValues = Readonly<Record<string, ParamValue>>;

/** Fields every step except `comment` may carry. */
export interface StepCommon {
  readonly disabled?: boolean;
  readonly breakpoint?: boolean;
  readonly note?: string;
}

/** A slot: a lane, as a `fork`'s `steps` is (RECIPES-1.2.md section 4.2). Closed, so it can grow fields later. */
export interface SlotLane {
  readonly steps: readonly Step[];
}

export interface OpStep extends StepCommon {
  readonly kind: "op";
  /** Canonical qualified name, `vocab:word`. */
  readonly op: string;
  readonly params?: ParamValues;
  /** The op's `hash` when the recipe was pinned. */
  readonly hash?: string;
  /**
   * The slot that the data above feeds; that slot is absent (RECIPES-1.2.md section 4.2). The four slot fields
   * follow: the slots of the op's family that `pipe` does not name each hold a lane.
   */
  readonly pipe?: SlotPipe;
  readonly left?: SlotLane;
  readonly right?: SlotLane;
  readonly base?: SlotLane;
  readonly step?: SlotLane;
}

export interface ForkStep extends StepCommon {
  readonly kind: "fork";
  readonly split: Encoded;
  readonly join: Encoded;
  readonly steps: readonly Step[];
}

/** How a regex sees the bytes of the data. */
export type SectionEncoding = "utf8" | "latin1";

export interface SubsectionStep extends StepCommon {
  readonly kind: "subsection";
  readonly pattern: string;
  /** Any of `i`, `m`, `s`; default none. */
  readonly flags?: string;
  readonly encoding?: SectionEncoding;
  readonly steps: readonly Step[];
}

export interface RegexTest {
  readonly kind: "regex";
  readonly pattern: string;
  readonly flags?: string;
  readonly encoding?: SectionEncoding;
}

/** A predicate op: an op whose single output is `bool`. */
export interface OpTest {
  readonly kind: "op";
  readonly op: string;
  readonly params?: ParamValues;
  readonly hash?: string;
}

export type IfTest = RegexTest | OpTest;

export interface IfStep extends StepCommon {
  readonly kind: "if";
  readonly test: IfTest;
  readonly then: readonly Step[];
  readonly else?: readonly Step[];
}

/** Exactly one of `times` or `until` is present; `max` goes with `until`. */
export interface RepeatStep extends StepCommon {
  readonly kind: "repeat";
  readonly times?: number;
  readonly until?: "stable";
  readonly max?: number;
  readonly steps: readonly Step[];
}

export interface CommentStep {
  readonly kind: "comment";
  readonly text: string;
}

/**
 * Runs its children on a copy of the data and binds the value they leave to `name`; the data is unchanged
 * (RECIPES-1.1.md section 2.2).
 */
export interface RegisterStep extends StepCommon {
  readonly kind: "register";
  /** Matches `REGISTER_NAME_RE`. */
  readonly name: string;
  /**
   * Format 1.5: the value is stored as a kept variable (UI.md section 5.6) in place of a register of the run. It binds
   * nothing: a later step reads it with a `VariableRef`.
   */
  readonly keep?: true;
  readonly steps: readonly Step[];
}

/** Ends the whole recipe with the current data (RECIPES-1.1.md section 3.1). */
export interface ReturnStep extends StepCommon {
  readonly kind: "return";
}

export type Step =
  | OpStep
  | ForkStep
  | SubsectionStep
  | IfStep
  | RepeatStep
  | CommentStep
  | RegisterStep
  | ReturnStep;

export interface Recipe {
  readonly forge: typeof RECIPE_FORMAT_VERSION;
  readonly name?: string;
  readonly description?: string;
  /** `Catalogue.version` of the catalogue the recipe was created with. */
  readonly catalogue?: string;
  /**
   * Pipeline options (v1.4, MATH.md section 4.4): `<pack-id>.<name>` to a scalar. Absent when empty; an option equal to
   * its default is left out of the canonical form.
   */
  readonly options?: Readonly<Record<string, OptionValue>>;
  readonly steps: readonly Step[];
}

// ---------------------------------------------------------------------------------------------
// The catalogue as the recipe package sees it (RECIPES.md section 2.3)
// ---------------------------------------------------------------------------------------------

/**
 * The fields of a catalogue op that this package reads. `@forge/ops`' `CatalogueOp` is assignable to
 * it; the package does not depend on `@forge/ops`.
 */
export interface CatalogueOpView {
  readonly qname: string;
  readonly aliases: readonly string[];
  /** Type of the data input. */
  readonly input: ParamType;
  /** Type of the single output. */
  readonly output: ParamType;
  readonly params: readonly ParamSpec[];
  readonly hash: string;
  /**
   * Earlier hashes that still count for a pin, newest first (RECIPES-1.2.md section 9.2). A pin equal to `hash` or to
   * one of these is no mismatch. Absent when the op has none.
   */
  readonly previousHashes?: readonly string[];
  /** See `CatalogueOp.needsHardKill` in `@forge/ops`. */
  readonly needsHardKill: boolean;
  /**
   * The name of the slot parameter, `"right"` or `"step"`, when the op is a slot op (RECIPES-1.2.md section 4.5).
   * The slot parameter is never in a step's `params`: its value is the lane.
   */
  readonly slot?: string;
  /** The kind of an `ext{kind}` data input; absent for every other type (RECIPES-1.2.md section 6.9). */
  readonly inputKind?: string;
  /** The kind of an `ext{kind}` output; absent for every other type. */
  readonly outputKind?: string;
}

/**
 * One implicit conversion between kinds (RECIPES-1.2.md section 6.9), declared by a pack. `@forge/ops`'
 * `CatalogueConversion` is assignable to it. The package compares the names as strings and knows nothing else.
 */
export interface CatalogueConversionView {
  /** An ext kind name, or a tag. */
  readonly from: string;
  readonly to: string;
  /** The qualified name of the word that converts. */
  readonly op: string;
  /** Also apply it to the value that the recipe ends with. */
  readonly atEnd?: true;
}

export interface CatalogueView {
  readonly version: string;
  readonly ops: readonly CatalogueOpView[];
  /** The conversions that the compiler inserts (RECIPES-1.2.md section 6.9); absent or empty when there are none. */
  readonly conversions?: readonly CatalogueConversionView[];
  /**
   * The options that the enabled packs declare (v1.4); absent or empty when there are none. The page builds it from the
   * manifests (`options` of each enabled pack): the validator checks `options` against it, and the canonical form leaves
   * out an option that equals its default.
   */
  readonly options?: readonly CatalogueOptionView[];
}

/** A pack option as the recipe package sees it (the manifest's `options` entry, PACKS.md section 2.2). */
export interface CatalogueOptionView {
  /** `<pack-id>.<name>`. */
  readonly key: string;
  readonly pack?: string;
  readonly type: "choice" | "toggle";
  /** The values of a `choice`. */
  readonly choices?: readonly string[];
  /** A text for a `choice`, a boolean for a `toggle`. */
  readonly default: string | boolean;
}

// ---------------------------------------------------------------------------------------------
// Issues (RECIPES.md section 3.7)
// ---------------------------------------------------------------------------------------------

export const RECIPE_ISSUE_CODES = [
  // structure (these mirror recipe.schema.json)
  "type",
  "required",
  "unknown-field",
  "bad-version",
  "bad-kind",
  "bad-value",
  "exclusive",
  "limit",
  // catalogue and parameters
  "unknown-op",
  "not-predicate",
  "unknown-param",
  "missing-param",
  "bad-param",
  "bad-encoding",
  "bad-regex",
  // warnings (errors under the strict pin policy)
  "hash-mismatch",
  "alias-used",
  "catalogue-mismatch",
  // warning from the share codec
  "secret-in-url",
  // registers and return (RECIPES-1.1.md section 4.3)
  "unknown-register",
  "duplicate-register",
  "bad-position",
  // warning
  "unreachable-step",
  // slots (RECIPES-1.2.md section 5.2)
  "bad-slot",
  "missing-slot",
  // warning
  "unused-pipe",
  // packs (RECIPES-1.2.md section 8.2)
  "pack-not-enabled",
  // options (v1.4)
  "unknown-option",
  "bad-option",
] as const;

export type RecipeIssueCode = (typeof RECIPE_ISSUE_CODES)[number];

export type IssueSeverity = "error" | "warning";

export interface RecipeIssue {
  readonly code: RecipeIssueCode;
  readonly severity: IssueSeverity;
  /** RFC 6901 JSON pointer into the recipe; `""` is the root. Points at where the offending value is or would be. */
  readonly path: string;
  readonly message: string;
  /** Code-specific fields (RECIPES.md section 3.7), JSON-safe. */
  readonly detail?: Readonly<Record<string, unknown>>;
}

/** How a mismatch between a step's `hash` pin and the catalogue is treated. */
export type PinPolicy = "ignore" | "warn" | "strict";

/**
 * What the validator needs to know about packs (RECIPES-1.2.md section 8.2). The page builds it from the build's
 * manifests and the enabled set.
 */
export interface PackIndex {
  /** Vocabulary name -> id of the pack that owns it, for every pack this build knows. */
  readonly vocabs: ReadonlyMap<string, string>;
  /** Option key -> id of the pack that declares it, for every pack this build knows (v1.4). Absent: none. */
  readonly options?: ReadonlyMap<string, string>;
  /** The declarations behind `options`, for every known pack, each with its `pack` (v1.4). The page filters them by `enabled`. */
  readonly optionDecls?: readonly CatalogueOptionView[];
  /** Tagged-literal tag -> id of the pack whose kind has it, for every pack this build knows (`kinds[].tag`, PACKS.md section 4.4). */
  readonly tags?: ReadonlyMap<string, string>;
  /** Ids of the packs whose vocabularies are in the catalogue being used. */
  readonly enabled: ReadonlySet<string>;
}

/** One pack that a recipe's ops belong to (`packsUsed`). */
export interface PackUse {
  readonly pack: string;
  /** The vocabularies of the pack that the recipe uses, in order of first use. */
  readonly vocabs: readonly string[];
  /** JSON pointers of the steps (or `<step>/test` for an `if` test) whose op is in the pack, in document order. */
  readonly paths: readonly string[];
  readonly enabled: boolean;
}

export interface ValidateOptions {
  /** Default `"warn"`. */
  readonly pins?: PinPolicy;
  /** With it, an op of a known pack that is off is `pack-not-enabled` rather than `unknown-op` (section 8.2). */
  readonly packs?: PackIndex;
}

export type ValidationResult =
  | { readonly ok: true; readonly recipe: Recipe; readonly issues: readonly RecipeIssue[] }
  | { readonly ok: false; readonly issues: readonly RecipeIssue[] };

// ---------------------------------------------------------------------------------------------
// Compilation (RECIPES.md section 5)
// ---------------------------------------------------------------------------------------------

export interface CompileOptions {
  /** Name of the compiled word, an unreserved word name. Default `DEFAULT_RECIPE_WORD`. */
  readonly word?: string;
  /** Vocabulary the word will be loaded into; only used to build `CompileOutcome.word`. Default `DEFAULT_RECIPE_VOCAB`. */
  readonly vocab?: string;
  /** Default `"warn"`. */
  readonly pins?: PinPolicy;
}

/** The text lines (1-based) a step occupies in the compiled text. */
export interface StepLine {
  /** JSON pointer of the step in the recipe. */
  readonly path: string;
  readonly kind: StepKind;
  /** The first line of the step. */
  readonly startLine: number;
  /** The last line of the step (equal to `startLine` for a one-line step). */
  readonly endLine: number;
  /** True for a step that is disabled or inside a disabled step: it compiles to comment lines. */
  readonly disabled: boolean;
  /** The step's `breakpoint` flag. */
  readonly breakpoint: boolean;
  /**
   * The conversions that the compiler inserted for this step (RECIPES-1.2.md section 6.9), each on a line inside
   * `startLine` to `endLine`. Absent when there are none, so a recipe without conversions has the entries it always had.
   */
  readonly implicit?: readonly ImplicitLine[];
}

/** One line of the compiled text that is not a step of the recipe: an inserted conversion. */
export interface ImplicitLine {
  /** The 1-based line of the conversion. */
  readonly line: number;
  /** The qualified name of the word on it. */
  readonly op: string;
}

/**
 * One conversion that `planConversions` inserts (RECIPES-1.2.md section 6.9). `at` says where: `"before"` the step at
 * `path`; at the `"lane-end"` of the lane `slot` of the slot step at `path`; or at the `"end"` of the recipe, where
 * `path` is the last enabled step of the main line (empty when there is none).
 */
export interface Conversion {
  readonly at: "before" | "lane-end" | "end";
  readonly path: string;
  /** The lane, for `"lane-end"`. */
  readonly slot?: SlotName;
  /** The qualified name of the converting word. */
  readonly op: string;
  readonly from: string;
  readonly to: string;
}

export type CompileOutcome =
  | {
      readonly ok: true;
      /** The canonical FL text (RECIPES.md section 6). */
      readonly text: string;
      /** Qualified name of the compiled word, `<vocab>:<word>` (default `bake:main`). */
      readonly word: string;
      /** Every step in document order (parents before children). */
      readonly lines: readonly StepLine[];
      /** Warnings only. */
      readonly issues: readonly RecipeIssue[];
    }
  | { readonly ok: false; readonly issues: readonly RecipeIssue[] };

/** The instruction range of one enabled step in the loaded word. */
export interface StepIp {
  readonly path: string;
  readonly kind: StepKind;
  /** Index of the first instruction of the step. */
  readonly startIp: number;
  /** Index of the first instruction after the step. */
  readonly endIp: number;
  readonly breakpoint: boolean;
}

/** What happens just before the instruction at `ip` runs. */
export interface IpEvent {
  readonly ip: number;
  /** Paths of the steps that end here, innermost first. */
  readonly ends: readonly string[];
  /** Paths of the steps that start here, outermost first. */
  readonly starts: readonly string[];
}

export interface StepIpMap {
  /** Enabled steps only, in document order. */
  readonly steps: readonly StepIp[];
  /** Sorted by `ip`, one entry per ip that has an end or a start. */
  readonly events: readonly IpEvent[];
  /** `{ word, ip: startIp }` for every enabled step whose `breakpoint` is true. */
  readonly breakpoints: readonly Breakpoint[];
}

/** Pure function: map text lines to instruction indices using `CompiledWord.positions` of the loaded word. */
export type ResolveStepIpsFn = (
  word: string,
  lines: readonly StepLine[],
  positions: readonly SourcePos[],
) => StepIpMap;

/**
 * True iff an enabled step needs a hard-kill baker (RECIPES.md section 4.1): a `subsection`, an `if` with a regex
 * test, or an op (or op test) whose catalogue entry has `needsHardKill`.
 */
export type RecipeNeedsHardKillFn = (recipe: Recipe, catalogue: CatalogueView) => boolean;

/** Find the path of the step that raised an error from the error's `frames` (RECIPES.md section 5.7). Returns null when unknown. */
export type AttributeErrorFn = (
  word: string,
  frames: readonly { readonly word: string; readonly ip: number }[],
  map: StepIpMap,
) => string | null;

// ---------------------------------------------------------------------------------------------
// Functions of the package (RECIPES.md sections 3 and 5)
// ---------------------------------------------------------------------------------------------

/** Structural validation, plus catalogue checks when a catalogue is given. Never throws. */
export type ValidateRecipeFn = (
  input: unknown,
  catalogue?: CatalogueView,
  options?: ValidateOptions,
) => ValidationResult;

/** Catalogue-free normal form (RECIPES.md section 3.6). Input must be valid. */
export type NormaliseRecipeFn = (recipe: Recipe) => Recipe;

/** Resolve aliases, materialise defaults, normalise parameter values (section 3.6). Input must be valid. */
export type ResolveRecipeFn = (recipe: Recipe, catalogue: CatalogueView) => Recipe;

/** `normalise(resolve(recipe))`, the form the text parser returns and the identity is stated on. */
export type CanonicalRecipeFn = (recipe: Recipe, catalogue: CatalogueView) => Recipe;

/** Fill `hash` on every op step from the catalogue. Input must be valid. */
export type PinRecipeFn = (recipe: Recipe, catalogue: CatalogueView) => Recipe;

/** Validate, then compile to canonical FL text. Never throws. */
export type CompileRecipeFn = (
  recipe: unknown,
  catalogue: CatalogueView,
  options?: CompileOptions,
) => CompileOutcome;

/** Parse canonical FL text back to canonical recipe JSON. Never throws; the text is never executed. */
export type ParseRecipeTextFn = (text: string, catalogue: CatalogueView) => ValidationResult;

/** `pointer.ts`: RFC 6901 escaping of one reference token. */
export type EscapePointerFn = (token: string) => string;
export type UnescapePointerFn = (token: string) => string;

/** `encoding.ts`: decode an `Encoded` to bytes (the value must already be valid), and the reverse for hex/base64/utf8/latin1. */
export type DecodeEncodedFn = (encoded: Encoded) => Uint8Array;
export type EncodeBytesFn = (bytes: Uint8Array, enc: EncodingName) => string;

// ---------------------------------------------------------------------------------------------
// Share URL (RECIPES.md section 7)
// ---------------------------------------------------------------------------------------------

export interface ShareState {
  readonly recipe: Recipe;
  /** The input bytes, if the link should carry them. */
  readonly input?: Uint8Array;
  /** How the UI shows the input (a presentation hint). Default `"utf8"`. */
  readonly inputEncoding?: EncodingName;
  /** The name of the main input tab; written (as `n`) only when a step reads the main tab by name. */
  readonly inputName?: string;
  /** The user's other tabs. Only those that `inputNames(recipe)` lists are carried (section 11.3). */
  readonly tabs?: readonly ShareTab[];
  /** The kept variables that the link is to carry (Appendix F.7): those that the user chose. */
  readonly variables?: readonly ShareVariable[];
}

/** A kept variable carried by a link: `data` is JSON, the text of `value-text.ts` (@forge/ops). */
export interface ShareVariable {
  readonly name: string;
  readonly data: string;
}

/** A named tab carried by a link. */
export interface ShareTab {
  readonly name: string;
  readonly bytes: Uint8Array;
}

export const SHARE_ERROR_CODES = [
  "fragment-too-long",
  "malformed",
  "unsupported-version",
  "bad-base64",
  "bad-compression",
  "too-large",
  "bad-json",
  "invalid-recipe",
  "input-too-large",
  "packs-needed",
] as const;

export type ShareErrorCode = (typeof SHARE_ERROR_CODES)[number];

export interface ShareError {
  readonly code: ShareErrorCode;
  readonly message: string;
  /** Present for `invalid-recipe`. */
  readonly issues?: readonly RecipeIssue[];
  /** For `packs-needed`: the decoded, structurally valid recipe. */
  readonly recipe?: Recipe;
  /** For `packs-needed`: the ids of the packs to enable, in order of first use. */
  readonly packs?: readonly string[];
  /** For `packs-needed`: what the link carried (section 11). */
  readonly input?: Uint8Array;
  readonly inputEncoding?: EncodingName;
  readonly inputName?: string;
  readonly tabs?: readonly ShareTab[];
  readonly variables?: readonly ShareVariable[];
}

export interface EncodeShareOptions {
  /** When given, op steps without a pin get one. */
  readonly catalogue?: CatalogueView;
}

export type EncodeShareResult =
  | {
      readonly ok: true;
      /** The fragment without the leading `#`. */
      readonly fragment: string;
      readonly warnings: readonly RecipeIssue[];
    }
  | { readonly ok: false; readonly error: ShareError };

export interface DecodeShareOptions {
  /** When given, the decoded recipe is also checked against it (pins per `pins`). */
  readonly catalogue?: CatalogueView;
  readonly pins?: PinPolicy;
  /** With it, a link whose only errors are `pack-not-enabled` fails with `packs-needed` (section 8.3). */
  readonly packs?: PackIndex;
}

export type DecodeShareResult =
  | {
      readonly ok: true;
      readonly recipe: Recipe;
      readonly input?: Uint8Array;
      readonly inputEncoding: EncodingName;
      readonly inputName?: string;
      readonly tabs?: readonly ShareTab[];
      /** What the link carried: nothing has checked that each `data` is a value, and nothing stored them. */
      readonly variables?: readonly ShareVariable[];
      readonly warnings: readonly RecipeIssue[];
    }
  | { readonly ok: false; readonly error: ShareError };

/** Accepts the fragment with or without the leading `#`. Never throws. */
export type EncodeShareFn = (
  state: ShareState,
  options?: EncodeShareOptions,
) => Promise<EncodeShareResult>;
export type DecodeShareFn = (
  fragment: string,
  options?: DecodeShareOptions,
) => Promise<DecodeShareResult>;
