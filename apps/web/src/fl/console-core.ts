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
// The logic of the console worker, free of any worker globals so Node tests can drive it with
// `loadBundleNode` (UI.md section 5.2). `console-worker.ts` only wires it to `postMessage`.
//
// Semantics mirror packages/lang/scripts/repl.ts: one runtime per session, `stack` and `vars` persist
// between lines, a failed line leaves the stack as it was, the stack is shown with `.s` after a line.
import {
  DEFAULT_LIMITS,
  ForgeError,
  formatErrorMessage,
  isForgeError,
  type Limits,
  type Value,
  type WordMeta,
} from "@forge/lang";
import {
  PackInitError,
  assembleRuntime,
  buildCatalogue,
  createVariableSession,
  CONSOLE_VOCABS,
  createCodeHost,
  provideAskHost,
  provideCodeHost,
  provideVariableHost,
  type AskForm,
  type Catalogue,
  type LoadBundleFn,
  type VocabBundle,
} from "@forge/ops";
import type { BakerPackBundle, BakerPackLoader } from "@forge/worker";
import type { ForgeRuntime } from "@forge/lang";
import { CANCELLED } from "./cancelled.js";
import { readAnswers } from "./ask-answer.js";
import type {
  AskAnswers,
  ClientMessage,
  RunError,
  StackAction,
  UserUnit,
  WorkerMessage,
} from "./protocol.js";
import { solverCall, solverReply } from "./solver-values.js";
import { loadStack, panelOf, saveStack, taken, UNDO_DEPTH } from "./stack-values.js";

/** Limits for console runs: bounded, and below the client's 10 s watchdog so a runaway loop is a plain error. */
export const CONSOLE_LIMITS: Readonly<Partial<Limits>> = Object.freeze({
  maxSteps: 20_000_000,
  maxMillis: 8_000,
});

/** A bundle and the packs it loaded; `activate` only a pack loader provides. */
type Loaded = VocabBundle & {
  readonly packs: readonly string[];
  readonly internalVocabs?: BakerPackBundle["internalVocabs"];
  readonly activate?: BakerPackBundle["activate"];
};

export interface ConsoleCoreOptions {
  /** The loader of a console without packs. Required unless `packLoader` is given. */
  readonly loadBundle?: LoadBundleFn;
  /** The pack loader (PACKS.md section 4.3); when present it serves every `init`. Without it, a pack id is refused. */
  readonly packLoader?: BakerPackLoader;
  readonly limits?: Partial<Limits>;
}

export interface ConsoleCore {
  /** Handle one request; answers go to `post`. Requests are processed one at a time, in order. */
  handle(message: ClientMessage, post: (message: WorkerMessage) => void): Promise<void>;
}

/** The `internalVocabs` option for a bundle: the internal vocabularies of its packs, if any. */
const internalOf = (b: Loaded): { internalVocabs?: readonly string[] } =>
  b.internalVocabs === undefined ? {} : { internalVocabs: b.internalVocabs };

const errorText = (e: unknown): string =>
  isForgeError(e) ? formatErrorMessage(e) : e instanceof Error ? e.message : String(e);

/** The metadata of a word as plain text, one field per line. */
export function formatMeta(meta: WordMeta): string {
  const lines: string[] = [
    `qname: ${meta.qname}`,
    `kind: ${meta.kind}`,
    `effect: ${meta.effect.text}`,
    `category: ${meta.category ?? "(none)"}`,
    `doc: ${meta.doc ?? "(none)"}`,
  ];
  if (meta.aliases.length > 0) lines.push(`aliases: ${meta.aliases.join(" ")}`);
  if (meta.seeAlso.length > 0) lines.push(`see also: ${meta.seeAlso.join(" ")}`);
  if (meta.effects.length > 0) lines.push(`effects: ${meta.effects.join(" ")}`);
  lines.push(`exported: ${meta.exported ? "yes" : "no"}`, `op: ${meta.op ? "yes" : "no"}`);
  lines.push(`version: ${meta.version}`, `hash: ${meta.hash}`);
  if (meta.source.unit !== null) lines.push(`unit: ${meta.source.unit}`);
  for (const p of meta.params)
    lines.push(`param ${p.name}: ${p.type}${p.doc ? ` - ${p.doc}` : ""}`);
  return lines.join("\n");
}

export function createConsoleCore(options: ConsoleCoreOptions): ConsoleCore {
  const limits = { ...CONSOLE_LIMITS, ...options.limits };
  let bundlePromise: Promise<Loaded> | undefined;
  let bundleKey = "";
  let packs: readonly string[] = [];
  let units: readonly UserUnit[] = [];
  /** Set when the user unit failed to load: the session then runs without it. */
  let userFailed = false;
  let runtime: ForgeRuntime | undefined;
  let stack: readonly Value[] = [];
  /** The stacks before the last changes, oldest first. Only the stack: words and variables are not taken back. */
  let past: (readonly Value[])[] = [];
  /** What the last line that took something took. */
  let lastArgs: readonly Value[] = [];
  /** The values of the last solution of the solver form. */
  let answers: readonly Value[] = [];
  let vars = new Map<string, Value>();
  /** A copy of the page's store; it outlives the session. */
  const variables = createVariableSession();
  let chain: Promise<void> = Promise.resolve();
  /** The form that the running line waits for, and how it goes on (null for Cancel). */
  let waiting: { readonly id: number; readonly answer: (a: AskAnswers | null) => void } | undefined;
  let asked = 0;

  /** The console loads core and every enabled pack, at first open (PACKS.md section 4.6, PQ8). */
  async function load(): Promise<Loaded> {
    if (options.packLoader !== undefined) return options.packLoader.loadBundle("all", packs);
    const first = packs[0];
    if (first !== undefined) {
      throw new PackInitError(
        "unknown-pack",
        `unknown pack '${first}': this console has no packs`,
        {
          pack: first,
        },
      );
    }
    if (options.loadBundle === undefined) {
      throw new Error("the console was created with neither loadBundle nor packLoader");
    }
    return { ...(await options.loadBundle("all")), packs: [] };
  }

  /** The bundle of the current pack list; a new pack list loads a new bundle, a refused one is not cached. */
  const bundle = (): Promise<Loaded> => {
    const key = packs.join(",");
    if (bundlePromise === undefined || bundleKey !== key) {
      const made = load();
      bundlePromise = made;
      bundleKey = key;
      made.catch(() => {
        if (bundlePromise === made) bundlePromise = undefined;
      });
    }
    return bundlePromise;
  };

  const vocabsOf = (rt: ForgeRuntime): string[] => [...rt.dictionary.vocabs()].sort();

  async function assemble(withUnits: boolean): Promise<ForgeRuntime> {
    const b = await bundle();
    const rt = assembleRuntime(b, withUnits ? { units } : {});
    // The packs' `activate` installs into a runtime, so every new runtime (a reset too) gets it. The console has no
    // bake, so `onBake` registers nothing.
    if (b.activate !== undefined && b.packs.length > 0) {
      const catalogue = buildCatalogue(rt, { bundleVocabs: b.vocabs, ...internalOf(b) });
      await b.activate({
        runtime: rt,
        catalogue,
        enabledPacks: [...packs],
        onBake: () => undefined,
      });
    }
    // `sto`, `rcl`, `purge`, `vars`, `ask` and `message` need no prefix at the prompt.
    await rt.run(`USING: ${CONSOLE_VOCABS.join(" ")} ;`, { limits });
    return rt;
  }

  async function renderStack(rt: ForgeRuntime): Promise<string[]> {
    const shown = await rt.run(".s", { stack, limits });
    return shown.output.split("\n").filter((line) => line !== "");
  }

  function clearSession(): void {
    stack = [];
    past = [];
    lastArgs = [];
    answers = [];
    vars = new Map();
  }

  /** Replace the stack, so that undo can bring the old one back; a line that leaves it as it was is not a change. */
  function change(next: readonly Value[]): void {
    if (next.length === stack.length && next.every((v, i) => v === stack[i])) return;
    past = [...past, stack].slice(-UNDO_DEPTH);
    stack = next;
  }

  async function answer(
    rt: ForgeRuntime,
    id: number,
    post: (m: WorkerMessage) => void,
    r: { ok: boolean; output: string; error?: RunError },
  ): Promise<void> {
    if (!r.ok) variables.begin(); // what failed stores nothing
    const changes = variables.commit();
    post({
      type: "result",
      id,
      ok: r.ok,
      output: r.output,
      stack: await renderStack(rt),
      panel: panelOf(stack, past.length, lastArgs.length),
      vocab: rt.currentVocab(),
      vocabs: vocabsOf(rt),
      ...(changes.set.length + changes.removed.length === 0 ? {} : { variables: changes }),
      ...(r.error === undefined ? {} : { error: r.error }),
    });
  }

  async function doInit(id: number, post: (m: WorkerMessage) => void): Promise<void> {
    const warnings: string[] = [];
    const warn = (m: string): void => void warnings.push(m);
    let catalogue: Catalogue;
    let rt: ForgeRuntime;
    const b = await bundle();
    userFailed = false;
    try {
      rt = await assemble(true);
      catalogue = buildCatalogue(rt, { bundleVocabs: b.vocabs, warn, ...internalOf(b) });
    } catch (e) {
      // Fall back to a runtime without the user unit so the console and the catalogue stay usable.
      userFailed = true;
      post({ type: "init-error", id, message: errorText(e) });
      warnings.length = 0;
      rt = await assemble(false);
      catalogue = buildCatalogue(rt, { bundleVocabs: b.vocabs, warn, ...internalOf(b) });
    }
    runtime = rt;
    clearSession();
    post({
      type: "ready",
      id,
      catalogue,
      warnings,
      vocab: rt.currentVocab(),
      vocabs: vocabsOf(rt),
      packs: b.packs,
      unreadable: variables.unreadable(),
    });
  }

  /** Put a form of `ask` in front of the person and wait; what cannot be read is asked for again. */
  function ask(
    id: number,
    { heading, fields }: AskForm,
    post: (m: WorkerMessage) => void,
  ): Promise<readonly Value[]> {
    const seq = ++asked;
    const show = (problems: Readonly<Record<string, string>>): void =>
      post({
        type: "ask",
        id,
        seq,
        heading,
        fields: fields.map(
          ({ name, type, kind, options: choices, constraint, default: d, optional }) => ({
            name,
            type,
            ...(kind === undefined ? {} : { kind }),
            ...(choices === undefined ? {} : { options: choices }),
            ...(constraint === undefined ? {} : { constraint }),
            ...(d === undefined ? {} : { default: d }),
            ...(optional === undefined ? {} : { optional }),
          }),
        ),
        problems,
      });
    return new Promise((resolve, reject) => {
      waiting = {
        id,
        answer(answers) {
          if (answers === null) {
            waiting = undefined;
            reject(new ForgeError({ code: "E_ABORTED", message: CANCELLED }));
            return;
          }
          const read = readAnswers(fields, answers, { ...DEFAULT_LIMITS, ...limits });
          if ("problems" in read) return show(read.problems);
          waiting = undefined;
          resolve(read.values);
        },
      };
      show({});
    });
  }

  async function doRun(
    { id, source, options, optionsError }: Extract<ClientMessage, { type: "run" }>,
    post: (m: WorkerMessage) => void,
  ): Promise<void> {
    const rt = runtime;
    if (rt === undefined) {
      post({ type: "fatal", message: "the console session is not initialised" });
      return;
    }
    if (optionsError !== undefined) {
      const message = `the line was not run: bad pipeline options (${optionsError})`;
      return answer(rt, id, post, {
        ok: false,
        output: "",
        error: { code: "E_PARAM_INVALID", message },
      });
    }
    variables.begin();
    const { signal } = new AbortController();
    const withdraw = provideVariableHost(signal, variables);
    const withdrawCode = provideCodeHost(signal, createCodeHost(rt));
    const withdrawAsk = provideAskHost(signal, { ask: (form) => ask(id, form, post) });
    const result = await rt.run(source, {
      signal,
      stack,
      vars,
      limits,
      ...(options === undefined ? {} : { options }),
    });
    withdraw();
    withdrawAsk();
    withdrawCode();
    if (result.ok) {
      const next = [...result.stack];
      const args = taken(stack, next);
      if (args.length > 0) lastArgs = args;
      change(next);
      return answer(rt, id, post, { ok: true, output: result.output });
    }
    const cancelled = result.error.code === "E_ABORTED" && result.error.message === CANCELLED;
    const message = cancelled ? CANCELLED : formatErrorMessage(result.error);
    const error = { code: result.error.code, message };
    await answer(rt, id, post, { ok: false, output: result.output, error });
  }

  /** What went wrong with a panel action, or what to say about it ("" for nothing). */
  function act(action: StackAction): { problem?: string; note?: string } {
    if (action.op === "undo") {
      const before = past.at(-1);
      if (before === undefined) return { problem: "there is nothing to undo" };
      past = past.slice(0, -1);
      stack = before;
      return {};
    }
    if (action.op === "last-args") {
      if (lastArgs.length === 0) return { problem: "no line has taken anything yet" };
      change([...stack, ...lastArgs]);
      return {};
    }
    if (action.op === "answer" || action.op === "store-answer") {
      const value = answers[action.index];
      if (value === undefined) return { problem: "that answer is no longer there: solve again" };
      if (action.op === "answer") change([...stack, value]);
      else variables.store(action.name, value);
      return {};
    }
    if (action.op === "recall") {
      change([...stack, variables.recall(action.name)]);
      return {};
    }
    if (action.op === "edit") {
      variables.edit(action.name, action.text);
      return {};
    }
    if (action.op === "restore") {
      const saved = loadStack(action.data);
      stack = [...saved.stack, ...stack];
      const n = saved.stack.length;
      const lost =
        saved.skipped === 0
          ? ""
          : ` ${saved.skipped} could not be read; a pack they need may be off.`;
      return n + saved.skipped === 0
        ? {}
        : { note: `Saved stack restored: ${n} ${n === 1 ? "value" : "values"}.${lost}` };
    }
    const at = stack.length - action.level;
    const value = stack[at];
    if (value === undefined) return { problem: `the stack has no level ${action.level}` };
    if (action.op === "store") {
      variables.store(action.name, value);
      return { note: `Stored as ${action.name}.` };
    }
    const rest = stack.filter((_, i) => i !== at);
    if (action.op === "pick") change([...stack, value]);
    else change(action.op === "roll" ? [...rest, value] : rest);
    return {};
  }

  async function doStack(
    { id, action }: Extract<ClientMessage, { type: "stack" }>,
    post: (m: WorkerMessage) => void,
  ): Promise<void> {
    const rt = runtime;
    if (rt === undefined) {
      post({ type: "fatal", message: "the console session is not initialised" });
      return;
    }
    variables.begin();
    let outcome: { ok: boolean; output: string; error?: RunError };
    try {
      const { problem, note } = act(action);
      outcome =
        problem === undefined
          ? { ok: true, output: note ?? "" }
          : { ok: false, output: "", error: { code: "E_STACK_UNDERFLOW", message: problem } };
    } catch (e) {
      if (!isForgeError(e)) throw e;
      outcome = { ok: false, output: "", error: { code: e.code, message: e.message } };
    }
    await answer(rt, id, post, outcome);
  }

  /** A query runs on a stack of its own: the session is not touched. */
  async function doSolver(
    { id, query, options }: Extract<ClientMessage, { type: "solver" }>,
    post: (m: WorkerMessage) => void,
  ): Promise<void> {
    const rt = runtime;
    if (rt === undefined) {
      post({ type: "fatal", message: "the console session is not initialised" });
      return;
    }
    const { word, ...call } = solverCall(query, options);
    const r = await rt.run(word, { ...call, limits });
    if (!r.ok) {
      // The form shows what is wrong with what was typed, not where in the pack that was found.
      const error = { code: r.error.code, message: r.error.message };
      post({ type: "solver-result", id, error });
      return;
    }
    const { reply, values } = solverReply(query, r.stack.at(-1));
    if (query.op === "solve" || query.op === "solve-set") answers = values;
    post({ type: "solver-result", id, reply });
  }

  async function doReset(id: number, post: (m: WorkerMessage) => void): Promise<void> {
    runtime = await assemble(!userFailed);
    clearSession();
    post({ type: "reset-done", id, vocab: runtime.currentVocab() });
  }

  async function doInspect(
    id: number,
    qname: string,
    post: (m: WorkerMessage) => void,
  ): Promise<void> {
    const rt = runtime;
    const failed = (error: string): void =>
      post({ type: "inspect-result", id, qname, ok: false, meta: "", source: "", help: "", error });
    if (rt === undefined) return failed("the console session is not initialised");
    try {
      const meta = rt.meta(qname);
      let source = meta.source.text ?? "";
      let help = "";
      // The language's own words render both texts; a string literal cannot be altered by the name
      // because the name is only used when it is a valid qualified word name.
      if (/^[^\s":\\]+:[^\s":\\]+$/.test(meta.qname)) {
        const q = JSON.stringify(meta.qname);
        const seen = await rt.run(`${q} see .`, { limits });
        if (seen.ok && seen.output.trim() !== "") source = seen.output.replace(/\n+$/, "");
        const helped = await rt.run(`${q} help .`, { limits });
        if (helped.ok) help = helped.output.replace(/\n+$/, "");
      }
      post({
        type: "inspect-result",
        id,
        qname: meta.qname,
        ok: true,
        meta: formatMeta(meta),
        source: source === "" ? `(no source: ${meta.kind} word)` : source,
        help,
      });
    } catch (e) {
      failed(errorText(e));
    }
  }

  return {
    handle(message, post) {
      // The line that asks holds the queue, so its answer goes round it.
      if (message.type === "answer") {
        if (waiting?.id === message.id) waiting.answer(message.answers);
        return Promise.resolve();
      }
      // A new session does not wait for an old line.
      if (["init", "reset", "dispose"].includes(message.type)) waiting?.answer(null);
      if (message.type === "dispose") {
        runtime = undefined;
        return Promise.resolve();
      }
      const step = async (): Promise<void> => {
        try {
          switch (message.type) {
            case "init":
              units = message.units;
              packs = message.packs;
              variables.sync(message.variables ?? [], [], true);
              await doInit(message.id, post);
              break;
            case "run":
              await doRun(message, post);
              break;
            case "stack":
              await doStack(message, post);
              break;
            case "variables":
              variables.sync(message.set, message.removed, false);
              post({
                type: "variables-done",
                id: message.id,
                unreadable: variables.unreadable(),
              });
              break;
            case "solver":
              await doSolver(message, post);
              break;
            case "save":
              post({ type: "saved", id: message.id, ...saveStack(stack) });
              break;
            case "reset":
              await doReset(message.id, post);
              break;
            case "inspect":
              await doInspect(message.id, message.qname, post);
              break;
          }
        } catch (e) {
          // A refused pack list has no console to fall back to: the page and the worker are two builds that disagree.
          const text = e instanceof PackInitError ? `${e.reason}: ${e.message}` : errorText(e);
          post({ type: "fatal", message: text });
        }
      };
      chain = chain.then(step);
      return chain;
    },
  };
}
