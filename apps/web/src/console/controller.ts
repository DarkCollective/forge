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
// The console controller: the session model behind `forge-console` (scrollback, stack, vocabulary,
// pending definition, inspector) and the glue between the console worker client and the app store
// (UI.md section 5): starting the worker, publishing the catalogue with user ops, reloading on user
// word changes. It lives outside the element so the scrollback survives the pane being closed.
import type { Actions, AppStore } from "../state/actions.js";
import type {
  AskRequest,
  ConsoleClient,
  InitResult,
  ReplyTo,
  RunOutcome,
} from "../fl/console-client.js";
import {
  EMPTY_PANEL,
  type AskAnswers,
  type StackAction,
  type StackPanel,
  type UserUnit,
} from "../fl/protocol.js";
import type { SolverQuery } from "../fl/solver-protocol.js";
import { CANCELLED } from "../fl/cancelled.js";
import { classifyLine } from "./definition.js";
import { CommandHistory } from "./history.js";
import { consoleRunOptions, describeOptions } from "./options.js";
import type { NumberFormat } from "./number-format.js";
import {
  STANDARD_FORMAT,
  describeFormat,
  formatCommand,
  showNumbers,
  type FormatStore,
} from "./format-setting.js";
import type { StackStore } from "./stack-store.js";
import type { VariableStore } from "../variables/store.js";
import type { Variable, VariableChanges } from "../variables/variable.js";

export type EntryKind = "input" | "output" | "error" | "info";

export interface ConsoleEntry {
  readonly id: number;
  readonly kind: EntryKind;
  /** Prompt shown before an input entry (`user>` or `...`). */
  readonly prompt?: string;
  readonly text: string;
}

export interface InspectorState {
  readonly status: "idle" | "loading" | "done" | "error";
  readonly qname: string;
  readonly meta: string;
  readonly source: string;
  readonly help: string;
  readonly error: string;
}

export interface ConsoleViewState {
  readonly entries: readonly ConsoleEntry[];
  /** `.s` text of the session stack, one string per line. */
  readonly stack: readonly string[];
  /** The same stack level by level, with what undo and last arguments have. */
  readonly panel: StackPanel;
  /** The stack is kept in this browser between visits (off until the user turns it on). */
  readonly keepStack: boolean;
  /** The variables of this browser, by name. */
  readonly variables: readonly Variable[];
  /** The names of those that need a pack that is off. */
  readonly unreadable: readonly string[];
  /** The last change of a variable, which `undoVariable` takes back, or null. */
  readonly variableUndo: string | null;
  readonly vocab: string;
  readonly vocabs: readonly string[];
  readonly busy: boolean;
  /** The form that the running line waits for, or null. */
  readonly asking: AskRequest | null;
  /** The packs of this session; a new list object for every new session. */
  readonly packs: readonly string[];
  /** True while the worker is loading the vocabularies. */
  readonly starting: boolean;
  /** How numbers are shown; the values keep all their digits. */
  readonly format: NumberFormat;
  /** Source of the unfinished multi-line definition, "" when none. */
  readonly pending: string;
  /** Text for the polite status line ("Result: ..."). */
  readonly status: string;
  readonly inspector: InspectorState;
}

export const MAX_ENTRIES = 500;
export const MAX_ENTRY_CHARS = 20_000;
export const RELOAD_DEBOUNCE_MS = 300;

export const HELP_TEXT = [
  "FL console. Type FL source at the prompt; the data stack is shown after each line.",
  "A line with an unclosed ':' continues on the next line (prompt \"...\") until its ';'. Escape drops an unfinished definition.",
  "Functions shows what there is by subject and puts your choice at the prompt.",
  "Meta commands:",
  "  .help    show this help",
  "  .clear   clear the scrollback",
  "  .reset   start a fresh session (empty stack); your user words and stored variables stay",
  "  .undo    put the stack back as it was before the last change (not words or stored variables)",
  "  .last    put back what the last line took off the stack",
  "  .std     show numbers with all their digits; .sig 12, .fix 2, .sci 4 and .eng 3 show them with so many digits",
  "The number style changes what the stack and the solver show, not the values and not what a word such as . prints.",
  '"A" sto stores the top of the stack as the variable A, "A" rcl brings it back, "A" purge deletes it and vars lists the names.',
  '"Tip on a bill bill:num rate:num=15" ask stops with a form and puts what you fill in on the stack; "Done" message shows a message.',
  "Variables stay in this browser until you delete them. Variables shows them all.",
  "Choose a level of the stack to pick (copy it to the top), roll (move it to the top), drop or store it.",
  'Words: help and see describe a word (for example: "dup" see .), words lists a vocabulary, VOCAB x changes the current vocabulary.',
  "Lines run with the options of the current pipeline (for example math.angle), as they are when you press Enter.",
  "Definitions typed here last for this session only. Keep words in the My words tab of the Open dialog.",
].join("\n");

const IDLE_INSPECTOR: InspectorState = {
  status: "idle",
  qname: "",
  meta: "",
  source: "",
  help: "",
  error: "",
};

export function userUnits(source: string): UserUnit[] {
  return source === "" ? [] : [{ name: "user", source }];
}

/** The last line of `text`, shortened, for the status line. */
export function lastLine(text: string, max = 200): string {
  const lines = text.split("\n").filter((l) => l.trim() !== "");
  const line = lines[lines.length - 1] ?? "";
  return line.length > max ? `${line.slice(0, max - 1)}…` : line;
}

export interface ConsoleController {
  getState(): ConsoleViewState;
  subscribe(listener: () => void): () => void;
  readonly history: CommandHistory;
  /** Start the worker if it is not running yet (idempotent). */
  start(): void;
  submit(line: string): Promise<void>;
  /** The running line waits for a person (wired to the client's `onAsk`). */
  asked(request: AskRequest): void;
  /** Answer the form that the line waits for; null cancels the line, which leaves the session as it was. */
  answer(answers: AskAnswers | null): void;
  /** Drop an unfinished multi-line definition. */
  cancelPending(): void;
  /**
   * Hard-kill the running line; the worker restarts and the session is lost. A line that waits for a person is only
   * cancelled.
   */
  stop(): void;
  reset(): Promise<void>;
  /** Pick, roll, drop or store a level, undo, recall a variable...; resolves with what went wrong, or null. */
  act(action: StackAction): Promise<string | null>;
  /** Ask a question of the solver form, with the options of the pipeline; rejects with the reason for no answer. */
  ask<Q extends SolverQuery>(query: Q): Promise<ReplyTo<Q>>;
  /** Start or stop keeping the stack in this browser; stopping deletes what is kept. */
  setKeepStack(keep: boolean): Promise<void>;
  /** Choose how numbers are shown, here and in the solver form; kept for the next visit. */
  setFormat(format: NumberFormat): Promise<void>;
  removeVariable(name: string): Promise<void>;
  /** Resolves with what is wrong with the new name, or null. */
  renameVariable(from: string, to: string): Promise<string | null>;
  /** Take back the last change of a variable, here or by a line. */
  undoVariable(): Promise<void>;
  clear(): void;
  setVocab(vocab: string): Promise<void>;
  inspect(qname: string): Promise<void>;
  /** The client replaced a killed worker: the session is fresh (wired to the client's `onRestart`). */
  restarted(result: InitResult): void;
  /** Wire the controller to the app store (called once by the feature). Returns an unsubscribe. */
  attach(): () => void;
  dispose(): void;
}

export interface ConsoleControllerOptions {
  readonly client: ConsoleClient;
  readonly store: AppStore;
  readonly actions: Actions;
  readonly debounceMs?: number;
  /** Where a kept stack lives; without it the stack cannot be kept. */
  readonly stackStore?: StackStore;
  /** Where the choice of the number style lives; without it the choice lasts for the visit. */
  readonly formatStore?: FormatStore;
  /** The variables of the browser, which the pipeline shares; without it a stored variable lasts for the visit. */
  readonly variables?: VariableStore;
}

export function createConsoleController(options: ConsoleControllerOptions): ConsoleController {
  const { client, store, actions, stackStore, formatStore, variables } = options;
  const debounceMs = options.debounceMs ?? RELOAD_DEBOUNCE_MS;
  const history = new CommandHistory();
  const listeners = new Set<() => void>();
  let nextEntry = 1;
  let started = false;
  /** The options of the last line run, as text; "" is the defaults and the state of a fresh session. */
  let lastOptions = "";
  let state: ConsoleViewState = {
    entries: [],
    stack: [],
    panel: EMPTY_PANEL,
    keepStack: false,
    variables: [],
    unreadable: [],
    variableUndo: null,
    format: STANDARD_FORMAT,
    vocab: "user",
    vocabs: [],
    packs: [],
    busy: false,
    asking: null,
    starting: false,
    pending: "",
    status: "",
    inspector: IDLE_INSPECTOR,
  };

  const set = (patch: Partial<ConsoleViewState>): void => {
    state = { ...state, ...patch };
    for (const l of [...listeners]) l();
  };

  const clip = (text: string): string =>
    text.length > MAX_ENTRY_CHARS
      ? `${text.slice(0, MAX_ENTRY_CHARS)}\n… (output cut at ${MAX_ENTRY_CHARS} characters)`
      : text;

  const add = (kind: EntryKind, text: string, prompt?: string): void => {
    const entry: ConsoleEntry = {
      id: nextEntry++,
      kind,
      text: clip(text),
      ...(prompt !== undefined ? { prompt } : {}),
    };
    const entries = [...state.entries, entry];
    set({
      entries: entries.length > MAX_ENTRIES ? entries.slice(entries.length - MAX_ENTRIES) : entries,
    });
  };

  const currentSource = (): string => store.get().user.source;

  /** Publish the worker's catalogue (with user ops) and the user unit's load error. */
  function publish(result: InitResult): void {
    const shown = store.get().catalogue;
    const same = shown.status === "ready" && shown.catalogue.version === result.catalogue.version;
    if (!same) actions.setCatalogue(result.catalogue);
    actions.setUserError(result.userError);
  }

  function applyInit(result: InitResult, why: "start" | "reload" | "restart"): void {
    publish(result);
    const message =
      why === "start"
        ? "Console ready."
        : why === "reload"
          ? "User words reloaded; the session was reset."
          : "Console restarted with a fresh session.";
    set({
      vocab: result.vocab,
      vocabs: result.vocabs,
      packs: [...result.packs],
      unreadable: result.unreadable,
      stack: [],
      panel: EMPTY_PANEL,
      starting: false,
      pending: "",
    });
    add("info", message);
    if (result.userError !== null) add("error", `User words not loaded: ${result.userError}`);
    for (const w of result.warnings) add("info", `warning: ${w}`);
  }

  // ---- a stack kept between visits ----

  const warnStorage = (e: unknown): void => {
    console.warn(`console: ${e instanceof Error ? e.message : String(e)}`);
  };

  /** Counts the changes of the setting, so that a save that began before it was turned off is not written after. */
  let keepEpoch = 0;
  /** The last write, so that writes and the deletion land in the order they were asked for. */
  let writing: Promise<void> = Promise.resolve();
  let toldSkipped = false;

  /** Read the setting and put the kept stack on a fresh session. */
  async function restoreStack(): Promise<void> {
    if (stackStore === undefined) return;
    try {
      const { keep, data } = await stackStore.load();
      set({ keepStack: keep });
      if (keep && data !== null) applyStack(await client.stack({ op: "restore", data }));
    } catch (e) {
      warnStorage(e);
    }
  }

  /** Write the stack, if it is kept. */
  async function keepNow(): Promise<void> {
    if (stackStore === undefined || !state.keepStack) return;
    const epoch = keepEpoch;
    try {
      const saved = await client.save();
      writing = writing.then(async () => {
        if (epoch === keepEpoch) await stackStore.save(saved.data).catch(warnStorage);
      });
      await writing;
      if (saved.skipped > 0 && !toldSkipped) {
        toldSkipped = true;
        add(
          "info",
          "Some values cannot be kept (keys, files and quotations, or a very large stack).",
        );
      }
    } catch (e) {
      warnStorage(e);
    }
  }

  // ---- variables ----

  /** The names changed outside the worker that its copy does not have yet. */
  const stale = new Set<string>();

  /** The end of the last load. A line typed before it waits, so that it finds the variables and the kept stack. */
  let loaded: Promise<void> = Promise.resolve();

  async function syncVariables(loading = false): Promise<void> {
    // A line that runs keeps the values it began with.
    if (!started || stale.size === 0) return;
    if (!loading && (state.starting || state.busy)) return;
    const names = [...stale];
    stale.clear();
    try {
      set({ unreadable: await client.syncVariables(names) });
    } catch (e) {
      warnStorage(e); // the worker was replaced, and the new one got them all
    }
  }

  variables?.subscribe((names, origin) => {
    set({
      variables: variables.list(),
      variableUndo: variables.undoable(),
      unreadable: state.unreadable.filter((n) => !names.includes(n)),
    });
    if (origin === "worker") return;
    for (const name of names) stale.add(name);
    void syncVariables();
  });

  const storageRefused = (e: unknown): void => {
    warnStorage(e);
    add(
      "error",
      "Browser storage refused the change, so the variable is kept for this visit only.",
    );
  };

  /** Put what a line or a panel action did to the variables into the store. */
  async function keepVariables(changes: VariableChanges | undefined): Promise<void> {
    if (changes === undefined || variables === undefined) return;
    const { set: stored, removed } = changes;
    const what = [
      ...(stored.length === 0 ? [] : [`storing ${stored.map((v) => v.name).join(", ")}`]),
      ...(removed.length === 0 ? [] : [`deleting ${removed.join(", ")}`]),
    ].join(" and ");
    await variables.apply(changes, "worker", what).catch(storageRefused);
  }

  async function load(why: "start" | "reload"): Promise<void> {
    const source = currentSource();
    set({ starting: true });
    if (why === "reload") lastOptions = "";
    try {
      await variables?.ready;
      // The enabled packs ride the same init (PACKS.md section 4.6), so the console's catalogue includes them.
      const result = await client.init(userUnits(source), store.get().packs.enabled);
      // The user words changed while loading: that change has its own pending reload.
      applyInit(result, why);
      await syncVariables(true);
      await restoreStack();
    } catch (e) {
      started = false;
      set({ starting: false });
      add("error", `The console could not start: ${e instanceof Error ? e.message : String(e)}`);
    }
  }

  /** Set once the user has chosen, so that a slow read does not undo the choice. */
  let formatChosen = false;

  async function restoreFormat(): Promise<void> {
    if (formatStore === undefined || formatChosen) return;
    try {
      const format = await formatStore.load();
      if (!formatChosen) set({ format });
    } catch (e) {
      warnStorage(e);
    }
  }

  function start(): void {
    if (started) return;
    started = true;
    void restoreFormat();
    loaded = load("start");
  }

  /** The options for a line submitted now; says so in the scrollback when they differ from the last line's. */
  function takeOptions(): ReturnType<typeof consoleRunOptions> {
    const { recipe, packs } = store.get();
    const options = consoleRunOptions(recipe.options, packs.enabled);
    const text = describeOptions(options);
    if (text !== lastOptions) {
      lastOptions = text;
      add("info", `Options of the pipeline: ${text === "" ? "none (the defaults)" : text}`);
    }
    return options;
  }

  /** What was last sent for a form; it goes into the log when the line went on with it. */
  let answered: { readonly request: AskRequest; readonly answers: AskAnswers } | undefined;

  function logAnswers(): void {
    if (answered === undefined) return;
    const { request, answers } = answered;
    answered = undefined;
    const lines = request.fields.map(
      (f) => `${f.name}: ${f.type === "key" ? "(a key)" : (answers[f.name]?.text ?? "")}`,
    );
    const text = [...(request.heading === "" ? [] : [request.heading]), ...lines].join("\n");
    add("info", text);
  }

  /** Show the outcome of a panel action or a restore. */
  function applyStack(outcome: RunOutcome, leavesStack = false): string | null {
    if (outcome.kind === "killed") {
      set({ stack: [], panel: EMPTY_PANEL, status: `Result: ${outcome.message}` });
      add("error", outcome.message);
      return outcome.message;
    }
    if (outcome.output !== "") add("info", outcome.output);
    if (outcome.error !== undefined) add("error", outcome.error.message);
    const panel = outcome.panel ?? EMPTY_PANEL;
    const top = panel.levels[0]?.text ?? "the stack is empty";
    set({
      // the same panel keeps the level that is chosen
      ...(leavesStack ? {} : { stack: outcome.stack, panel }),
      status: `Result: ${lastLine(outcome.error?.message ?? showNumbers(top, state.format))}`,
    });
    return outcome.error?.message ?? null;
  }

  async function runSource(source: string): Promise<void> {
    set({ busy: true, pending: "" });
    const runOptions = takeOptions();
    await loaded;
    const outcome = await client.run(source, runOptions);
    if (outcome.kind === "killed") answered = undefined;
    if (outcome.kind === "killed") {
      lastOptions = "";
      set({
        busy: false,
        asking: null,
        stack: [],
        panel: EMPTY_PANEL,
        vocab: "user",
        pending: "",
        status: `Result: ${outcome.message}`,
      });
      add("error", outcome.message);
      void syncVariables();
      return;
    }
    logAnswers();
    if (outcome.output !== "") add("output", outcome.output.replace(/\n$/, ""));
    if (!outcome.ok && outcome.error !== undefined)
      add(outcome.error.message === CANCELLED ? "info" : "error", outcome.error.message);
    const shown = outcome.ok ? showNumbers(outcome.stack[0] ?? "", state.format) : "";
    const summary = !outcome.ok
      ? (outcome.error?.message ?? "error")
      : outcome.output !== ""
        ? outcome.output
        : shown;
    set({
      busy: false,
      asking: null,
      stack: outcome.stack,
      panel: outcome.panel ?? EMPTY_PANEL,
      vocab: outcome.vocab,
      vocabs: outcome.vocabs,
      status: `Result: ${lastLine(summary)}`,
    });
    await keepVariables(outcome.variables);
    void syncVariables();
    if (outcome.ok) await keepNow();
  }

  const controller: ConsoleController = {
    getState: () => state,
    subscribe(listener) {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
    history,
    start,

    async submit(line) {
      if (state.busy) return;
      start();
      const prompt = state.pending === "" ? `${state.vocab}>` : "...";
      const action = classifyLine(line, state.pending);
      history.push(line);
      add("input", line, prompt);
      switch (action.kind) {
        case "meta":
          if (action.command === ".help") add("info", HELP_TEXT);
          else if (action.command === ".clear") set({ entries: [] });
          else if (action.command === ".undo") await controller.act({ op: "undo" });
          else if (action.command === ".last") await controller.act({ op: "last-args" });
          else if (action.command === ".reset") await controller.reset();
          else {
            const format = formatCommand(action.command, action.args);
            if (typeof format === "string") add("error", format);
            else {
              await controller.setFormat(format);
              add("info", `Numbers are shown as ${describeFormat(format)}.`);
            }
          }
          return;
        case "continue":
          set({ pending: action.pending });
          return;
        case "run":
          await runSource(action.source);
          return;
      }
    },

    cancelPending() {
      if (state.pending !== "") {
        set({ pending: "" });
        add("info", "Definition dropped.");
      }
    },

    asked(request) {
      if (!state.busy) return;
      if (request.seq !== state.asking?.seq) logAnswers();
      answered = undefined;
      set({ asking: request });
    },

    answer(answers) {
      const { asking } = state;
      if (asking === null) return;
      answered = answers === null ? undefined : { request: asking, answers };
      client.answer(asking.id, answers);
    },

    stop() {
      if (state.asking !== null) controller.answer(null);
      else if (state.busy) client.stop();
    },

    async reset() {
      if (state.busy) return;
      start();
      lastOptions = "";
      try {
        const vocab = await client.reset();
        set({
          stack: [],
          panel: EMPTY_PANEL,
          pending: "",
          vocab,
          status: "Result: session reset",
        });
        add("info", "Session reset: empty stack. Stored variables stay.");
        await keepNow();
      } catch (e) {
        add("error", `Reset failed: ${e instanceof Error ? e.message : String(e)}`);
      }
    },

    async act(action) {
      if (state.busy || state.starting) return "the console is busy";
      start();
      const outcome = await client.stack(action);
      const problem = applyStack(outcome, ["store", "store-answer", "edit"].includes(action.op));
      if (outcome.kind === "result") await keepVariables(outcome.variables);
      await keepNow();
      return problem;
    },

    ask(query) {
      if (state.asking !== null)
        return Promise.reject(new Error("the console waits for your answer below"));
      start();
      const { recipe, packs } = store.get();
      return client.solver(query, consoleRunOptions(recipe.options, packs.enabled));
    },

    async setKeepStack(keep) {
      if (stackStore === undefined || keep === state.keepStack) return;
      keepEpoch++;
      set({ keepStack: keep });
      toldSkipped = false;
      try {
        writing = writing.then(() => stackStore.setKeep(keep));
        await writing;
        add(
          "info",
          keep
            ? "The stack is now kept in this browser, for your next visit."
            : "The stack is no longer kept, and the kept copy is deleted.",
        );
      } catch (e) {
        writing = Promise.resolve();
        warnStorage(e);
        set({ keepStack: !keep });
        add("error", "Browser storage refused the change, so the setting is as it was.");
        return;
      }
      await keepNow();
    },

    async setFormat(format) {
      formatChosen = true;
      set({ format });
      try {
        await formatStore?.save(format);
      } catch (e) {
        warnStorage(e);
      }
    },

    async removeVariable(name) {
      await variables
        ?.apply({ set: [], removed: [name] }, "page", `deleting ${name}`)
        .catch(storageRefused);
    },

    async renameVariable(from, to) {
      try {
        await variables?.rename(from, to);
        return null;
      } catch (e) {
        return e instanceof Error ? e.message : String(e);
      }
    },

    async undoVariable() {
      await variables?.undo().catch(storageRefused);
    },

    clear() {
      set({ entries: [] });
    },

    async setVocab(vocab) {
      if (state.busy || vocab === state.vocab) return;
      await controller.submit(`VOCAB ${vocab}`);
    },

    async inspect(qname) {
      const name = qname.trim();
      if (name === "") return;
      start();
      set({ inspector: { ...IDLE_INSPECTOR, status: "loading", qname: name } });
      try {
        const r = await client.inspect(name);
        set({
          inspector: r.ok
            ? {
                status: "done",
                qname: r.qname,
                meta: r.meta,
                source: r.source,
                help: r.help,
                error: "",
              }
            : { ...IDLE_INSPECTOR, status: "error", qname: name, error: r.error ?? "unknown word" },
        });
      } catch (e) {
        set({
          inspector: {
            ...IDLE_INSPECTOR,
            status: "error",
            qname: name,
            error: e instanceof Error ? e.message : String(e),
          },
        });
      }
    },

    restarted(result) {
      applyInit(result, "restart");
      void syncVariables();
      void restoreStack();
    },

    attach() {
      const offs: (() => void)[] = [];
      let timer: ReturnType<typeof setTimeout> | undefined;
      // Persistent user words need the worker now (the catalogue must list them); else wait for the pane.
      if (currentSource() !== "") start();
      offs.push(
        store.select(
          (s) => s.ui.consoleOpen,
          (open) => {
            if (open) start();
          },
          { immediate: true },
        ),
      );
      // A pack turned on or off reloads a running console (PACKS.md section 4.7); a console not yet open reads the set at start.
      offs.push(
        store.select(
          (s) => s.packs.enabled.join(","),
          () => {
            if (started) loaded = load("reload");
          },
        ),
      );
      offs.push(
        store.select(
          (s) => s.user.source,
          () => {
            if (timer !== undefined) clearTimeout(timer);
            timer = setTimeout(() => {
              timer = undefined;
              if (!started && currentSource() === "") return;
              if (!started) {
                start();
                return;
              }
              loaded = load("reload");
            }, debounceMs);
          },
        ),
      );
      return () => {
        if (timer !== undefined) clearTimeout(timer);
        for (const off of offs) off();
      };
    },

    dispose() {
      client.dispose();
      listeners.clear();
    },
  };
  return controller;
}
