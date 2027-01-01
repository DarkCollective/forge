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
 * @forge/ops type contracts, Phase 2. See docs/RECIPES.md (the spec) section 2 for the meaning of
 * everything here.
 *
 * This file declares TYPES ONLY, plus a few constants. It contains no implementation logic.
 *
 * Module map (file in packages/ops -> work package that implements it), see RECIPES.md section 11:
 *   src/scan.ts                WP 2.1  scan vocab files, check them, dependency-sort the units
 *   src/bundle.ts              WP 2.1  createBundleLoader(provider), assembleRuntime()
 *   src/sources-node.ts        WP 2.1  VocabSourceProvider over the file system  (entry: @forge/ops/node)
 *   src/sources-vite.ts        WP 2.1  VocabSourceProvider over import.meta.glob (entry: @forge/ops/vite)
 *   src/catalogue.ts           WP 2.1  buildCatalogue(runtime)
 *   scripts/catalogue.ts       WP 2.1  build script: writes dist/catalogue.json
 *   src/prims/<vocab>.ts       WP 2.1  TypeScript primitives of one vocabulary
 *   src/regex-engine.ts        WP 2.1  the regex seam used by the regex and recipe primitives
 */
import type {
  EffectLabel,
  ForgeRuntime,
  Limits,
  MagicCheck,
  ParamSpec,
  ParamType,
  PrimitiveDef,
  WordMeta,
} from "@forge/lang";

// ---------------------------------------------------------------------------------------------
// Constants (RECIPES.md section 2.2)
// ---------------------------------------------------------------------------------------------

/** Version of the catalogue JSON format (`Catalogue.format`). */
export const CATALOGUE_FORMAT = 1 as const;

/**
 * Internal vocabularies: `recipe` (the words compiled recipes call), `bake` (where the baker loads the
 * compiled recipe word), `util` (shared FL helpers for the op vocabularies) and `blockmode` (the shared
 * block cipher modes and PKCS#7 padding, driven by a block function quotation), `random` (the shared host CSPRNG words), `list` (the shared sort and shuffle words), `json` (the shared JSON reader and writer) and `asn1` (the shared DER, OID and PEM words of wave 7;
 * `clock` is not internal because its one word with no input is never an op). Their words are never
 * listed in the catalogue, whatever their metadata says, and a user unit cannot define into them.
 */
export const INTERNAL_VOCABS: readonly string[] = Object.freeze([
  "recipe",
  "bake",
  "util",
  "blockmode",
  "random",
  "list",
  "json",
  "asn1",
]);

/**
 * The vocabularies that search the catalogue (PACKS.md section 4.4, decision PK8). `magic` runs a nested baker over
 * "the same vocabularies" (RECIPES.md section 8.6), so a recipe that names one of them needs all of core loaded,
 * whatever else the closure of its ops holds. Magic does not search packs in v1 (question PQ5).
 */
export const CATALOGUE_WIDE_VOCABS: readonly string[] = Object.freeze(["magic"]);

/**
 * Parameter types a UI form can edit and a recipe can carry as JSON. An exported word is a catalogue
 * op only if every one of its parameters has one of these types. `ext` is in the list with a clause
 * (RECIPES-1.2.md section 3.1): a parameter of type `ext` counts only when its kind is registered with a
 * `fromText`, since the recipe carries the text form of the value.
 */
export const UI_PARAM_TYPES: readonly ParamType[] = Object.freeze([
  "bytes",
  "str",
  "int",
  "num",
  "number",
  "bool",
  "choice",
  "toggle",
  "regex",
  "charset",
  "key",
  "ext",
]);

/**
 * The `ext` kinds whose values are relations (RECIPES-1.2.md section 4.5). An op whose data input and first
 * parameter both have type `ext` with one of these kinds is a slot op.
 */
export const SLOT_KINDS: readonly string[] = Object.freeze(["relation"]);

/**
 * The slot families (RECIPES-1.2.md section 4.5), keyed by the name of the slot parameter. `slots` are the lanes
 * of the family, `pipeable` the slots the data from above may feed, and `data` the slot that the data input is.
 * A slot parameter with any other name is a build error in `buildCatalogue`.
 */
export const SLOT_FAMILIES: Readonly<
  Record<
    string,
    {
      readonly slots: readonly string[];
      readonly pipeable: readonly string[];
      readonly data: string;
    }
  >
> = Object.freeze({
  right: Object.freeze({
    slots: Object.freeze(["left", "right"]),
    pipeable: Object.freeze(["left", "right"]),
    data: "left",
  }),
  step: Object.freeze({
    slots: Object.freeze(["base", "step"]),
    pipeable: Object.freeze(["base"]),
    data: "base",
  }),
});

// ---------------------------------------------------------------------------------------------
// The catalogue (RECIPES.md section 2.3)
// ---------------------------------------------------------------------------------------------

/**
 * A value that a word asks for with `ask:ask` (UI.md section 5.7). It is not on the stack when the word is called: the
 * compiled pipeline gives it beforehand with `ask:as`.
 */
export interface AskedParam extends ParamSpec {
  readonly asked: true;
  /** The value may be left blank (`litres?:num`), which gives a null. */
  readonly optional?: true;
}

/** One operation, a projection of its `WordMeta`. Key order here is the canonical serialisation order. */
export interface CatalogueOp {
  /** `vocab:name`, canonical (never an alias). */
  readonly qname: string;
  readonly name: string;
  readonly vocab: string;
  readonly category: string | null;
  readonly doc: string | null;
  readonly aliases: readonly string[];
  readonly seeAlso: readonly string[];
  /** Type of the data input (`effect.inputs[0]`). */
  readonly input: ParamType;
  /** The kind of an `ext{kind}` data input (`table` for `ext{table}`); absent for every other type. */
  readonly inputKind?: string;
  /** Type of the single output (`effect.outputs[0]`). */
  readonly output: ParamType;
  /** The kind of an `ext{kind}` output; absent for every other type. */
  readonly outputKind?: string;
  /** `effect.text`, the canonical stack-effect text. */
  readonly effect: string;
  /** `WordMeta.params`, then what the word asks for while it runs (`AskedParam`). */
  readonly params: readonly (ParamSpec | AskedParam)[];
  readonly effects: readonly EffectLabel[];
  readonly version: string;
  /** `WordMeta.hash`. */
  readonly hash: string;
  /**
   * Earlier hashes that still count for a pin (RECIPES-1.2.md section 9.2): at most 4, newest first, each 64 lowercase
   * hex digits, none equal to `hash`. Read from `pins-compat.json`; absent when the op has none.
   */
  readonly previousHashes?: readonly string[];
  /**
   * True when the op, or any word it calls (transitively, through `CompiledWord.deps`), is a regex-engine
   * primitive (RECIPES.md section 4.1) or a primitive that declares `hardKill: true` (RECIPES-1.2.md section 19.1 a).
   * Computed from the loaded runtime, never written by hand.
   */
  readonly needsHardKill: boolean;
  /**
   * The name of the slot parameter (RECIPES-1.2.md section 4.5): `"right"` for a binary op, `"step"` for a base-and-step
   * op. Derived by `buildCatalogue` when the data input and the first parameter are both `ext` of a kind in `SLOT_KINDS`;
   * absent for every other op.
   */
  readonly slot?: string;
}

/** One implicit conversion between ext kinds (RECIPES-1.2.md section 6.9), declared by a pack. */
export interface CatalogueConversion {
  /** An ext kind name, or a tag. */
  readonly from: string;
  readonly to: string;
  /** The qualified name of the word that converts. */
  readonly op: string;
  /** Also apply it to the value that the recipe ends with. */
  readonly atEnd?: true;
}

/** The catalogue document (`dist/catalogue.json`). */
export interface Catalogue {
  readonly format: typeof CATALOGUE_FORMAT;
  /** First 16 hex digits of SHA-256 over the canonical JSON text of `ops`. A content id, never bumped by hand. */
  readonly version: string;
  /** Vocabularies that contribute at least one op to `ops`, sorted by code point. */
  readonly vocabs: readonly string[];
  /** Sorted by `qname` in code-point order. */
  readonly ops: readonly CatalogueOp[];
  /** Implicit conversions declared by packs (RECIPES-1.2.md section 6.9); absent when there are none. Not part of `version`. */
  readonly conversions?: readonly CatalogueConversion[];
}

/** The content of `vocab/pins-compat.json`: qualified op name to earlier hashes that still count (RECIPES-1.2.md section 9.2). */
export type PinsCompat = Readonly<Record<string, readonly string[]>>;

export interface BuildCatalogueOptions {
  /**
   * Vocabularies of the bundle. A word of one of these that is an op but lacks `doc` or `category` makes
   * `buildCatalogue` throw. For any other vocabulary (user units) such a word is skipped and `warn` is called.
   * Default: every vocabulary is a bundle vocabulary.
   */
  readonly bundleVocabs?: readonly string[];
  readonly warn?: (message: string) => void;
  /** Earlier hashes per op (`pins-compat.json`, see `parsePinsCompat`). An entry for an op that is not in the catalogue is ignored. */
  readonly pinsCompat?: PinsCompat;
  /**
   * Conversions the pack manifest declares (RECIPES-1.2.md section 6.9). Each `op` must be a catalogue op whose data input is the
   * `from` kind (or tag) and whose output is the `to` kind (or tag), and whose parameters all have defaults; otherwise
   * `buildCatalogue` throws.
   */
  readonly conversions?: readonly CatalogueConversion[];
  /**
   * Further vocabularies to skip, as `INTERNAL_VOCABS` are skipped: the internal vocabularies of a pack (PACKS.md
   * section 5.1). They add to `INTERNAL_VOCABS` and never replace it.
   */
  readonly internalVocabs?: readonly string[];
  /**
   * Keep only the ops of these vocabularies, so a fragment built from core plus a pack holds the pack's ops alone
   * (PACKS.md section 5.1). Applied after the internal-vocabulary skips. Default: every vocabulary.
   */
  readonly onlyVocabs?: readonly string[];
}

/** `buildCatalogue(runtime, options?)`: derive the catalogue from the loaded runtime. Skips `core` and `INTERNAL_VOCABS`. */
export type BuildCatalogueFn = (
  runtime: ForgeRuntime,
  options?: BuildCatalogueOptions,
) => Catalogue;

// ---------------------------------------------------------------------------------------------
// The help document (LANGUAGE-0.2.md section 7): `dist/help.json`, loaded lazily, never part of the
// catalogue. `Catalogue` and `CatalogueOp` do not change.

/** Version of the help JSON format (`HelpDoc.format`). */
export const HELP_FORMAT = 1 as const;

/** Raw size budget of `dist/help.json` (1.5 MiB); the build fails above it. */
export const HELP_MAX_BYTES = 1_572_864;

export interface HelpLink {
  readonly url: string;
  readonly label: string | null;
}

/** One example: a test vector chosen with the `example` key (section 6). */
export interface HelpExample {
  readonly title: string;
  readonly note: string | null;
  /** The vector's `ref`, or null. */
  readonly ref: string | null;
  /** The vector's `params`, as written (omitted parameters take the catalogue defaults). */
  readonly params: Readonly<Record<string, unknown>>;
  readonly input: { readonly value: string; readonly enc: string };
  /** The vector's `expect`, as written: a value, an `{ error }` or a `{ json }`. */
  readonly expect: unknown;
  /**
   * The vector's `setup`, `finish`, `inputs` and slot fields, as written (RECIPES-1.2.md section 10.3). Each is
   * omitted when the vector has none, so an example of an older vector is unchanged.
   */
  readonly setup?: readonly unknown[];
  readonly finish?: readonly unknown[];
  readonly inputs?: readonly unknown[];
  readonly pipe?: string;
  readonly left?: unknown;
  readonly right?: unknown;
  readonly base?: unknown;
  readonly step?: unknown;
}

/** What the help page knows about one op. Ops with nothing to say are absent from the document. */
export interface HelpOp {
  readonly qname: string;
  readonly useWhen: string | null;
  readonly links: readonly HelpLink[];
  /** After the symmetric closure of `inverse`. */
  readonly inverse: string | null;
  /** Parameter to option to help, from the shared choice types the word's header uses. Omitted when empty. */
  readonly optionDocs?: Readonly<Record<string, Readonly<Record<string, string>>>>;
  readonly examples: readonly HelpExample[];
}

/** The help document (`dist/help.json`). */
export interface HelpDoc {
  readonly format: typeof HELP_FORMAT;
  /** `Catalogue.version` of the catalogue this document was built against. */
  readonly catalogue: string;
  /** First 16 hex digits of SHA-256 over `JSON.stringify(ops)`. */
  readonly version: string;
  /** Sorted by `qname` in code-point order. */
  readonly ops: readonly HelpOp[];
}

// ---------------------------------------------------------------------------------------------
// The checks document (LANGUAGE.md section 5.9, PLAN.md "Magic and content checks"):
// `dist/checks.json`, loaded lazily, never part of the catalogue. `Catalogue`, `CatalogueOp`, the
// catalogue `version` and every word hash are unchanged by it.

/** Version of the checks JSON format (`ChecksDoc.format`). */
export const CHECKS_FORMAT = 1 as const;

/** Raw size budget of `dist/checks.json` (512 KiB); the build fails above it. */
export const CHECKS_MAX_BYTES = 524_288;

/** What one op declares: its `checks` (in order) and its `expects` name. */
export interface ChecksOp {
  /** The `expects` clause, or null. */
  readonly expects: string | null;
  /** The `checks` clauses, in order; empty when there are none. */
  readonly checks: readonly MagicCheck[];
}

/** The checks document (`dist/checks.json`). */
export interface ChecksDoc {
  readonly format: typeof CHECKS_FORMAT;
  /** `Catalogue.version` of the catalogue this document was built against. */
  readonly catalogue: string;
  /** First 16 hex digits of SHA-256 over `JSON.stringify(ops)`. */
  readonly version: string;
  /** Keyed by `qname`, in code-point order; only ops with a clause are present. */
  readonly ops: Readonly<Record<string, ChecksOp>>;
}

/** `buildChecks(runtime, catalogue)`: derive the checks document. Throws `Error` if the catalogue is not from this runtime. */
export type BuildChecksFn = (
  runtime: ForgeRuntime,
  catalogue: Catalogue,
  options?: Pick<BuildCatalogueOptions, "internalVocabs">,
) => ChecksDoc;

/** The parsed content of one `vocab/<v>.test.json`. */
export interface VectorFile {
  readonly vocab: string;
  readonly vectors: readonly unknown[];
}

/** `buildHelp(runtime, catalogue, vectorFiles)`: derive the help document. Throws `Error` on a content violation. */
export type BuildHelpFn = (
  runtime: ForgeRuntime,
  catalogue: Catalogue,
  vectorFiles: readonly VectorFile[],
  options?: Pick<BuildCatalogueOptions, "internalVocabs">,
) => HelpDoc;

/** `isCatalogueOp(meta)`: rules 1 to 6 of RECIPES.md section 2.2 (not the internal-vocabulary rule's warning behaviour). */
export type IsCatalogueOpFn = (meta: WordMeta) => boolean;

// ---------------------------------------------------------------------------------------------
// Vocabulary sources (RECIPES.md section 2.4)
// ---------------------------------------------------------------------------------------------

/** One `.fth` source unit of a vocabulary. */
export interface VocabUnit {
  /** The vocabulary the unit defines into: its file name without `.fth`. */
  readonly vocab: string;
  /** `LoadOptions.unit`, e.g. `base64.fth`. */
  readonly name: string;
  readonly source: string;
  /** Other vocabularies the unit needs at compile time (`USING:` plus qualified references), sorted, never `core` and never itself. */
  readonly deps: readonly string[];
}

/** What a `src/prims/<vocab>.ts` module exports. Every def has `vocab` equal to the file name. */
export interface PrimitiveModule {
  readonly primitives: readonly PrimitiveDef[];
}

/** Everything needed to assemble a runtime for a set of vocabularies. */
export interface VocabBundle {
  /** Vocabulary names in the bundle, sorted by code point. */
  readonly vocabs: readonly string[];
  /** The `.fth` units in dependency order: a unit comes after every unit it depends on. */
  readonly units: readonly VocabUnit[];
  /** The primitives of all vocabularies in the bundle. */
  readonly primitives: readonly PrimitiveDef[];
}

/** `loadBundle(names)`: the named vocabularies plus everything they depend on; `"all"` (the default) is every vocabulary. Lazy-loads primitive modules. */
export type LoadBundleFn = (names?: readonly string[] | "all") => Promise<VocabBundle>;

/** Optional extras for `assembleRuntime`. User units that define into a bundle or internal vocabulary fail with `E_READONLY`. */
export interface AssembleOptions {
  readonly limits?: Partial<Limits>;
  /** Extra untrusted units loaded after the bundle (user vocabularies). */
  readonly units?: readonly { readonly name: string; readonly source: string }[];
}

/** `assembleRuntime(bundle)`: `createRuntime`, then `load` each unit in order. Throws the `ForgeError` of the first failure. */
export type AssembleRuntimeFn = (bundle: VocabBundle, options?: AssembleOptions) => ForgeRuntime;

/** A source file found by a provider. */
export interface SourceFile {
  /** File name with extension, e.g. `base64.fth`. */
  readonly name: string;
  readonly text: string;
}

/**
 * Where the vocabulary sources come from. `sources-node.ts` reads `vocab/` and `src/prims/` (or `dist/prims/`) from
 * the file system; `sources-vite.ts` uses `import.meta.glob`. Both find files by pattern, so adding a file needs no
 * registry edit.
 */
export interface VocabSourceProvider {
  /** Every `vocab/*.fth` file. */
  fthFiles(): Promise<readonly SourceFile[]>;
  /** Vocabulary name to a loader of its primitive module; one entry per `prims/<vocab>.ts` file. */
  primitiveLoaders(): Readonly<Record<string, () => Promise<PrimitiveModule>>>;
}

export interface ScanResult {
  /** All `.fth` units in dependency order. */
  readonly units: readonly VocabUnit[];
  /** Every vocabulary found (units and primitive modules), sorted by code point. */
  readonly vocabs: readonly string[];
}

/** `scanVocab(files, primitiveVocabs)`: check the units and sort them. Throws an `Error` naming the file on any violation. */
export type ScanVocabFn = (
  files: readonly SourceFile[],
  primitiveVocabs: readonly string[],
) => ScanResult;

/** `createNodeProvider(root?)` and `createViteProvider()`: see RECIPES.md section 2.4. */
export type CreateNodeProviderFn = (root?: string) => VocabSourceProvider;
export type CreateViteProviderFn = () => VocabSourceProvider;

/** A regex-engine match (UTF-16 indices); see RECIPES.md section 4.1. */
export interface RegexMatch {
  readonly index: number;
  readonly end: number;
  readonly text: string;
  readonly groups: readonly (string | undefined)[];
}

/** Limits of the regex primitives. */
export interface RegexLimits {
  readonly maxInputChars: number;
  readonly maxMatches: number;
}

/** `execAll(pattern, flags, text)`: all non-overlapping matches, enforcing `RegexLimits`. */
export type RegexExecAllFn = (pattern: string, flags: string, text: string) => RegexMatch[];

/** `markRegexPrimitive(def)`: returns `def` and records its qualified name for `isRegexPrimitive`. */
export type MarkRegexPrimitiveFn = (def: PrimitiveDef) => PrimitiveDef;
export type IsRegexPrimitiveFn = (qname: string) => boolean;

/** `createBundleLoader(provider)`: the `LoadBundleFn` over a provider. Scans and checks on the first call and caches. */
export type CreateBundleLoaderFn = (provider: VocabSourceProvider) => LoadBundleFn;
