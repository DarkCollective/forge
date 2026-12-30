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
// The bake controller (UI.md WP 3.6): turns store changes into bakes and bake events into store
// writes. The baker is injected through `createBaker`, so tests use the in-process baker and the
// app uses the Web Worker client (see `web-baker.ts`).
import { catalogueVersionOf } from "@forge/ops";
import { inputNames } from "@forge/recipe";
import type { RecipeIssue } from "@forge/recipe";
import type {
  Baker,
  BakeEvent,
  BakeInput,
  BakeResult,
  DebugOptions,
  ExtCheckAnswer,
  ExtCheckRequest,
  ExtCountAnswer,
  ExtCountRequest,
  ExtViewAnswer,
  ExtViewRequest,
} from "@forge/worker";
import type { Actions, AppStore } from "../state/actions.js";
import { grownRequest, isCovered, neededVocabs } from "./closure.js";
import type { LoadedSet, PackView } from "./closure.js";
import type { AppState } from "../state/types.js";
import { createDebouncer, realTimers } from "./debounce.js";
import type { Timers } from "./debounce.js";
import { isAborted, stepLabel } from "./format.js";
import { bakeUi } from "./ui-state.js";
import { variablesFor } from "./variables.js";
import type { VariableStore } from "../variables/store.js";
import type { Variable, VariableChanges } from "../variables/variable.js";
import type { BakeUiStore } from "./ui-state.js";

export interface BakeControllerDeps {
  readonly store: AppStore;
  readonly actions: Actions;
  readonly createBaker: () => Baker;
  readonly ui?: BakeUiStore;
  /** The enabled packs and the vocabulary map of the build (PACKS.md section 5.3); absent while no pack is wired. */
  readonly packs?: () => PackView;
  /** A pack's worker entry did not load or register (the baker's `init` named it): the pack is off for this session. */
  readonly onPackFailure?: (pack: string, message: string) => void;
  /** The variables of the browser, which the console shares. Without it a pipeline has none. */
  readonly variables?: VariableStore;
  readonly timers?: Timers;
  readonly warn?: (message: string) => void;
}

export interface BakeController {
  /** Create the baker, init it with the user unit and start watching the store. */
  start(): Promise<void>;
  /** Bake now (the Run button), without waiting for the debounce. Only such a run changes the variables. */
  bakeNow(): void;
  /**
   * A whole pipeline was just loaded (from a link, or by accepting the pack offer): the run that the load queued does not
   * wait for the typing pause. It runs nothing that was not already queued, so nothing with auto-run off.
   */
  runLoaded(): void;
  step(): void;
  continue(): void;
  /** Cancel a pending, running or paused bake. */
  cancel(): void;
  /**
   * The generic `ext.check` request to the baker's worker (UI-TOOLKIT.md section 3.5). Never rejects. It is answered
   * `unavailable` while a bake runs or is paused, before the baker is ready, and when the baker has no checks.
   */
  extCheck(request: ExtCheckRequest, signal?: AbortSignal): Promise<ExtCheckAnswer>;
  /**
   * The generic `ext.count` request to the baker's worker (RELIX.md RQ2): the rows of the value that a step left in the last
   * bake. Only on request, never on a bake. Never rejects. It is answered `unavailable` while a bake runs or is paused, and
   * `signal` stops it (the Worker stops the engine through its flag). A bake that starts stops a count that is running.
   */
  extCount(request: ExtCountRequest, signal?: AbortSignal): Promise<ExtCountAnswer>;
  /**
   * The generic `ext.view` request to the baker's worker (RELIX.md section 9.1): a pack prints a text form of the recipe
   * where its engine is. Never rejects. It is answered `unavailable` while a bake runs or is paused, and before the baker is
   * ready. It may load the engine (a few seconds the first time), which a check never does.
   */
  extView(request: ExtViewRequest, signal?: AbortSignal): Promise<ExtViewAnswer>;
  /** Resolves when init and the bake in flight (if any) have finished. For tests. */
  idle(): Promise<void>;
  dispose(): Promise<void>;
}

/** The part of the state that decides what a bake would produce. */
interface Content {
  readonly recipe: AppState["recipe"];
  readonly bytes: Uint8Array | undefined;
  /** The tabs the recipe reads by name (`input:tab`, `relix:input`), each under its tab name. */
  readonly named: readonly BakeInput[];
  readonly userSource: string;
}

interface Trigger extends Content {
  readonly autoBake: boolean;
  readonly catalogueReady: boolean;
  readonly issues: AppState["issues"];
  readonly debug: boolean;
  /** The enabled packs, as one string: a change re-initialises the baker (PACKS.md section 4.7). */
  readonly packsKey: string;
}

/** True when a `relix:parse` step is anywhere in the recipe (lanes, slots and containers included). */
function usesRelixParse(node: unknown): boolean {
  if (Array.isArray(node)) return node.some(usesRelixParse);
  if (typeof node !== "object" || node === null) return false;
  const o = node as Record<string, unknown>;
  if (o["kind"] === "op" && o["op"] === "relix:parse" && o["disabled"] !== true) return true;
  return Object.values(o).some(usesRelixParse);
}

/**
 * The tabs a recipe reads by name (RECIPES-1.2.md section 7.4), in the order the steps read them: the first tab of
 * that name, once. A name that no tab has is left out, so the baker reports it ("no input tab named ...").
 */
export function namedInputsOf(s: Pick<AppState, "recipe" | "inputs">): BakeInput[] {
  const out: BakeInput[] = [];
  // RELIX.md section 3: the free names of a relix:parse expression become tab leaves, bound to input tabs at run. Those
  // names live in expression text that only the engine can read, so such a recipe gets every tab.
  if (usesRelixParse(s.recipe.steps)) {
    for (const t of s.inputs) {
      if (!out.some((i) => i.name === t.name)) out.push({ name: t.name, bytes: t.bytes });
    }
    return out;
  }
  for (const { name } of inputNames(s.recipe)) {
    if (out.some((i) => i.name === name)) continue;
    const tab = s.inputs.find((t) => t.name === name);
    if (tab !== undefined) out.push({ name, bytes: tab.bytes });
  }
  return out;
}

function contentOf(s: AppState): Content {
  return {
    recipe: s.recipe,
    bytes: s.inputs.find((t) => t.id === s.activeInputId)?.bytes,
    named: namedInputsOf(s),
    userSource: s.user.source,
  };
}

function sameContent(a: Content, b: Content): boolean {
  return (
    a.recipe === b.recipe &&
    a.bytes === b.bytes &&
    a.userSource === b.userSource &&
    a.named.length === b.named.length &&
    a.named.every((n, i) => {
      const m = b.named[i] as BakeInput;
      return n.name === m.name && n.bytes === m.bytes;
    })
  );
}

/** True when an enabled step of the recipe has a breakpoint. */
export function hasBreakpoints(steps: readonly unknown[]): boolean {
  for (const raw of steps) {
    const step = raw as {
      disabled?: boolean;
      breakpoint?: boolean;
      steps?: unknown[];
      then?: unknown[];
      else?: unknown[];
    };
    if (step.disabled === true) continue;
    if (step.breakpoint === true) return true;
    for (const list of [step.steps, step.then, step.else]) {
      if (Array.isArray(list) && hasBreakpoints(list)) return true;
    }
  }
  return false;
}

/** `debug` option of a bake: present when the user asked for debug mode or a step has a breakpoint. */
export function debugOptionsFor(
  recipe: AppState["recipe"],
  ui: { readonly debug: boolean; readonly startPaused: boolean },
): DebugOptions | undefined {
  if (ui.debug) return ui.startPaused ? { startPaused: true } : {};
  return hasBreakpoints(recipe.steps) ? {} : undefined;
}

function errorMessage(e: unknown): string {
  return e instanceof Error ? e.message : String(e);
}

/** A failed result for bakes that never reached the baker (invalid recipe, crash of the call). */
export function syntheticFailure(
  code: "E_RECIPE_INVALID" | "E_INTERNAL",
  message: string,
  issues?: readonly RecipeIssue[],
): BakeResult {
  return {
    id: 0,
    ok: false,
    error: {
      code,
      message,
      path: null,
      word: null,
      detail: {},
      ...(issues === undefined ? {} : { issues }),
    },
    steps: [],
    coercions: [],
    coercionsTruncated: false,
    warnings: [],
    stats: { elapsedMs: 0, vmSteps: 0, effects: [] },
  };
}

export function createBakeController(deps: BakeControllerDeps): BakeController {
  const { store, actions } = deps;
  const ui = deps.ui ?? bakeUi;
  const warn = deps.warn ?? ((m: string) => console.warn(m));

  let baker: Baker | null = null;
  let ready: Promise<void> = Promise.resolve();
  let seq = 0;
  let inFlight: Promise<void> = Promise.resolve();
  let restStatus: AppState["bake"]["status"] = "idle";
  /** What the baker has loaded (PACKS.md section 4.4), or null when it has no runtime. It only grows until a reset. */
  let loaded: LoadedSet | null = null;
  /** How many times an auto-run was queued. */
  let queued = 0;
  let unsubs: (() => void)[] = [];

  const debouncer = createDebouncer(
    () => void run(false),
    () => store.get().settings.debounceMs,
    deps.timers ?? realTimers,
  );

  function trigger(s: AppState): Trigger {
    return {
      ...contentOf(s),
      autoBake: s.settings.autoBake,
      catalogueReady: s.catalogue.status === "ready",
      issues: s.issues,
      debug: ui.get().debug,
      packsKey: (deps.packs?.().enabled ?? []).join(","),
    };
  }

  // ---- baker (re)initialisation ------------------------------------------------------------------

  /** The variables that the pipeline can read. */
  function variablesNow(): readonly Variable[] {
    const s = store.get();
    return deps.variables === undefined
      ? []
      : variablesFor(s.recipe, s.user.source, deps.variables.list());
  }

  function closureFor(withoutSource = false) {
    const s = store.get();
    return neededVocabs({
      recipe: s.recipe,
      userSource: s.user.source,
      catalogue: s.catalogue.status === "ready" ? s.catalogue.catalogue : null,
      ...(deps.packs === undefined ? {} : { packs: deps.packs() }),
      variables: variablesNow(),
      withoutSource,
    });
  }

  /** An `init` refusal that names a pack (`detail.pack`, PACKS.md section 4.2) turns that pack off for this session. */
  function reportPackFailure(e: unknown): void {
    const detail = (e as { detail?: { pack?: unknown } } | null)?.detail;
    if (typeof detail?.pack === "string") deps.onPackFailure?.(detail.pack, errorMessage(e));
  }

  /** Init the baker with a vocabulary request and remember what it loaded; resets `loaded` while it runs. */
  async function loadInto(
    b: Baker,
    request: readonly string[] | "all",
    units: { name: string; source: string }[],
  ): Promise<void> {
    loaded = null;
    const enabled = deps.packs?.().enabled ?? [];
    const init = { vocabs: request, ...(enabled.length === 0 ? {} : { packs: enabled }) };
    let info;
    let used = request;
    try {
      info = await b.init({ ...init, units });
    } catch (e) {
      reportPackFailure(e);
      if (units.length === 0) throw e;
      // A user unit that does not compile must not stop the bundled words (as before closure loading).
      actions.setUserError(errorMessage(e));
      used = request === "all" ? "all" : closureFor(true);
      info = await b.init({ ...init, vocabs: used });
    }
    loaded = { all: used === "all", vocabs: new Set(info.vocabs) };
    const cat = store.get().catalogue;
    // The baker's catalogue holds only what it loaded, so it is compared per op (PACKS.md section 5.4).
    if (cat.status === "ready" && units.length === 0) {
      const mine = catalogueVersionOf(
        cat.catalogue.ops.filter((op) => loaded?.vocabs.has(op.vocab) === true),
      );
      if (mine !== info.catalogueVersion) {
        warn(
          `run: the baker's catalogue version (${info.catalogueVersion}) differs from the loaded catalogue's ops of its vocabularies (${mine})`,
        );
      }
    }
  }

  async function initBaker(source: string): Promise<void> {
    const b = baker;
    if (b === null) return;
    // Only a bake from before the reload was asked for can still be in the baker: a later one waits for `ready`.
    await b.cancel();
    const units = source === "" ? [] : [{ name: "user", source }];
    try {
      // A new init is a reset: the set starts from what the current recipe and user unit need.
      await loadInto(b, closureFor(), units);
    } catch (e) {
      warn(`run: the baker could not start: ${errorMessage(e)}`);
    }
  }

  /**
   * Before a bake: grow the loaded set to cover the recipe (PACKS.md section 4.4). Returns the failure message, or null.
   * Serialised with `reinit` through `ready`.
   */
  async function ensureLoaded(): Promise<string | null> {
    const step = ready.then(async () => {
      const b = baker;
      if (b === null) return;
      const needed = closureFor();
      if (loaded !== null && isCovered(needed, loaded)) return;
      const source = store.get().user.source;
      const units = source === "" ? [] : [{ name: "user", source }];
      await loadInto(b, grownRequest(needed, loaded), units);
    });
    ready = step.catch((e) => warn(`run: init failed: ${errorMessage(e)}`));
    try {
      await step;
      return null;
    } catch (e) {
      return errorMessage(e);
    }
  }

  /**
   * End the run in progress when a reload is asked for, and not when the reload gets its turn: by then a run that was asked
   * for later may be waiting for it, and nothing would start that one again.
   */
  function endRun(): void {
    seq += 1;
    const { status } = store.get().bake;
    if (status === "baking" || status === "paused")
      actions.setBake({ ...clearRun(), status: "cancelled" });
  }

  /** Dispose the baker and make a new one: the worker of a disabled pack must not outlive it. */
  function replaceBaker(): void {
    const old = baker;
    endRun();
    ready = ready
      .then(async () => {
        await old?.dispose();
        if (baker !== old) return; // disposed meanwhile
        baker = deps.createBaker();
        loaded = null;
        await initBaker(store.get().user.source);
      })
      .catch((e) => warn(`run: init failed: ${errorMessage(e)}`));
  }

  function reinit(): void {
    const source = store.get().user.source;
    endRun();
    ready = ready
      .then(() => initBaker(source))
      .catch((e) => warn(`run: init failed: ${errorMessage(e)}`));
  }

  // ---- baking ----------------------------------------------------------------------------------

  function clearRun() {
    // The registers shown at a pause (RECIPES-1.1.md section 4.10) live only as long as the pause.
    if (ui.get().pausedRegisters.length > 0) ui.set({ pausedRegisters: [] });
    return { runningPath: null, progress: null, paused: null } as const;
  }

  function onEvent(mySeq: number, event: BakeEvent): void {
    if (mySeq !== seq || debouncer.pending) return;
    switch (event.type) {
      case "progress":
        actions.setBake({
          status: "baking",
          runningPath: event.path,
          progress: { done: event.done, total: event.total },
        });
        break;
      case "paused":
        actions.setBake({
          status: "paused",
          runningPath: event.path,
          paused: { path: event.path, reason: event.reason, data: event.data },
        });
        ui.set({ pausedRegisters: event.registers ?? [] });
        actions.selectStep(event.path);
        actions.announce(`Paused at step ${stepLabel(event.path)}.`);
        break;
      case "resumed":
        actions.setBake({ status: "baking", paused: null });
        if (ui.get().pausedRegisters.length > 0) ui.set({ pausedRegisters: [] });
        break;
    }
  }

  function finish(result: BakeResult, snapshot: Content): void {
    const stale = !sameContent(snapshot, contentOf(store.get()));
    const aborted = isAborted(result);
    const status = result.ok ? "done" : aborted ? "cancelled" : "failed";
    restStatus = status;
    const previous = store.get().bake.result;
    actions.setBake({
      ...clearRun(),
      status: debouncer.pending ? "queued" : status,
      // A cancelled bake leaves the last real result in place (marked out of date).
      result: aborted ? previous : result,
      elapsedMs: aborted ? null : result.stats.elapsedMs,
      stale: aborted ? previous !== null || stale : stale,
    });
  }

  /** Put what a run stored into the variables, or say what it would store. Only a run that was started by hand does. */
  async function keep(changes: VariableChanges | undefined, byHand: boolean): Promise<void> {
    if (changes === undefined || deps.variables === undefined) return;
    const names = changes.set.map((v) => v.name);
    const note = { names, removed: changes.removed };
    const problem = byHand ? deps.variables.roomFor(changes) : null;
    if (!byHand || problem !== null) {
      ui.set({ stored: { ...note, kept: false, problem: problem ?? "" } });
      if (problem !== null) actions.announce(`Not stored: ${problem}.`);
      return;
    }
    ui.set({ stored: { ...note, kept: true, problem: "" } });
    try {
      await deps.variables.apply(changes, "run", "what the pipeline stored");
    } catch (e) {
      warn(`run: ${errorMessage(e)}`);
      ui.set({
        stored: {
          ...note,
          kept: true,
          problem: "browser storage refused it, so it is lost on reload",
        },
      });
    }
  }

  async function run(byHand: boolean): Promise<void> {
    const b = baker;
    if (b === null) return;
    debouncer.cancel();
    const mySeq = ++seq;
    const s = store.get();
    if (s.catalogue.status !== "ready") {
      if (s.bake.status === "queued") actions.setBake({ status: restStatus });
      return;
    }
    const snapshot = contentOf(s);
    const errors = s.issues.filter((i) => i.severity === "error");
    if (errors.length > 0) {
      void b.cancel();
      restStatus = "failed";
      actions.setBake({
        ...clearRun(),
        status: "failed",
        result: syntheticFailure(
          "E_RECIPE_INVALID",
          `The pipeline has ${errors.length} problem${errors.length === 1 ? "" : "s"}, so it was not run.`,
          errors,
        ),
        elapsedMs: null,
        stale: false,
      });
      return;
    }
    const debug = debugOptionsFor(s.recipe, ui.get());
    if (ui.get().stored !== null) ui.set({ stored: null });
    actions.setBake({ ...clearRun(), status: "baking" });
    const flight = (async () => {
      await ready;
      // The reload that this waited for may have made a new baker.
      const loadedBaker = baker;
      if (mySeq !== seq || loadedBaker === null) return;
      const input = snapshot.bytes ?? new Uint8Array(0);
      let result: BakeResult;
      try {
        await deps.variables?.ready;
        const failure = await ensureLoaded();
        if (mySeq !== seq) return;
        if (failure !== null) throw new Error(failure);
        // Those of now: the console may have stored one while the run waited.
        const variables = variablesNow();
        result = await loadedBaker.bake(s.recipe, input, {
          trust: "untrusted",
          ...(variables.length === 0
            ? {}
            : { variables: variables.map(({ name, data }) => ({ name, data })) }),
          ...(snapshot.named.length === 0 ? {} : { inputs: snapshot.named }),
          onEvent: (e) => onEvent(mySeq, e),
          ...(debug === undefined ? {} : { debug }),
        });
      } catch (e) {
        result = syntheticFailure("E_INTERNAL", `The worker failed: ${errorMessage(e)}`);
      }
      if (mySeq !== seq) return; // a newer bake or a reload took over; its result is the one to show
      finish(result, snapshot);
      if (result.ok) await keep(result.variables, byHand);
    })();
    inFlight = flight;
    await flight;
  }

  /** A variable that the pipeline reads was changed by the console, by hand or in another tab. */
  function onVariables(names: readonly string[]): void {
    const s = store.get();
    if (baker === null || deps.variables === undefined) return;
    // A name that is gone counts too: ask with a list that has them all.
    const probe = names.map((name) => ({ name, data: "" }));
    if (variablesFor(s.recipe, s.user.source, probe).length === 0) return;
    if (s.settings.autoBake) schedule();
    else if (s.bake.result !== null && !s.bake.stale) actions.setBake({ stale: true });
  }

  function schedule(): void {
    if (!store.get().settings.autoBake) return;
    if (store.get().catalogue.status !== "ready") return;
    const status = store.get().bake.status;
    if (status !== "queued") actions.setBake({ status: "queued" });
    queued += 1;
    debouncer.schedule();
  }

  /** Resolves when the baker's reloads are over, those queued while waiting included. */
  async function settled(): Promise<void> {
    let seen: Promise<void>;
    do {
      seen = ready;
      await seen;
    } while (seen !== ready);
  }

  function onTriggerChange(now: Trigger, before: Trigger): void {
    if (baker === null) return;
    if (now.packsKey !== before.packsKey) {
      const was = before.packsKey === "" ? [] : before.packsKey.split(",");
      const is = new Set(now.packsKey === "" ? [] : now.packsKey.split(","));
      // The kind registry has no unregister, so a pack that went off is left behind with its worker (PK16).
      if (was.some((id) => !is.has(id))) replaceBaker();
      else reinit();
    } else if (now.userSource !== before.userSource) reinit();
    if (!now.autoBake) {
      if (debouncer.pending) {
        debouncer.cancel();
        actions.setBake({ status: restStatus });
      }
      return;
    }
    schedule();
  }

  // ---- controls ----------------------------------------------------------------------------------

  return {
    async start(): Promise<void> {
      baker = deps.createBaker();
      reinit();
      unsubs.push(
        store.select(trigger, onTriggerChange, {
          equals: (a, b) =>
            sameContent(a, b) &&
            a.autoBake === b.autoBake &&
            a.catalogueReady === b.catalogueReady &&
            a.issues === b.issues &&
            a.debug === b.debug &&
            a.packsKey === b.packsKey,
        }),
      );
      const { variables } = deps;
      if (variables !== undefined) {
        unsubs.push(
          variables.subscribe((names, origin) => {
            // What a run stores never starts another run.
            if (origin !== "run") onVariables(names);
          }),
        );
      }
      // The debug switch lives in this package's own store.
      let debug = ui.get().debug;
      unsubs.push(
        ui.subscribe((state) => {
          if (state.debug === debug) return;
          debug = state.debug;
          const now = trigger(store.get());
          onTriggerChange(now, { ...now, debug: !debug });
        }),
      );
      await ready;
      // The catalogue may already be there (or arrive later: the trigger fires then). A change that came in during the init
      // has queued its own run, so there is no second one.
      if (store.get().catalogue.status === "ready" && queued === 0) schedule();
    },
    bakeNow(): void {
      void run(true);
    },
    runLoaded(): void {
      const mine = queued;
      // After the reloads: one that started during the run would throw its result away.
      void settled().then(() => {
        // A later change keeps its pause.
        if (mine === queued) debouncer.flush();
      });
    },
    step(): void {
      if (store.get().bake.status === "paused") void baker?.step();
    },
    continue(): void {
      if (store.get().bake.status === "paused") void baker?.continue();
    },
    cancel(): void {
      const status = store.get().bake.status;
      if (debouncer.pending) {
        debouncer.cancel();
        actions.setBake({ status: restStatus === "queued" ? "idle" : restStatus });
      }
      if (status === "baking" || status === "paused") void baker?.cancel();
    },
    async extCheck(request, signal): Promise<ExtCheckAnswer> {
      const b = baker;
      const status = store.get().bake.status;
      if (b === null || status === "baking" || status === "paused") {
        return { status: "unavailable", reason: b === null ? "not-ready" : "busy" };
      }
      try {
        const asked = b as Baker & {
          extCheck?: (r: ExtCheckRequest, s?: AbortSignal) => Promise<ExtCheckAnswer>;
        };
        if (asked.extCheck === undefined) return { status: "unavailable", reason: "no-checker" };
        return await asked.extCheck(request, signal);
      } catch {
        return { status: "unavailable", reason: "error" };
      }
    },
    async extCount(request, signal): Promise<ExtCountAnswer> {
      const b = baker;
      const status = store.get().bake.status;
      if (b === null || status === "baking" || status === "paused") {
        return { status: "unavailable", reason: b === null ? "not-ready" : "busy" };
      }
      try {
        if (b.extCount === undefined) return { status: "unavailable", reason: "no-counter" };
        return await b.extCount(request, signal === undefined ? {} : { signal });
      } catch {
        return { status: "unavailable", reason: "error" };
      }
    },
    async extView(request, signal): Promise<ExtViewAnswer> {
      const b = baker;
      const status = store.get().bake.status;
      if (b === null || status === "baking" || status === "paused") {
        return { status: "unavailable", reason: b === null ? "not-ready" : "busy" };
      }
      try {
        // The viewer is the pack's worker entry, which the baker loads when a recipe needs the pack (closure loading, PACKS.md
        // section 4.4): a recipe that has not baked yet has not loaded it. Grow the set as a bake would, behind `ready`.
        const failure = await ensureLoaded();
        if (failure !== null) return { status: "unavailable", reason: "not-loaded" };
        const now = store.get().bake.status;
        if (now === "baking" || now === "paused") return { status: "unavailable", reason: "busy" };
        const asked = b as Baker & {
          extView?: (r: ExtViewRequest, s?: AbortSignal) => Promise<ExtViewAnswer>;
        };
        if (asked.extView === undefined) return { status: "unavailable", reason: "no-viewer" };
        return await asked.extView(request, signal);
      } catch {
        return { status: "unavailable", reason: "error" };
      }
    },
    async idle(): Promise<void> {
      let seen: Promise<void>;
      do {
        seen = inFlight;
        await ready;
        await seen;
      } while (seen !== inFlight);
    },
    async dispose(): Promise<void> {
      debouncer.cancel();
      for (const u of unsubs) u();
      unsubs = [];
      seq += 1;
      await baker?.dispose();
      baker = null;
    },
  };
}
