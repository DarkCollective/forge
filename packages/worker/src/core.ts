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
 * The bake engine (RECIPES.md section 8.2): validate, compile, load, run, attribute. The same code runs
 * in process and behind the worker protocol.
 */
import {
  CAPABILITY_EFFECTS,
  REDACTED,
  bytes as bytesValue,
  formatErrorMessage,
  isForgeError,
} from "@forge/lang";
import type {
  CompiledWord,
  EffectLabel,
  ForgeErrorShape,
  ForgeRuntime,
  RunResult,
  StepEvent,
  Value,
  FlWordEntry,
} from "@forge/lang";
import {
  assembleRuntime,
  buildCatalogue,
  buildChecks,
  createVariableSession,
  noSuchInputDetail,
  noSuchInputMessage,
  noSuchVariableDetail,
  noSuchVariableMessage,
  provideInputHost,
  provideMagicHost,
  createCodeHost,
  provideCodeHost,
  provideVariableHost,
} from "@forge/ops";
import { PackInitError } from "@forge/ops";
import type {
  BakeContext,
  Catalogue,
  ExtCheckAnswer,
  ExtCheckRequest,
  ExtCountAnswer,
  ExtCountContext,
  ExtCountRequest,
  ExtViewAnswer,
  ExtViewRequest,
  StepOutputContext,
  VariableChanges,
  VocabBundle,
  WorkerPackHost,
} from "@forge/ops";
import {
  attributeError,
  compileRecipe,
  inputNames,
  isRegisterRef,
  recipeNeedsHardKill,
  registerInfo,
  registersInScope,
  resolveStepIps,
  validateRecipe,
  variableUses,
} from "@forge/recipe";
import type { Recipe, RecipeIssue, Step, StepIpMap, StepLine } from "@forge/recipe";
import { checkBakeInputs } from "./inputs.js";
import { effectiveLimits } from "./limits.js";
import { createRunMagicHost } from "./magic/host.js";
import type { MagicEnvironment } from "./magic/host.js";
import { outputInfo, renderValue } from "./render.js";
import { InitError, PROGRESS_INTERVAL_MS, PROTOCOL_VERSION } from "./types.js";
import type {
  Baker,
  BakeCoercion,
  BakeError,
  BakeErrorCode,
  BakeEvent,
  BakeOptions,
  BakeResult,
  BakerCoreOptions,
  BakerInit,
  BakerPackBundle,
  ExtCountControl,
  InitInfo,
  OutputValue,
  RegisterView,
  StepImplicit,
  StepOutputInfo,
  StepReport,
} from "./types.js";

/** A bundle with the packs it loaded; `activate` only a pack loader provides. */
type Loaded = VocabBundle & {
  readonly packs: readonly string[];
  readonly conversions?: BakerPackBundle["conversions"];
  readonly internalVocabs?: BakerPackBundle["internalVocabs"];
  readonly grants?: BakerPackBundle["grants"];
  readonly vocabPacks?: BakerPackBundle["vocabPacks"];
  readonly activate?: BakerPackBundle["activate"];
};

type ExtChecker = (request: ExtCheckRequest) => ExtCheckAnswer | Promise<ExtCheckAnswer>;

type ExtViewer = (request: ExtViewRequest) => ExtViewAnswer | Promise<ExtViewAnswer>;

type ExtCounter = (
  request: ExtCountRequest,
  context: ExtCountContext,
) => ExtCountAnswer | Promise<ExtCountAnswer>;

type OutputPreparer = (payload: unknown, context: StepOutputContext) => void | Promise<void>;

type BakeHook = (bake: BakeContext) => (() => void) | void;

/**
 * The effect labels a run denies (PACKS.md section 6.5): the capabilities that no enabled pack requests, plus the caller's.
 * `granted` is the union of `capabilities.effects` of the enabled packs. Sorted, without duplicates.
 */
export function computeDeny(
  granted: readonly string[],
  extra: readonly EffectLabel[] = [],
): EffectLabel[] {
  const deny = new Set<EffectLabel>(extra);
  for (const label of CAPABILITY_EFFECTS) if (!granted.includes(label)) deny.add(label);
  return [...deny].sort();
}

interface Ready {
  /** The union of `capabilities.effects` of the enabled packs (PACKS.md section 6.5). */
  readonly grants: readonly string[];
  /** Vocabulary name to owning pack id, for `detail.pack` of `E_FORBIDDEN` (section 6.6). */
  readonly vocabPacks: Readonly<Record<string, string>>;
  readonly runtime: ForgeRuntime;
  readonly catalogue: Catalogue;
  /** The internal vocabularies of the loaded packs (left out of the catalogue). */
  readonly internalVocabs: readonly string[];
  readonly info: InitInfo;
  /** What the packs registered with `WorkerPackHost.onBake` (PACKS.md section 4.5). */
  readonly hooks: readonly BakeHook[];
  /** What the packs registered with `WorkerPackHost.onExtCheck`, by kind. */
  readonly extCheckers: ReadonlyMap<string, ExtChecker>;
  /** What the packs registered with `WorkerPackHost.onExtCount`, by kind. */
  readonly extCounters: ReadonlyMap<string, ExtCounter>;
  /** What the packs registered with `WorkerPackHost.onExtView`, by kind. */
  readonly extViewers: ReadonlyMap<string, ExtViewer>;
  /** What the packs registered with `WorkerPackHost.onStepOutput`, by kind. */
  readonly outputPreparers: ReadonlyMap<string, OutputPreparer>;
}

type Resume = "step" | "continue" | "cancel";

interface Active {
  readonly controller: AbortController;
  readonly done: Promise<void>;
  resume: ((choice: Resume) => void) | null;
}

type Outcome =
  | { ok: true; output: OutputValue; variables?: VariableChanges }
  | { ok: false; error: BakeError; partial?: OutputValue };

interface FinishExtra {
  steps?: StepReport[];
  coercions?: BakeCoercion[];
  coercionsTruncated?: boolean;
  vmSteps?: number;
  effects?: BakeResult["stats"]["effects"];
}

type Finish = (outcome: Outcome, extra: FinishExtra) => BakeResult;

/** The private readers are an implementation detail: an error names the public word (section 7.4). */
const PUBLIC_WORDS: ReadonlyMap<string, string> = new Map([
  ["input:_read", "input:tab"],
  ["var:_rcl", "var:rcl"],
]);

const TOP_LEVEL = /^\/steps\/\d+$/;

/** A plain object whose own properties are all data properties: reading it runs no user code. */
function isDataRecord(v: unknown): v is Record<string, unknown> {
  if (typeof v !== "object" || v === null || Array.isArray(v)) return false;
  const proto = Object.getPrototypeOf(v) as unknown;
  if (proto !== Object.prototype && proto !== null) return false;
  return Reflect.ownKeys(v).every((k) => {
    const d = Object.getOwnPropertyDescriptor(v, k);
    return typeof k === "string" && d !== undefined && "value" in d;
  });
}

function errorMessage(e: unknown): string {
  if (isForgeError(e)) return formatErrorMessage(e);
  return e instanceof Error ? e.message : String(e);
}

function bakeError(
  code: BakeErrorCode,
  message: string,
  extra: Partial<Omit<BakeError, "code" | "message">> = {},
): BakeError {
  return { code, message, path: null, word: null, detail: {}, ...extra };
}

/** Op step paths mapped to their canonical op names (enabled steps only), and every op name used. */
function collectOps(
  steps: readonly Step[],
  prefix: string,
  disabled: ReadonlyMap<string, boolean>,
  aliases: ReadonlyMap<string, string>,
  out: Map<string, string>,
): void {
  steps.forEach((step, i) => {
    const path = `${prefix}/${i}`;
    if (step.kind === "comment" || disabled.get(path) === true) return;
    if (step.kind === "op") out.set(path, aliases.get(step.op) ?? step.op);
    else if (step.kind === "if") {
      collectOps(step.then, `${path}/then`, disabled, aliases, out);
      collectOps(step.else ?? [], `${path}/else`, disabled, aliases, out);
    } else if (
      step.kind === "fork" ||
      step.kind === "subsection" ||
      step.kind === "repeat" ||
      step.kind === "register"
    ) {
      collectOps(step.steps, `${path}/steps`, disabled, aliases, out);
    }
  });
}

/**
 * The implicit conversions of each step (RECIPES-1.2.md section 6.9), from `StepLine.implicit` (the lines the
 * compiler inserted, each naming its op) and the conversions of the catalogue (which say what the op converts).
 * A conversion with no entry in the catalogue is left out. Empty for a recipe the compiler inserted nothing into.
 */
export function implicitOf(
  lines: readonly StepLine[],
  catalogue: Catalogue,
): ReadonlyMap<string, readonly StepImplicit[]> {
  const out = new Map<string, readonly StepImplicit[]>();
  const byOp = new Map((catalogue.conversions ?? []).map((c) => [c.op, c] as const));
  if (byOp.size === 0) return out;
  for (const line of lines) {
    const inserted = (line as { implicit?: readonly { readonly op: string }[] }).implicit;
    if (inserted === undefined) continue;
    const list: StepImplicit[] = [];
    for (const { op } of inserted) {
      const c = byOp.get(op);
      if (c !== undefined) list.push({ op, from: c.from, to: c.to });
    }
    if (list.length > 0) out.set(line.path, list);
  }
  return out;
}

/** An op step, or the op test of an `if` step, with the registers that supply its parameters. */
interface RefStep {
  readonly op: string;
  /** Parameter name to register name. */
  readonly refs: ReadonlyMap<string, string>;
}

/** Steps (by path) that supply at least one parameter by register reference (RECIPES-1.1.md section 2.5). */
function collectRefs(steps: readonly Step[], prefix: string, out: Map<string, RefStep>): void {
  const refsOf = (
    op: string,
    params: Readonly<Record<string, unknown>> | undefined,
  ): RefStep | null => {
    const refs = new Map<string, string>();
    for (const [name, value] of Object.entries(params ?? {})) {
      if (isRegisterRef(value)) refs.set(name, value.ref);
    }
    return refs.size === 0 ? null : { op, refs };
  };
  steps.forEach((step, i) => {
    const path = `${prefix}/${i}`;
    if (step.kind === "op") {
      const found = refsOf(step.op, step.params);
      if (found !== null) out.set(path, found);
    } else if (step.kind === "if") {
      if (step.test.kind === "op") {
        const found = refsOf(step.test.op, step.test.params);
        if (found !== null) out.set(path, found);
      }
      collectRefs(step.then, `${path}/then`, out);
      collectRefs(step.else ?? [], `${path}/else`, out);
    } else if (
      step.kind === "fork" ||
      step.kind === "subsection" ||
      step.kind === "repeat" ||
      step.kind === "register"
    ) {
      collectRefs(step.steps, `${path}/steps`, out);
    }
  });
}

/** Everything a running bake accumulates: step timings, the step log, progress. */
class Tracker {
  readonly reports = new Map<string, { ms: number; runs: number; out?: StepOutputInfo }>();
  private readonly open: { path: string; t0: number }[] = [];
  private readonly log: { step: number; path: string | null }[] = [];
  private logFullAt: number | null = null;
  private lastPath: string | null = null;
  private done = 0;
  private lastProgress = -Infinity;

  constructor(
    private readonly maxLog: number,
    private readonly total: number,
  ) {}

  start(path: string, now: number): void {
    this.open.push({ path, t0: now });
    const r = this.reports.get(path) ?? { ms: 0, runs: 0 };
    r.runs++;
    // Only the last run reports what it left, and only when that run finished (RECIPES-1.2.md section 7.5).
    delete r.out;
    this.reports.set(path, r);
    this.lastPath = path;
  }

  end(path: string, now: number, out?: StepOutputInfo): void {
    let i = this.open.length - 1;
    while (i >= 0 && (this.open[i] as { path: string }).path !== path) i--;
    if (i < 0) return;
    this.closeFrom(i, now);
    const report = this.reports.get(path);
    if (out !== undefined && report !== undefined) report.out = out;
    if (TOP_LEVEL.test(path)) this.done++;
  }

  closeAll(now: number): void {
    this.closeFrom(0, now);
  }

  /**
   * A run that ended normally has finished every top-level step: the ones a `return` skipped never started,
   * and the ones it left open never got their `ends` event (RECIPES-1.1.md section 3.5, CR138).
   */
  completeTopLevel(): void {
    this.done = this.total;
  }

  private closeFrom(i: number, now: number): void {
    for (const o of this.open.splice(i)) {
      (this.reports.get(o.path) as { ms: number }).ms += now - o.t0;
    }
  }

  /** Called after an event's ends and starts: records the innermost open step at this VM step. */
  mark(step: number): void {
    if (this.log.length >= this.maxLog) {
      this.logFullAt ??= step;
      return;
    }
    this.log.push({ step, path: this.open.at(-1)?.path ?? null });
  }

  /** The innermost open step at VM step `step`, or null (none open, or the log was full). */
  pathAt(step: number): string | null {
    if (this.logFullAt !== null && step >= this.logFullAt) return null;
    let lo = 0;
    let hi = this.log.length;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if ((this.log[mid] as { step: number }).step <= step) lo = mid + 1;
      else hi = mid;
    }
    /* v8 ignore next -- the first log entry is the first instruction of the first step */
    return lo === 0 ? null : (this.log[lo - 1] as { path: string | null }).path;
  }

  lastStepPath(): string | null {
    return this.lastPath;
  }

  progress(id: number, vmSteps: number, t0: number, now: number, force: boolean): BakeEvent | null {
    if (!force && now - this.lastProgress < PROGRESS_INTERVAL_MS) return null;
    this.lastProgress = now;
    return {
      type: "progress",
      id,
      path: this.lastPath,
      done: this.done,
      total: this.total,
      vmSteps,
      elapsedMs: now - t0,
    };
  }
}

export function createBakerCore(options: BakerCoreOptions): Baker {
  const hardKill = options.hardKill === true;
  let ready: Ready | null = null;
  let active: Active | null = null;
  let epoch = 0;
  let nextId = 1;
  let tail: Promise<unknown> = Promise.resolve();
  // The Magic engine of `magic:magic` runs on a baker of its own (see magic/host.ts), made on first use.
  let lastInit: BakerInit = {};
  let nested: Promise<Baker> | null = null;
  let environment: { readonly of: Ready; readonly value: MagicEnvironment } | null = null;

  function dropNested(): void {
    const old = nested;
    nested = null;
    environment = null;
    void old?.then(
      (b) => b.dispose(),
      () => undefined,
    );
  }

  function nestedBaker(): Promise<Baker> {
    if (nested === null) {
      const made = (async () => {
        const baker = createBakerCore({
          ...(options.loadBundle === undefined ? {} : { loadBundle: options.loadBundle }),
          ...(options.packLoader === undefined ? {} : { packLoader: options.packLoader }),
          hardKill,
        });
        await baker.init(lastInit);
        return baker;
      })();
      nested = made;
      made.catch(() => {
        if (nested === made) nested = null;
      });
    }
    return nested;
  }

  function magicEnvironment(): MagicEnvironment {
    if (ready === null) throw new Error("the runner has not been initialised");
    if (environment?.of !== ready) {
      environment = {
        of: ready,
        value: {
          catalogue: ready.catalogue,
          checks: buildChecks(ready.runtime, ready.catalogue, {
            internalVocabs: ready.internalVocabs,
          }).ops,
        },
      };
    }
    return environment.value;
  }

  function cancelActive(): Promise<void> {
    if (active === null) return Promise.resolve();
    active.controller.abort();
    active.resume?.("cancel");
    return active.done;
  }

  /** The bundle for an `init`: through the pack loader when there is one, else the plain loader (core only). */
  async function bundleFor(
    names: readonly string[] | "all",
    packs: readonly string[],
  ): Promise<Loaded> {
    if (options.packLoader !== undefined) return options.packLoader.loadBundle(names, packs);
    const first = packs[0];
    if (first !== undefined) {
      throw new PackInitError("unknown-pack", `unknown pack '${first}': this runner has no packs`, {
        pack: first,
      });
    }
    if (options.loadBundle === undefined) {
      throw new Error("the runner was created with neither loadBundle nor packLoader");
    }
    return { ...(await options.loadBundle(names)), packs: [] };
  }

  async function init(request: BakerInit = {}): Promise<InitInfo> {
    await cancelActive();
    ready = null;
    dropNested();
    try {
      const vocabs = request.vocabs ?? "all";
      const packs = request.packs ?? [];
      const names = vocabs === "all" ? "all" : [...new Set([...vocabs, "recipe"])];
      const bundle = await bundleFor(names, packs);
      const runtime = assembleRuntime(
        bundle,
        request.units === undefined ? {} : { units: request.units },
      );
      // The conversions of the packs go into the catalogue, so the compiler can insert them and the step report can name
      // them (RECIPES-1.2.md section 6.9). A conversion whose word is not in this bundle's vocabularies is left out.
      const conversions = (bundle.conversions ?? []).filter((c) =>
        bundle.vocabs.includes(c.op.slice(0, c.op.indexOf(":"))),
      );
      const catalogue = buildCatalogue(runtime, {
        bundleVocabs: bundle.vocabs,
        conversions,
        ...(bundle.internalVocabs === undefined ? {} : { internalVocabs: bundle.internalVocabs }),
      });
      const hooks: BakeHook[] = [];
      const extCheckers = new Map<string, ExtChecker>();
      const extCounters = new Map<string, ExtCounter>();
      const extViewers = new Map<string, ExtViewer>();
      const outputPreparers = new Map<string, OutputPreparer>();
      if (bundle.activate !== undefined) {
        const host: WorkerPackHost = {
          runtime,
          catalogue,
          enabledPacks: [...packs],
          onBake: (start) => void hooks.push(start),
          onExtCheck: (kind, check) => void extCheckers.set(kind, check),
          onExtCount: (kind, count) => void extCounters.set(kind, count),
          onExtView: (kind, view) => void extViewers.set(kind, view),
          onStepOutput: (kind, prepare) => void outputPreparers.set(kind, prepare),
        };
        await bundle.activate(host);
      }
      const info: InitInfo = {
        protocol: PROTOCOL_VERSION,
        catalogueVersion: catalogue.version,
        vocabs: bundle.vocabs,
        packs: bundle.packs,
      };
      ready = {
        grants: bundle.grants ?? [],
        vocabPacks: bundle.vocabPacks ?? {},
        runtime,
        catalogue,
        internalVocabs: bundle.internalVocabs ?? [],
        info,
        hooks,
        extCheckers,
        extCounters,
        extViewers,
        outputPreparers,
      };
      lastInit = request;
      return info;
    } catch (e) {
      if (e instanceof InitError) throw e;
      // A refused pack list is a protocol error with a reason (PACKS.md section 4.2); anything else is internal.
      if (e instanceof PackInitError) {
        throw new InitError(
          "E_PROTOCOL",
          e.message,
          { reason: e.reason, ...e.detail },
          { cause: e },
        );
      }
      throw new Error(errorMessage(e), { cause: e });
    }
  }

  async function runBake(
    id: number,
    myEpoch: number,
    recipe: unknown,
    input: Uint8Array,
    opts: BakeOptions,
  ): Promise<BakeResult> {
    const t0 = performance.now();
    const trust = opts.trust ?? "untrusted";
    const limits = effectiveLimits(trust, opts.limits);
    const emit = (event: BakeEvent): void => {
      try {
        opts.onEvent?.(event);
      } catch {
        // A faulty listener must not break the bake.
      }
    };
    let warnings: readonly RecipeIssue[] = [];
    const finish = (outcome: Outcome, extra: FinishExtra = {}): BakeResult => ({
      id,
      ...outcome,
      steps: extra.steps ?? [],
      coercions: extra.coercions ?? [],
      coercionsTruncated: extra.coercionsTruncated ?? false,
      warnings,
      stats: {
        elapsedMs: performance.now() - t0,
        vmSteps: extra.vmSteps ?? 0,
        effects: extra.effects ?? [],
      },
    });
    const failed = (code: BakeErrorCode, message: string, e: Partial<BakeError> = {}): BakeResult =>
      finish({ ok: false, error: bakeError(code, message, e) });

    if (myEpoch !== epoch) return failed("E_ABORTED", "superseded by a newer run");
    if (ready === null) return failed("E_NOT_READY", "the runner has not been initialised");
    const { runtime, catalogue, hooks } = ready;

    // A bad request: no step runs and the recipe is not looked at (RECIPES-1.2.md section 7.2).
    const badInputs = checkBakeInputs(opts.inputs, input.length, limits.maxTotalBytes);
    if (badInputs !== null) return finish({ ok: false, error: badInputs });

    // v1.4: the pipeline's own `options` are checked for shape here and applied to the run. The baker's catalogue does not
    // declare the packs' options (the page validated them against the manifests), so the member is taken out before the
    // catalogue check. A pipeline with an accessor is left whole, and the validator reports the accessor.
    let pipeline: unknown = recipe;
    let pipelineOptions: Readonly<Record<string, string | number | boolean>> = {};
    if (isDataRecord(recipe) && Object.hasOwn(recipe, "options")) {
      const shape = validateRecipe({ forge: 1, options: recipe.options, steps: [] });
      if (!shape.ok) {
        return failed("E_RECIPE_INVALID", "the pipeline is not valid", { issues: shape.issues });
      }
      pipelineOptions = { ...(recipe.options as Record<string, string | number | boolean>) };
      pipeline = Object.fromEntries(Object.entries(recipe).filter(([k]) => k !== "options"));
    }
    const runOptions = { ...pipelineOptions, ...opts.options };
    const validation = validateRecipe(pipeline, catalogue, { pins: opts.pins ?? "warn" });
    if (!validation.ok) {
      return failed("E_RECIPE_INVALID", "the pipeline is not valid", { issues: validation.issues });
    }
    // The baker's catalogue is partial under closure loading (PACKS.md section 5.4), so its version is no one's stamp:
    // the page validated the recipe against the full catalogue and owns this warning.
    warnings = validation.issues.filter((i) => i.code !== "catalogue-mismatch");
    // The early tab check (section 7.4, layer 2): the first literal tab name that the bake does not have fails it
    // before any step runs, with the error that the primitive would give.
    if (options.earlyInputCheck !== false) {
      const have = new Set((opts.inputs ?? []).map((i) => i.name));
      const missing = inputNames(validation.recipe).find((n) => !have.has(n.name));
      if (missing !== undefined) {
        return failed("E_PARAM_INVALID", noSuchInputMessage(missing.name), {
          path: missing.path,
          word: "input:tab",
          detail: noSuchInputDetail(
            missing.name,
            (opts.inputs ?? []).map((i) => i.name),
          ),
        });
      }
    }
    // The same check for the kept variables, which a step before may have stored.
    if (options.earlyInputCheck !== false) {
      const names = (opts.variables ?? []).map((v) => v.name);
      const have = new Set(names);
      for (const use of variableUses(validation.recipe)) {
        if (use.use === "store") have.add(use.name);
        else if (!have.has(use.name)) {
          return failed("E_PARAM_INVALID", noSuchVariableMessage(use.name, names), {
            path: use.path.replace(/\/test$/, ""),
            word: "var:rcl",
            detail: noSuchVariableDetail(use.name),
          });
        }
      }
    }
    if (trust === "untrusted" && !hardKill && recipeNeedsHardKill(validation.recipe, catalogue)) {
      return failed(
        "E_UNSAFE_HOST",
        "this pipeline needs a host that can stop a run in progress (it uses a regular expression)",
        { detail: { reason: "regex" } },
      );
    }
    const compiled = compileRecipe(validation.recipe, catalogue, { pins: opts.pins ?? "warn" });
    if (!compiled.ok) {
      return failed("E_INTERNAL", "a valid pipeline failed to compile", {
        issues: compiled.issues,
      });
    }

    const controller = new AbortController();
    let resolveDone: () => void = () => undefined;
    const act: Active = {
      controller,
      done: new Promise<void>((resolve) => (resolveDone = resolve)),
      resume: null,
    };
    active = act;
    // The packs' per-bake hooks (PACKS.md section 4.5): started before the first step, ended after the last. A hook that
    // throws is the pack's fault and does not fail the bake.
    const ends: (() => void)[] = [];
    for (const start of hooks) {
      try {
        const end = start({
          signal: controller.signal,
          abortFlag: opts.abortFlag ?? null,
          limits,
          deadlineAt: Number.isFinite(limits.maxMillis) ? Date.now() + limits.maxMillis : null,
        });
        if (typeof end === "function") ends.push(end);
      } catch {
        // Ignored, as a faulty listener is.
      }
    }
    try {
      let map: StepIpMap;
      try {
        runtime.load(compiled.text, {
          unit: "recipe",
          scope: { current: "bake", using: [] },
        });
        const entry = runtime.lookup(compiled.word) as FlWordEntry;
        map = resolveStepIps(compiled.word, compiled.lines, (entry.code as CompiledWord).positions);
      } catch (e) {
        const error = isForgeError(e) ? e : null;
        return failed(error?.code ?? "E_INTERNAL", errorMessage(e), {
          detail: error === null ? {} : (error.toJSON().detail as Record<string, unknown>),
        });
      }
      return await execute(
        act,
        id,
        t0,
        opts,
        compiled.word,
        compiled.lines,
        map,
        limits.maxTraceEntries,
        input,
        validation.recipe,
        finish,
        emit,
        runtime,
        catalogue,
        limits,
        runOptions,
      );
    } finally {
      for (const end of ends.reverse()) {
        try {
          end();
        } catch {
          // Ignored, as above.
        }
      }
      active = null;
      resolveDone();
    }
  }

  async function execute(
    act: Active,
    id: number,
    t0: number,
    opts: BakeOptions,
    word: string,
    lines: readonly StepLine[],
    map: StepIpMap,
    maxLog: number,
    input: Uint8Array,
    recipe: Recipe,
    finish: Finish,
    emit: (event: BakeEvent) => void,
    runtime: ForgeRuntime,
    catalogue: Catalogue,
    limits: ReturnType<typeof effectiveLimits>,
    runOptions: Readonly<Record<string, string | number | boolean>>,
  ): Promise<BakeResult> {
    const signal = act.controller.signal;
    const outputPreparers = ready?.outputPreparers ?? new Map<string, OutputPreparer>();
    const total = map.steps.filter((s) => TOP_LEVEL.test(s.path)).length;
    const tracker = new Tracker(maxLog, total);
    const byIp = new Map(map.events.map((e) => [e.ip, e]));
    const breakpointOf = new Map(map.steps.map((s) => [s.path, s.breakpoint]));
    const debug = opts.debug;
    let vmStepsSeen = 0;
    let stepping = debug?.startPaused === true;
    let startPending = stepping;

    const secretOf = new Map(registerInfo(recipe, catalogue).map((r) => [r.path, r.secret]));
    // The locals of the recipe word's frames at a pause, innermost first (a register bound in a quotation
    // frame, such as a fork piece, is found there). Read once per pause, before the first await: frames()
    // is valid only during the hook call, and the values are immutable.
    const localsOf = (ev: StepEvent): ReadonlyMap<string, Value> => {
      const found = new Map<string, Value>();
      for (const frame of ev.frames()) {
        if (frame.word !== word) continue;
        for (const l of frame.locals) if (!found.has(l.name)) found.set(l.name, l.value);
      }
      return found;
    };
    const registersAt = (
      path: string,
      locals: ReadonlyMap<string, Value>,
    ): readonly RegisterView[] => {
      const views: RegisterView[] = [];
      for (const r of registersInScope(recipe, path, catalogue)) {
        const value = locals.get(`$${r.name}`) ?? locals.get(r.name);
        if (value === undefined) continue;
        views.push({
          name: r.name,
          path: r.path,
          value:
            r.secret || secretOf.get(r.path) === true
              ? { kind: "other", tag: value.tag, repr: REDACTED }
              : renderValue(value),
        });
      }
      return views;
    };
    const hasRegisters = secretOf.size > 0;

    // `top` and `getLocals` are read from the step event, which is valid during the hook call: before a pack's hook is awaited.
    const pause = async (
      starts: readonly string[],
      top: Value,
      getLocals: () => ReadonlyMap<string, Value>,
    ): Promise<void> => {
      const data = renderValue(top);
      const dataInfo = outputInfo(top);
      let locals: ReadonlyMap<string, Value> | null = null;
      for (const path of starts) {
        const flagged = breakpointOf.get(path) === true;
        if (!stepping && !flagged) continue;
        const reason = startPending ? "start" : flagged ? "breakpoint" : "step";
        startPending = false;
        // The waiter exists before the event goes out, so a listener may resume synchronously.
        const wait = new Promise<Resume>((resolve) => {
          act.resume = resolve;
        });
        let registers: readonly RegisterView[] = [];
        if (hasRegisters) {
          locals ??= getLocals();
          registers = registersAt(path, locals);
        }
        emit({
          type: "paused",
          id,
          path,
          reason,
          data,
          dataInfo,
          ...(registers.length === 0 ? {} : { registers }),
        });
        const choice = await wait;
        act.resume = null;
        if (signal.aborted) return;
        stepping = choice === "step";
        emit({ type: "resumed", id });
      }
    };

    /**
     * The hook a pack registered for the kind of an ext value a step left (R8): awaited before the output information is
     * taken, so that the kind's `schema` can read what it made ready. Absent for any other value. An error is ignored.
     */
    const prepareOutput = (
      top: Value | undefined,
      paths: readonly string[],
    ): Promise<void> | undefined => {
      if (top === undefined || top.tag !== "ext") return undefined;
      const prepare = outputPreparers.get(top.kind);
      if (prepare === undefined) return undefined;
      return (async () => {
        try {
          await prepare(top.v, { paths });
        } catch {
          // A schema that could not be made ready is a schema that is not known.
        }
      })();
    };

    const finishStep = (
      step: number,
      at: { readonly starts: readonly string[]; readonly ends: readonly string[] },
      now: number,
      top: Value | undefined,
      getLocals: () => ReadonlyMap<string, Value>,
    ): void | Promise<void> => {
      if (at.ends.length > 0) {
        // What every step that ends here left: the top of the stack (RECIPES-1.2.md section 7.5).
        const info = top === undefined ? undefined : outputInfo(top);
        for (const path of at.ends) tracker.end(path, now, info);
      }
      for (const path of at.starts) tracker.start(path, now);
      tracker.mark(step);
      const progress = tracker.progress(id, step, t0, now, false);
      if (progress !== null) emit(progress);
      if (debug !== undefined && at.starts.length > 0 && top !== undefined) {
        return pause(at.starts, top, getLocals);
      }
      return undefined;
    };

    const onStep = (ev: StepEvent): void | Promise<void> => {
      if (ev.word !== word) return;
      const at = byIp.get(ev.ip);
      if (at === undefined) return;
      vmStepsSeen = ev.step;
      // The time is taken before a pack prepares the output, so that its work is not charged to the step.
      const now = performance.now();
      const top = ev.stack[ev.stack.length - 1];
      const preparing = at.ends.length > 0 ? prepareOutput(top, at.ends) : undefined;
      if (preparing === undefined) return finishStep(ev.step, at, now, top, () => localsOf(ev));
      // `frames()` is valid only during the hook call, so what a pause may need is read before the wait.
      const locals =
        hasRegisters && debug !== undefined && at.starts.length > 0 ? localsOf(ev) : new Map();
      return preparing.then(() => finishStep(ev.step, at, now, top, () => locals));
    };

    const disabled = new Map(lines.map((l) => [l.path, l.disabled]));
    const aliases = new Map<string, string>();
    for (const op of catalogue.ops) {
      const vocab = op.qname.slice(0, op.qname.indexOf(":"));
      for (const alias of op.aliases) aliases.set(`${vocab}:${alias}`, op.qname);
    }
    const opByPath = new Map<string, string>();
    collectOps(recipe.steps, "/steps", disabled, aliases, opByPath);
    const refSteps = new Map<string, RefStep>();
    collectRefs(recipe.steps, "/steps", refSteps);
    const opNames = new Set(opByPath.values());

    let res: RunResult;
    if (signal.aborted) {
      return finish({ ok: false, error: bakeError("E_ABORTED", "aborted") }, {});
    }
    // `magic:magic` reaches the Magic engine through this host (WP 6.33); it charges the run (magic/host.ts).
    const magicRun = createRunMagicHost(
      { baker: nestedBaker, environment: magicEnvironment },
      { signal, limits, startedAt: t0, steps: () => vmStepsSeen },
    );
    const withdrawMagic = provideMagicHost(signal, magicRun.host);
    // `input:tab` reads the named inputs through this host (section 7.3); a bake with none installs none.
    const named = new Map((opts.inputs ?? []).map((i) => [i.name, i.bytes] as const));
    const withdrawInputs =
      opts.inputs === undefined
        ? (): void => undefined
        : provideInputHost(signal, {
            read: (name) => named.get(name),
            names: () => [...named.keys()],
          });
    // What the run stores stays here until it has succeeded; the host of the bake decides whether to keep it.
    const variables = createVariableSession();
    variables.sync(opts.variables ?? [], [], true);
    const withdrawVariables = provideVariableHost(signal, variables);
    const withdrawCode = provideCodeHost(signal, createCodeHost(runtime));
    try {
      res = await runtime.call(word, [bytesValue(input)], {
        limits,
        ...(Object.keys(runOptions).length === 0 ? {} : { options: runOptions }),
        signal,
        deny: computeDeny(ready?.grants ?? [], opts.deny),
        ...(opts.abortFlag === undefined ? {} : { abortFlag: opts.abortFlag }),
        breakpoints: map.events.map((e) => ({ word, ip: e.ip })),
        onStep,
      });
    } catch (e) {
      return finish({ ok: false, error: bakeError("E_INTERNAL", errorMessage(e)) }, {});
    } finally {
      withdrawMagic();
      withdrawInputs();
      withdrawVariables();
      withdrawCode();
    }

    const end = performance.now();
    // Steps still open at the end (a `return` leaves the `return` and the `if`s around it open) are closed
    // at the end time, as at a failure (RECIPES-1.1.md section 3.5).
    tracker.closeAll(end);
    if (res.ok) tracker.completeTopLevel();
    const last = tracker.progress(id, res.steps, t0, end, true);
    if (last !== null) emit(last);

    const coercions: BakeCoercion[] = [];
    for (const c of res.coercions) {
      if (c.slot !== 0) continue;
      const path = tracker.pathAt(c.step);
      if (path === null ? !opNames.has(c.word) : opByPath.get(path) !== c.word) continue;
      coercions.push({ path, op: c.word, from: c.from, to: c.to });
    }
    const implicit = implicitOf(lines, catalogue);
    const extra = {
      steps: [...tracker.reports].map(([path, r]): StepReport => {
        const conversions = implicit.get(path);
        return {
          path,
          ms: r.ms,
          runs: r.runs,
          ...(r.out === undefined ? {} : { out: r.out }),
          ...(conversions === undefined ? {} : { implicit: conversions }),
        };
      }),
      coercions,
      coercionsTruncated: res.coercions.length >= limits.maxTraceEntries,
      vmSteps: res.steps + magicRun.charge.steps,
      effects: res.effects,
    };
    const top = res.stack[res.stack.length - 1];
    if (res.ok) {
      if (top === undefined) {
        return finish(
          { ok: false, error: bakeError("E_INTERNAL", "the pipeline left no value") },
          extra,
        );
      }
      const changes = variables.commit();
      return finish(
        {
          ok: true,
          output: renderValue(top),
          ...(changes.set.length + changes.removed.length === 0 ? {} : { variables: changes }),
        },
        extra,
      );
    }
    const err: ForgeErrorShape = res.error;
    const { stepPath, ...detail } = err.toJSON().detail as Record<string, unknown>;
    // A pack may name the step whose clause caused the error (RELIX.md section 7.5: an fl error is reported at the step that
    // calls the function, not at the terminal that ran the query). Only a step of this recipe counts; the key is not shown.
    const errPath =
      typeof stepPath === "string" && map.steps.some((s) => s.path === stepPath)
        ? stepPath
        : attributeError(word, err.frames, map);
    // A deferred check of a parameter that a register supplies: name the register (section 2.5).
    const refStep = errPath === null ? undefined : refSteps.get(errPath);
    const param = detail["param"];
    const register =
      refStep !== undefined && typeof param === "string" ? refStep.refs.get(param) : undefined;
    // A denied word of a pack names the pack (PACKS.md section 6.6); the owner comes from the registry, not from the error.
    const owner = err.code === "E_FORBIDDEN" ? ready?.vocabPacks[err.vocab ?? ""] : undefined;
    if (owner !== undefined) detail["pack"] = owner;
    const error = bakeError(err.code, err.message, {
      path: errPath,
      word: PUBLIC_WORDS.get(err.word ?? "") ?? err.word,
      detail: register === undefined ? detail : { ...detail, register },
    });
    return finish(
      { ok: false, error, ...(top === undefined ? {} : { partial: renderValue(top) }) },
      extra,
    );
  }

  function bake(recipe: unknown, input: Uint8Array, opts: BakeOptions = {}): Promise<BakeResult> {
    const myEpoch = ++epoch;
    const id = nextId++;
    void cancelActive();
    const run = tail.then(() => runBake(id, myEpoch, recipe, input, opts));
    tail = run.catch(() => undefined);
    return run;
  }

  function resume(choice: Resume): Promise<void> {
    const r = active?.resume;
    if (r) r(choice);
    return Promise.resolve();
  }

  /**
   * The generic `ext.count` (RELIX.md RQ2). It runs under the limits of an untrusted bake and stops at their time limit, or
   * when `abortFlag` is set. It never competes with a bake: while one is active it is answered `unavailable` (`busy`).
   */
  async function extCount(
    request: ExtCountRequest,
    control: ExtCountControl = {},
  ): Promise<ExtCountAnswer> {
    if (ready === null) return { status: "unavailable", reason: "not-ready" };
    if (active !== null) return { status: "unavailable", reason: "busy" };
    const count = ready.extCounters.get(request.kind);
    if (count === undefined) return { status: "unavailable", reason: "no-counter" };
    const limits = effectiveLimits("untrusted");
    try {
      return await count(request, {
        abortFlag: control.abortFlag ?? null,
        limits,
        deadlineAt: Date.now() + limits.maxMillis,
      });
    } catch (e) {
      return {
        status: "failed",
        code: "E_INTERNAL",
        message: e instanceof Error ? e.message : "the count failed",
      };
    }
  }

  /** The generic `ext.view` (RELIX.md section 9.1). It never competes with a bake: while one is active it is `unavailable`. */
  async function extView(request: ExtViewRequest): Promise<ExtViewAnswer> {
    if (ready === null) return { status: "unavailable", reason: "not-ready" };
    if (active !== null) return { status: "unavailable", reason: "busy" };
    const view = ready.extViewers.get(request.kind);
    if (view === undefined) return { status: "unavailable", reason: "no-viewer" };
    try {
      return await view(request);
    } catch (e) {
      return {
        status: "failed",
        message: e instanceof Error ? e.message : "the text could not be made",
        notes: [],
      };
    }
  }

  async function extCheck(request: ExtCheckRequest): Promise<ExtCheckAnswer> {
    if (ready === null) return { status: "unavailable", reason: "not-ready" };
    if (active !== null) return { status: "unavailable", reason: "busy" };
    const check = ready.extCheckers.get(request.kind);
    if (check === undefined) return { status: "unavailable", reason: "no-checker" };
    try {
      return await check(request);
    } catch {
      return { status: "unavailable", reason: "error" };
    }
  }

  return {
    hardKill,
    init,
    bake,
    extCheck,
    extCount,
    extView,
    step: () => resume("step"),
    continue: () => resume("continue"),
    cancel: cancelActive,
    async dispose() {
      await cancelActive();
      ready = null;
      dropNested();
    },
  };
}
