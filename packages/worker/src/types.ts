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
 * Bake API type contracts, Phase 2. See docs/RECIPES.md (the spec) section 8 for the meaning of
 * everything here.
 *
 * This file declares TYPES ONLY, plus constants. It contains no implementation logic. It does not use
 * DOM or Node types: the package builds against ES2022 only, like the other packages.
 *
 * Module map (file in packages/worker/src -> RECIPES.md section -> work package):
 *   render.ts                 8.3   Value -> OutputValue                           WP 2.4
 *   core.ts                   8.2   createBakerCore: the engine                    WP 2.4
 *   inprocess.ts              8.2   createInProcessBaker (hardKill = false)        WP 2.4
 *   protocol.ts               8.4   message guards and validation                 WP 2.4
 *   port.ts                   8.4   attachBakerCore(port, core): the worker side   WP 2.4
 *   client.ts                 8.7   createBakerClient                              WP 2.4
 *   host-web.ts, host-node.ts 8.4   WorkerHost for Web Workers / worker_threads    WP 2.4
 *   worker-web.ts, worker-node.ts   worker entry modules                           WP 2.4
 *   vectors.ts                9     runOpVectors                                   WP 2.5
 */
import type { EffectLabel, EncodingName, ErrorCode, Limits, Tag, Value } from "@forge/lang";
import type {
  CatalogueConversion,
  ExtCheckAnswer,
  ExtCheckRequest,
  ExtCountAnswer,
  ExtCountRequest,
  ExtViewAnswer,
  ExtViewRequest,
  LoadBundleFn,
  VariableChanges,
  VariableData,
  VocabBundle,
  WorkerPackHost,
} from "@forge/ops";
import type { PinPolicy, RecipeIssue } from "@forge/recipe";

export type {
  ExtCheckAnswer,
  ExtCheckInput,
  ExtCheckRequest,
  ExtCountAnswer,
  ExtCountRequest,
  ExtViewAnswer,
  ExtViewNote,
  ExtViewRequest,
} from "@forge/ops";

// ---------------------------------------------------------------------------------------------
// Constants (RECIPES.md section 8)
// ---------------------------------------------------------------------------------------------

/** Version of the message protocol. */
export const PROTOCOL_VERSION = 2 as const;

/** Most pack ids in an `init`, and the longest id (PACKS.md section 4.2; the manifest's `packId` has the same bounds). */
export const MAX_PACKS = 64;
export const MAX_PACK_ID_CHARS = 32;

/** The wait for an `init` answer that `BakerClientOptions.initTimeoutMs` defaults to (PACKS.md section 4.2, PK21). */
export const DEFAULT_INIT_TIMEOUT_MS = 20_000;

/**
 * Bounds on the named inputs of one bake (RECIPES-1.2.md sections 7.2 and 14.2). The total size is bounded by
 * `limits.maxTotalBytes` of the effective limits.
 */
export const BAKE_INPUT_LIMITS = Object.freeze({
  /** Named inputs in one bake. */
  maxInputs: 32,
  /** Code points in a tab name. */
  maxInputNameChars: 120,
});

/**
 * Limits for a bake with `trust: "untrusted"` (the default). Any field a caller overrides can only be
 * made smaller. Fields not listed keep `DEFAULT_LIMITS`.
 */
export const UNTRUSTED_LIMITS: Readonly<Partial<Limits>> = Object.freeze({
  maxSteps: 5_000_000,
  maxDataDepth: 10_000,
  maxValueBytes: 16 * 1024 * 1024,
  maxTotalBytes: 256 * 1024 * 1024,
  maxIntBits: 16_384,
  maxMillis: 10_000,
});

/** Timing of the watchdog in `BakerClient`. */
export const WATCHDOG_DEFAULTS = Object.freeze({
  /** Milliseconds after `cancel()` before the worker is terminated. */
  cancelGraceMs: 1_000,
  /** Milliseconds past the bake's time limit before the worker is terminated. */
  deadlineGraceMs: 1_000,
});

/** Bounds on how an output value is rendered (RECIPES.md section 8.3). */
export const RENDER_LIMITS = Object.freeze({
  /** Items rendered per list, entries per record. */
  maxItems: 1_000,
  /** Nesting depth of lists and records. */
  maxDepth: 6,
  /** Bytes values larger than this get `text: null` (no UTF-8 view is built). */
  maxTextBytes: 16 * 1024 * 1024,
  /** Characters kept of an `other` repr. */
  maxReprChars: 200,
  /** Code units kept of the text form of an `ext` value (UI-TOOLKIT.md section 1, Q2). */
  maxExtTextChars: 4_000,
  /** Rows asked of a kind's `view` (UI-TOOLKIT.md section 1.7, Q1). */
  maxExtRows: 100,
  /** Columns kept in the schema of a step's output (RECIPES-1.2.md section 7.5); more sets `schemaTruncated`. */
  maxSchemaColumns: 256,
  /** Code points kept of a column name in a schema. */
  maxSchemaNameChars: 120,
});

/** Minimum interval between `progress` events of one bake. */
export const PROGRESS_INTERVAL_MS = 50;

// ---------------------------------------------------------------------------------------------
// Output values (RECIPES.md section 8.3)
// ---------------------------------------------------------------------------------------------

/**
 * A final value rendered for display. Structured-clone-safe. A `bytes` output carries its bytes;
 * the UI chooses a hex, text or hex-dump view.
 */
export type OutputValue =
  | {
      readonly kind: "bytes";
      readonly bytes: Uint8Array;
      /** The bytes as strict UTF-8 text, or null when they are not well-formed UTF-8 (or too large, `RENDER_LIMITS`). */
      readonly text: string | null;
    }
  | { readonly kind: "str"; readonly text: string }
  /** Decimal text, so that big integers are exact. */
  | { readonly kind: "int"; readonly text: string }
  | { readonly kind: "num"; readonly value: number }
  | { readonly kind: "bool"; readonly value: boolean }
  | {
      readonly kind: "list";
      readonly items: readonly OutputValue[];
      /** Length of the list; larger than `items.length` when truncated. */
      readonly total: number;
    }
  | {
      readonly kind: "record";
      readonly entries: readonly { readonly key: string; readonly value: OutputValue }[];
      readonly total: number;
    }
  /**
   * An extension value (LANGUAGE-0.3.md section 4, UI-TOOLKIT.md section 1). `text` is the kind's text form,
   * always present and cut at `RENDER_LIMITS.maxExtTextChars` code units (ending in `...` when cut), so a
   * page that has no viewer for `extKind` shows it like a `str`. `truncated` says that the text was cut: it
   * is what lets Copy and Download say "first 4,000 characters" instead of guessing from a trailing `...`.
   * `view` is what the kind's `view` returned (structured-clone-safe, at most `RENDER_LIMITS.maxExtRows`
   * rows asked for), absent when the kind has no `view` or its `view` threw. The payload itself never
   * crosses the worker boundary.
   */
  | {
      readonly kind: "ext";
      readonly extKind: string;
      readonly text: string;
      readonly truncated: boolean;
      readonly view?: unknown;
    }
  /** `quot`, `file`, and values below `RENDER_LIMITS.maxDepth`: the repr, cut to `maxReprChars`. */
  | { readonly kind: "other"; readonly tag: Tag; readonly repr: string };

// ---------------------------------------------------------------------------------------------
// Results (RECIPES.md section 8.2)
// ---------------------------------------------------------------------------------------------

/** One column of the schema of a value (RECIPES-1.2.md section 7.5). */
export interface SchemaColumn {
  readonly name: string;
  readonly type: string;
}

/** What a step left on the stack, without the value (RECIPES-1.2.md section 7.5). */
export interface StepOutputInfo {
  /** The FL tag of the value: bytes, str, int, num, bool, list, record, ext, other. */
  readonly tag: string;
  /** The ext kind, when `tag` is `"ext"`. */
  readonly kind?: string;
  /** Present when the kind provides one. */
  readonly schema?: readonly SchemaColumn[];
  /** True when the value has more than `RENDER_LIMITS.maxSchemaColumns` columns. */
  readonly schemaTruncated?: true;
}

/** An implicit conversion the compiler inserted for a step (RECIPES-1.2.md section 6.9). */
export interface StepImplicit {
  /** The qualified op of the inserted word. */
  readonly op: string;
  readonly from: string;
  readonly to: string;
}

/** Time spent in one recipe step, summed over every time it ran (a fork child runs once per piece). */
export interface StepReport {
  /** JSON pointer of the step. */
  readonly path: string;
  /** Inclusive wall-clock milliseconds, children included. */
  readonly ms: number;
  /** Number of times the step started. */
  readonly runs: number;
  /**
   * What the step left, from its last run (RECIPES-1.2.md section 7.5). Absent for a step that failed or never
   * finished.
   */
  readonly out?: StepOutputInfo;
  /** The implicit conversions of the step, when it has any (section 6.9). */
  readonly implicit?: readonly StepImplicit[];
}

/** An implicit data conversion at the data input of an op step. */
export interface BakeCoercion {
  /** JSON pointer of the step whose op's data input was converted (by VM step ordering), or null if the step log was truncated. */
  readonly path: string | null;
  /** Qualified op name. */
  readonly op: string;
  readonly from: Tag;
  readonly to: Tag;
}

export type BakeErrorCode =
  | ErrorCode
  /** The recipe did not validate; `issues` has the details. */
  | "E_RECIPE_INVALID"
  /** `bake` before a successful `init`. */
  | "E_NOT_READY"
  /** An untrusted recipe needs a hard-kill host (regex) and this baker has none. */
  | "E_UNSAFE_HOST"
  /** A malformed message, or a message for the wrong bake. */
  | "E_PROTOCOL";

export interface BakeError {
  readonly code: BakeErrorCode;
  /** Plain text. */
  readonly message: string;
  /** JSON pointer of the recipe step that failed, or null (validation errors, setup errors, unattributable errors). */
  readonly path: string | null;
  /** Qualified name of the innermost FL word, if any. */
  readonly word: string | null;
  /** `ForgeError.detail` as JSON-safe text values; never contains secrets. */
  readonly detail: Readonly<Record<string, unknown>>;
  /** For `E_RECIPE_INVALID`. */
  readonly issues?: readonly RecipeIssue[];
  /** True when the worker had to be terminated to stop the bake. */
  readonly terminated?: boolean;
}

export interface BakeStats {
  readonly elapsedMs: number;
  /** VM steps executed (`RunResult.steps`). */
  readonly vmSteps: number;
  readonly effects: readonly EffectLabel[];
}

interface BakeResultBase {
  /** The `id` of the bake (assigned by the client or the core). */
  readonly id: number;
  readonly steps: readonly StepReport[];
  readonly coercions: readonly BakeCoercion[];
  /** True when the VM's coercion record hit `maxTraceEntries` (so `coercions` may be incomplete). */
  readonly coercionsTruncated: boolean;
  /** Validation warnings (pin mismatches and so on). */
  readonly warnings: readonly RecipeIssue[];
  readonly stats: BakeStats;
}

export type BakeResult =
  | (BakeResultBase & {
      readonly ok: true;
      readonly output: OutputValue;
      /**
       * What the run did to the variables (format 1.5): absent when it did nothing. The baker keeps none of it, so the host
       * decides whether to. A run that fails did nothing.
       */
      readonly variables?: VariableChanges;
    })
  | (BakeResultBase & {
      readonly ok: false;
      readonly error: BakeError;
      /** The value on top of the stack when the bake failed, if there was one. */
      readonly partial?: OutputValue;
    });

// ---------------------------------------------------------------------------------------------
// Options and events (RECIPES.md sections 8.2, 8.5, 8.6)
// ---------------------------------------------------------------------------------------------

export type Trust = "trusted" | "untrusted";

export interface DebugOptions {
  /** Pause before the first step. Breakpoints are honoured whenever `debug` is present. */
  readonly startPaused?: boolean;
}

/**
 * A register bound at a pause (RECIPES-1.1.md section 4.10). `path` is the defining `register` step. A secret
 * register (section 4.9) is `{ kind: "other", tag, repr: "<redacted>" }` and its bytes never leave the baker.
 */
export interface RegisterView {
  readonly name: string;
  readonly path: string;
  readonly value: OutputValue;
}

export type BakeEvent =
  | {
      readonly type: "progress";
      readonly id: number;
      /** Path of the step that started most recently, or null before the first step. */
      readonly path: string | null;
      /** Top-level steps finished so far. */
      readonly done: number;
      /** Top-level steps that will run (enabled, not comments). */
      readonly total: number;
      readonly vmSteps: number;
      readonly elapsedMs: number;
    }
  | {
      readonly type: "paused";
      readonly id: number;
      /** The step about to run. */
      readonly path: string;
      readonly reason: "start" | "breakpoint" | "step";
      /** The value about to enter the step (the top of the stack). */
      readonly data: OutputValue;
      /**
       * The registers visible at the step, outermost first, that are bound so far (RECIPES-1.1.md section 4.10).
       * Absent when there are none (and in the messages of a v1 baker); a client may ignore it.
       */
      readonly registers?: readonly RegisterView[];
      /** What `data` is, without the value (RECIPES-1.2.md section 7.5). Optional: a client may ignore it. */
      readonly dataInfo?: StepOutputInfo;
    }
  | { readonly type: "resumed"; readonly id: number };

/** A named input tab of a bake (RECIPES-1.2.md section 7.2). */
export interface BakeInput {
  /** The name of the tab: 1 to 120 code points, well-formed, no control character. Matched exactly. */
  readonly name: string;
  readonly bytes: Uint8Array;
}

export interface BakeOptions {
  /** Default `"untrusted"`. */
  readonly trust?: Trust;
  /** Merged over the limits of `trust`. Untrusted bakes can only lower limits. */
  readonly limits?: Partial<Limits>;
  /** Default `"warn"`. */
  readonly pins?: PinPolicy;
  readonly debug?: DebugOptions;
  /**
   * The named tabs that `input:tab` and `relix:input` read (RECIPES-1.2.md section 7.2). The main input is not
   * named implicitly: a host that wants a step to read the active tab passes it here as well.
   */
  readonly inputs?: readonly BakeInput[];
  /**
   * The kept variables that the run may read (format 1.5). A step that reads a literal name that is not here, and that no
   * step before it stores, fails the bake before any step runs.
   */
  readonly variables?: readonly VariableData[];
  readonly onEvent?: (event: BakeEvent) => void;
  /**
   * For hosts: a shared flag the VM polls (element 0 nonzero aborts the bake). The worker side of the
   * protocol sets it from `ClientMessage.abort`; callers of a `Baker` never need it.
   */
  readonly abortFlag?: Int32Array;
  /**
   * Effect labels this run refuses, besides the capabilities no enabled pack requests (PACKS.md section 6.5): the
   * baker denies `(CAPABILITY_EFFECTS minus the labels of the enabled packs) union deny`. A denied primitive raises
   * `E_FORBIDDEN` with `detail.effect` and, for a pack's word, `detail.pack`; `try` cannot catch it.
   */
  readonly deny?: readonly EffectLabel[];
  /**
   * Pipeline options, keys `<pack-id>.<name>` (RECIPES.md section 3.1, MATH.md section 4.4). They become `RunOptions.options`,
   * so a primitive reads them with `ctx.option(key)`. The options of the pipeline itself (`recipe.options`) are applied first
   * and these override them, so a host can pass the session settings of the console, or the options of a pipeline it has
   * already validated. The baker does not check them against the packs' declarations (the page did).
   */
  readonly options?: Readonly<Record<string, string | number | boolean>>;
}

/** `BakeOptions` as sent over a message port (no functions, no typed arrays: the flag travels as `bake.abort`). */
export type SerialBakeOptions = Omit<BakeOptions, "onEvent" | "abortFlag" | "inputs">;

/** A named input as it travels in a `bake` message (RECIPES-1.2.md section 12): transferred, like `input`. */
export interface WireInput {
  readonly name: string;
  readonly data: ArrayBuffer;
}

// ---------------------------------------------------------------------------------------------
// The Baker interface (RECIPES.md section 8.2)
// ---------------------------------------------------------------------------------------------

/** A user FL source unit to load after the built-in vocabularies. Loaded untrusted. */
export interface UnitSource {
  readonly name: string;
  readonly source: string;
}

export interface BakerInit {
  /** Built-in vocabularies to load (their dependencies come with them). Default `"all"`. The baker always adds `recipe` and its dependencies. */
  readonly vocabs?: readonly string[] | "all";
  readonly units?: readonly UnitSource[];
  /**
   * Enabled pack ids, closed under `requires` (PACKS.md section 4.2). Default none. `"all"` for `vocabs` then means core plus
   * these packs. The worker refuses an id it does not know and a list that is not closed (`E_PROTOCOL`).
   */
  readonly packs?: readonly string[];
}

export interface InitInfo {
  readonly protocol: typeof PROTOCOL_VERSION;
  /** `Catalogue.version` of the runtime the baker built. */
  readonly catalogueVersion: string;
  /** The full set loaded, including `recipe` and the dependencies pulled in. */
  readonly vocabs: readonly string[];
  /** The packs whose worker entry was loaded (PACKS.md section 4.2). Empty for a baker without packs. */
  readonly packs: readonly string[];
}

/**
 * An `init` that failed with a code and detail (PACKS.md section 4.2). `core.init` throws it, `attachBakerCore` sends it as
 * `init-error`, and the rejected promise of `BakerClient.init` is one too. A pack refusal has `code: "E_PROTOCOL"` and
 * `detail.reason`.
 */
export class InitError extends Error {
  readonly code: BakeErrorCode;
  readonly detail: Readonly<Record<string, unknown>>;

  constructor(
    code: BakeErrorCode,
    message: string,
    detail: Readonly<Record<string, unknown>> = {},
    options?: { readonly cause?: unknown },
  ) {
    super(message, options);
    this.name = "InitError";
    this.code = code;
    this.detail = detail;
  }
}

/** One bake at a time; a new `bake` first cancels the active one. */
export interface Baker {
  /** True when `cancel` can always stop a bake, even inside one long synchronous primitive (a terminable worker). */
  readonly hardKill: boolean;
  init(init?: BakerInit): Promise<InitInfo>;
  /** Never rejects for recipe or language errors. `recipe` is untrusted JSON. */
  bake(recipe: unknown, input: Uint8Array, options?: BakeOptions): Promise<BakeResult>;
  /** While paused: run to the start of the next step, in execution order, children included. */
  step(): Promise<void>;
  /** While paused: run to the next breakpoint or the end. */
  continue(): Promise<void>;
  /** End the active bake with `E_ABORTED`. Resolves when it has ended (with the watchdog's help if needed). */
  cancel(): Promise<void>;
  /**
   * The generic `ext.check` (TOOLKIT.md X5): asks the checker that a pack registered for `request.kind` about the text of an
   * `ext` parameter. Never rejects: a check that cannot run answers `unavailable`. It runs no bake, answers `unavailable`
   * (`busy`) while one is active, and never loads what a pack loads lazily. Optional: a baker without packs has none.
   */
  extCheck?(request: ExtCheckRequest): Promise<ExtCheckAnswer>;
  /**
   * The generic `ext.count` (RELIX.md RQ2): asks the counter that a pack registered for `request.kind` for the rows of the
   * value that the step at `request.path` left in the last bake. It never rejects. It runs under the limits of an untrusted
   * bake, answers `unavailable` (`busy`) while a bake is active, and stops when `abortFlag` is set. Optional, as `extCheck`.
   */
  extCount?(request: ExtCountRequest, control?: ExtCountControl): Promise<ExtCountAnswer>;
  /**
   * The generic `ext.view` (RELIX.md section 9.1): asks the viewer that a pack registered for `request.kind` to print a text
   * form of the recipe. It never rejects, runs no bake and answers `unavailable` (`busy`) while one is active. Unlike a check
   * it may load what the pack loads lazily (the engine). Optional, as `extCheck`.
   */
  extView?(request: ExtViewRequest): Promise<ExtViewAnswer>;
  dispose(): Promise<void>;
}

/** How a count is stopped: a client reads `signal`, the worker's core reads `abortFlag` (the page's shared flag). */
export interface ExtCountControl {
  readonly signal?: AbortLike;
  readonly abortFlag?: Int32Array | null;
}

/** A bundle that a `BakerPackLoader` returns: the loaded packs, and the hook that runs their `activate`. */
export interface BakerPackBundle extends VocabBundle {
  readonly packs: readonly string[];
  /** The implicit conversions of the loaded packs (RECIPES-1.2.md section 6.9); absent for none. */
  readonly conversions?: readonly CatalogueConversion[];
  /** The internal vocabularies of the loaded packs, left out of the catalogue like `INTERNAL_VOCABS`; absent for none. */
  readonly internalVocabs?: readonly string[];
  /** The union of `capabilities.effects` of the loaded packs (PACKS.md section 6.5); absent for none. */
  readonly grants?: readonly string[];
  /** The loaded packs' vocabulary names, each with its owning pack id (`detail.pack` of `E_FORBIDDEN`); absent for none. */
  readonly vocabPacks?: Readonly<Record<string, string>>;
  activate(host: WorkerPackHost): Promise<void>;
}

/**
 * What the baker needs of a pack loader (`PackLoader` of `@forge/packs` has this shape). The worker has no pack
 * knowledge of its own: the app's worker entries create the loader and inject it (PACKS.md section 4.3).
 * It throws `PackInitError` (`@forge/ops`) for a refused list.
 */
export interface BakerPackLoader {
  loadBundle(
    names: readonly string[] | "all" | undefined,
    packs: readonly string[],
  ): Promise<BakerPackBundle>;
}

export interface BakerCoreOptions {
  /**
   * The vocabulary loader of a baker without packs. `worker-web.ts` passes `loadBundleVite` (`@forge/ops/vite`),
   * `worker-node.ts` and Node tests pass `loadBundleNode` (`@forge/ops/node`); tests may wrap either to add fixture
   * vocabularies. Required unless `packLoader` is given.
   */
  readonly loadBundle?: LoadBundleFn;
  /**
   * The pack loader (PACKS.md section 4.3). When present it serves every `init`, with or without packs, and `loadBundle`
   * is not used. Without it, an `init` that names a pack fails with `unknown-pack`.
   */
  readonly packLoader?: BakerPackLoader;
  /**
   * True when whatever runs this core can terminate it, so that an untrusted bake of a recipe that needs a hard
   * kill may proceed (`E_UNSAFE_HOST` otherwise, RECIPES.md section 8.2 step 3). Default false. The worker
   * entries set it: their host (`BakerClient`) owns the watchdog.
   */
  readonly hardKill?: boolean;
  /**
   * Test hook. The baker checks the literal tab names of `input:tab` and `relix:input` steps against the bake's
   * inputs before any step runs (RECIPES-1.2.md section 7.4, layer 2). False leaves only the primitive's own
   * check, which gives the same error after the steps before it have run. Default true.
   */
  readonly earlyInputCheck?: boolean;
}

export type CreateBakerCoreFn = (options?: BakerCoreOptions) => Baker;

// ---------------------------------------------------------------------------------------------
// Message protocol (RECIPES.md section 8.4)
// ---------------------------------------------------------------------------------------------

export type ClientMessage =
  | {
      readonly type: "init";
      readonly reqId: number;
      readonly protocol: typeof PROTOCOL_VERSION;
      readonly init: BakerInit;
    }
  | {
      readonly type: "bake";
      readonly id: number;
      readonly recipe: unknown;
      /** Transferred: the worker owns this buffer. */
      readonly input: ArrayBuffer;
      /** Transferred as well. Absent when the bake has no named inputs. */
      readonly inputs?: readonly WireInput[];
      readonly options: SerialBakeOptions;
      /** A `SharedArrayBuffer` of 4 bytes, present only when the page is cross-origin isolated. Element 0 nonzero means cancel. */
      readonly abort?: SharedArrayBuffer;
    }
  | { readonly type: "step"; readonly id: number }
  | { readonly type: "continue"; readonly id: number }
  | { readonly type: "cancel"; readonly id: number }
  | { readonly type: "dispose" }
  /** An `ext.check` request (additive to protocol 2). `reqId` is the client's own counter. */
  | { readonly type: "ext.check"; readonly reqId: number; readonly request: ExtCheckRequest }
  /**
   * An `ext.count` request (additive to protocol 2). `abort` is as that of a bake: present only when the page is
   * cross-origin isolated, element 0 nonzero means stop.
   */
  | {
      readonly type: "ext.count";
      readonly reqId: number;
      readonly request: ExtCountRequest;
      readonly abort?: SharedArrayBuffer;
    }
  /** An `ext.view` request (additive to protocol 2). */
  | { readonly type: "ext.view"; readonly reqId: number; readonly request: ExtViewRequest };

export type WorkerMessage =
  | { readonly type: "ready"; readonly reqId: number; readonly info: InitInfo }
  | { readonly type: "init-error"; readonly reqId: number; readonly error: BakeError }
  | { readonly type: "event"; readonly id: number; readonly event: BakeEvent }
  /** `result.output` bytes (and `partial` bytes) are in a buffer that is transferred. */
  | { readonly type: "result"; readonly id: number; readonly result: BakeResult }
  | { readonly type: "fatal"; readonly message: string }
  | { readonly type: "ext.checked"; readonly reqId: number; readonly answer: ExtCheckAnswer }
  | { readonly type: "ext.counted"; readonly reqId: number; readonly answer: ExtCountAnswer }
  | { readonly type: "ext.viewed"; readonly reqId: number; readonly answer: ExtViewAnswer };

/** A two-way message channel as the worker side sees it. A `MessagePort`, a `DedicatedWorkerGlobalScope` and a `worker_threads` port all fit through a thin adapter. */
export interface WorkerPort {
  postMessage(message: WorkerMessage, transfer?: ArrayBuffer[]): void;
  onMessage(handler: (message: ClientMessage) => void): void;
}

/** The client side of a worker: a `Worker`, or a `worker_threads` `Worker`, behind a thin adapter. */
export interface WorkerHost {
  postMessage(message: ClientMessage, transfer?: ArrayBuffer[]): void;
  onMessage(handler: (message: WorkerMessage) => void): void;
  /** A script error or an unexpected exit of the worker. */
  onError(handler: (error: { readonly message: string }) => void): void;
  /** Stop the worker immediately and for good. */
  terminate(): void;
}

export type HostFactory = () => WorkerHost;

/** `attachBakerCore(port, core)`: run the message loop of a worker on top of a core. */
export type AttachBakerCoreFn = (port: WorkerPort, core: Baker) => void;

// ---------------------------------------------------------------------------------------------
// The main-thread client (RECIPES.md section 8.7)
// ---------------------------------------------------------------------------------------------

export interface BakerClientOptions {
  /** Creates a fresh worker; called again after the watchdog terminated one. */
  readonly host: HostFactory;
  /** Default `WATCHDOG_DEFAULTS.cancelGraceMs`. */
  readonly cancelGraceMs?: number;
  /** Default `WATCHDOG_DEFAULTS.deadlineGraceMs`. */
  readonly deadlineGraceMs?: number;
  /**
   * How long an `init` may take before the client terminates the worker and rejects it (PACKS.md section 4.2, PK21).
   * Default `DEFAULT_INIT_TIMEOUT_MS` (20,000). `Infinity` or 0 turns the deadline off.
   */
  readonly initTimeoutMs?: number;
  /** Use a `SharedArrayBuffer` abort flag when available. Default true. */
  readonly sharedAbort?: boolean;
}

/** The part of an `AbortSignal` that `extCheck` uses (the package builds without the DOM library). */
export interface AbortLike {
  readonly aborted: boolean;
  addEventListener(type: "abort", listener: () => void, options?: { once?: boolean }): void;
  removeEventListener(type: "abort", listener: () => void): void;
}

/** A `Baker` backed by a worker. `hardKill` is true. */
export interface BakerClient extends Baker {
  readonly hardKill: true;
  /** As `Baker.extCheck`, plus an abort: an aborted request answers `unavailable` (`aborted`) and its reply is dropped. */
  extCheck(request: ExtCheckRequest, signal?: AbortLike): Promise<ExtCheckAnswer>;
  /**
   * As `Baker.extCount`, plus an abort: an aborted count stops the engine through the shared flag (the worker is ended if it
   * does not stop in time) and answers `unavailable` (`aborted`). A bake that starts aborts a count that is running.
   */
  extCount(request: ExtCountRequest, control?: ExtCountControl): Promise<ExtCountAnswer>;
  /** As `Baker.extView`, plus an abort: an aborted request answers `unavailable` (`aborted`) and its reply is dropped. */
  extView(request: ExtViewRequest, signal?: AbortLike): Promise<ExtViewAnswer>;
}

export type CreateBakerClientFn = (options: BakerClientOptions) => BakerClient;

// ---------------------------------------------------------------------------------------------
// Op test vectors (RECIPES.md section 9)
// ---------------------------------------------------------------------------------------------

export interface VectorEncoded {
  readonly value: string;
  readonly enc: EncodingName;
}

export type VectorParamValue = number | string | boolean | VectorEncoded;

export type VectorExpect =
  /** The output, as bytes (a `str` output is UTF-8 encoded), equals these bytes. */
  | VectorEncoded
  /** A bake failure. Parameter constraint violations are caught by the recipe validator first, so they are `E_RECIPE_INVALID`. */
  | { readonly error: BakeErrorCode }
  /** The output rendered as JSON: bool, int, num, str as themselves; list as array; record as object; bytes as `{"$bytes": "<hex>"}`. */
  | { readonly json: unknown };

/** An `op` step of a vector's `setup`, `finish` or lane (RECIPES-1.2.md section 10.2): an op, its params, no `disabled`. */
export interface VectorStep {
  readonly kind: "op";
  readonly op: string;
  readonly params?: Readonly<Record<string, unknown>>;
  readonly [slot: string]: unknown;
}

/** A slot lane of a vector: `op` steps only. */
export interface VectorLane {
  readonly steps: readonly VectorStep[];
}

/** A named tab of a vector's bake (RECIPES-1.2.md section 7). */
export interface VectorInput {
  readonly name: string;
  readonly value: string;
  readonly enc: EncodingName;
}

/** One line of `packages/ops/vocab/<vocab>.test.json`. */
export interface OpTestVector {
  readonly name?: string;
  /** Where the expected value comes from (standard, RFC section, hand-computed). */
  readonly ref?: string;
  readonly op: string;
  /** Parameters by name; omitted ones take the op's defaults. */
  readonly params: Readonly<Record<string, VectorParamValue>>;
  readonly input: VectorEncoded;
  readonly expect: VectorExpect;
  /** Up to 8 op steps run before the op under test, on `input` (RECIPES-1.2.md section 10.2). */
  readonly setup?: readonly VectorStep[];
  /** Up to 8 op steps run after the op under test. */
  readonly finish?: readonly VectorStep[];
  /** Named tabs for the bake. */
  readonly inputs?: readonly VectorInput[];
  /** The slots of the op under test when it is a slot op (RECIPES-1.2.md section 4). `base` is for base-and-step ops. */
  readonly pipe?: "left" | "right" | "base";
  readonly left?: VectorLane;
  readonly right?: VectorLane;
  readonly base?: VectorLane;
  readonly step?: VectorLane;
}

export interface VectorFailure {
  readonly file: string;
  readonly index: number;
  readonly name: string;
  readonly message: string;
}

export interface VectorReport {
  readonly total: number;
  readonly passed: number;
  readonly failures: readonly VectorFailure[];
  /** Catalogue ops with no vector at all. */
  readonly uncovered: readonly string[];
}

// ---------------------------------------------------------------------------------------------
// Functions of the package (RECIPES.md section 11.5)
// ---------------------------------------------------------------------------------------------

/** `effectiveLimits(trust, limits?)` in `limits.ts`: the one place limits are merged (RECIPES.md section 8.6). */
export type EffectiveLimitsFn = (trust: Trust, limits?: Partial<Limits>) => Limits;

/** `renderValue(value)` in `render.ts`. */
export type RenderValueFn = (value: Value) => OutputValue;

/** `outputToJson(output)` in `render.ts`: the vector JSON rendering (RECIPES.md section 9.1). */
export type OutputToJsonFn = (output: OutputValue) => unknown;

/** `stripTimings(result)` in `render.ts`: zero `elapsedMs`, every `steps[i].ms` and the `id`, for comparing results across hosts. */
export type StripTimingsFn = (result: BakeResult) => BakeResult;

/** `createBakerCore(options)` and `createInProcessBaker(options)`: the same engine; `hardKill` is false. */
export type CreateInProcessBakerFn = (options: BakerCoreOptions) => Baker;

/** The part of a `Worker` that `createWebWorkerHost` uses. */
export interface WebWorkerLike {
  postMessage(message: unknown, transfer: ArrayBuffer[]): void;
  terminate(): void;
  addEventListener(type: "message", listener: (event: { readonly data: unknown }) => void): void;
  addEventListener(type: "error", listener: (event: { readonly message?: string }) => void): void;
}

export type CreateWebWorkerHostFn = (create: () => WebWorkerLike) => WorkerHost;

export interface NodeWorkerHostOptions {
  /** Test hook: module URLs whose `primitives` export is appended to the bundle in the worker. */
  readonly extraPrimitiveModules?: readonly string[];
}

export type CreateNodeWorkerHostFn = (options?: NodeWorkerHostOptions) => WorkerHost;

/** Message shape guards in `protocol.ts`. */
export type IsClientMessageFn = (value: unknown) => value is ClientMessage;
export type IsWorkerMessageFn = (value: unknown) => value is WorkerMessage;

export interface RunOpVectorsOptions {
  readonly baker: Baker;
  readonly catalogue: {
    readonly version: string;
    readonly ops: readonly { readonly qname: string; readonly aliases: readonly string[] }[];
  };
  /** Parsed `<vocab>.test.json` files by file name. */
  readonly files: Readonly<Record<string, readonly OpTestVector[]>>;
}

export type RunOpVectorsFn = (options: RunOpVectorsOptions) => Promise<VectorReport>;
