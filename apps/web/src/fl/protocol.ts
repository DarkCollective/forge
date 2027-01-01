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
// The console worker protocol (UI.md section 5.2). Structured-clone-only: every FL value is rendered
// to text inside the worker, no `Value` crosses the boundary. Both sides validate the shape of every
// message they receive (a worker message is data, never trusted to be well formed).
import {
  parseSolverQuery,
  parseSolverReply,
  type SolverQuery,
  type SolverReply,
} from "./solver-protocol.js";
import type { AskedParam, Catalogue } from "@forge/ops";
import { OPTION_KEY_RE } from "@forge/recipe";
import { MAX_PACKS, MAX_PACK_ID_CHARS } from "@forge/worker";
import {
  asVariable,
  nameProblem,
  type VariableChanges,
  type VariableData,
} from "../variables/variable.js";

export interface UserUnit {
  readonly name: string;
  readonly source: string;
}

/** Pipeline options of one run, keys `<pack-id>.<name>` (`RunOptions.options`). */
export type RunOptionValues = Readonly<Record<string, string | number | boolean>>;

/** Client to worker. Every request carries an `id` that the answer repeats. */
export type ClientMessage =
  | {
      readonly type: "init";
      readonly id: number;
      readonly units: readonly UserUnit[];
      /** Enabled pack ids, closed under `requires`; the same meaning and guard as `BakerInit.packs` (PACKS.md section 4.6). */
      readonly packs: readonly string[];
      /** The variables of the page's store, all of them. */
      readonly variables?: readonly VariableData[];
    }
  /** The variables that changed on the page, or in another tab. */
  | {
      readonly type: "variables";
      readonly id: number;
      readonly set: readonly VariableData[];
      readonly removed: readonly string[];
    }
  | {
      readonly type: "run";
      readonly id: number;
      readonly source: string;
      /** The pipeline's options (RECIPES.md E.6); absent means none. */
      readonly options?: RunOptionValues;
      /** Set by the worker's own check instead of `options` when they are badly shaped: the line is not run. */
      readonly optionsError?: string;
    }
  /** What was typed into the form of an `ask` of the run `id`, or null for Cancel (UI.md section 5.7). */
  | { readonly type: "answer"; readonly id: number; readonly answers: AskAnswers | null }
  | { readonly type: "stack"; readonly id: number; readonly action: StackAction }
  | { readonly type: "save"; readonly id: number }
  /** A question of the solver form, with the pipeline options of the run if there are any. */
  | {
      readonly type: "solver";
      readonly id: number;
      readonly query: SolverQuery;
      readonly options?: RunOptionValues;
    }
  | { readonly type: "reset"; readonly id: number }
  | { readonly type: "inspect"; readonly id: number; readonly qname: string }
  | { readonly type: "dispose" };

/** The text of each field by its name; `enc` is the encoding that was chosen for bytes. */
export type AskAnswers = Readonly<Record<string, { readonly text: string; readonly enc?: string }>>;

/** One field of the form of an `ask`: what the header syntax declared. */
export type AskField = Pick<
  AskedParam,
  "name" | "type" | "kind" | "options" | "constraint" | "default" | "optional"
>;

/** What the stack panel asks of the worker, without running FL; `level` counts from 1, the top. */
export type StackAction =
  | { readonly op: "pick" | "roll" | "drop"; readonly level: number }
  | { readonly op: "undo" }
  | { readonly op: "last-args" }
  /** Put an answer of the last solution of the solver form on the stack; `index` counts from 0. */
  | { readonly op: "answer"; readonly index: number }
  /** Store such an answer as a variable. */
  | { readonly op: "store-answer"; readonly index: number; readonly name: string }
  /** Put the values of a saved stack (a `saved` text) on the stack of a fresh session. */
  | { readonly op: "restore"; readonly data: string }
  /** Store a copy of a level as a variable. */
  | { readonly op: "store"; readonly level: number; readonly name: string }
  | { readonly op: "recall"; readonly name: string }
  /** Give a variable the value that a text stands for; its type stays. */
  | { readonly op: "edit"; readonly name: string; readonly text: string };

/** The longest text of a level; a longer value is cut to it. */
export const MAX_LEVEL_CHARS = 400;

/** One level of the stack as text. */
export interface StackLevel {
  readonly text: string;
  /** The 2-D lines of an expression. */
  readonly layout?: readonly string[];
}

/** The stack as the page draws it. */
export interface StackPanel {
  /** Level 1, the top, first; a deep stack is cut (`depth` is its true size). */
  readonly levels: readonly StackLevel[];
  readonly depth: number;
  /** How many changes can be undone. */
  readonly undo: number;
  /** How many values the last line took. */
  readonly lastArgs: number;
}

export const EMPTY_PANEL: StackPanel = Object.freeze({
  levels: [],
  depth: 0,
  undo: 0,
  lastArgs: 0,
});

export interface RunError {
  readonly code: string;
  /** `formatErrorMessage` text. */
  readonly message: string;
}

/** Worker to client. */
export type WorkerMessage =
  | {
      readonly type: "ready";
      readonly id: number;
      readonly catalogue: Catalogue;
      readonly warnings: readonly string[];
      readonly vocab: string;
      readonly vocabs: readonly string[];
      /** The packs whose worker entry was loaded. */
      readonly packs: readonly string[];
      /** The variables whose value cannot be read, because a pack is off. */
      readonly unreadable: readonly string[];
    }
  /** The run `id` waits for a person. The same `seq` again means that some answers were refused (`problems`, by field). */
  | {
      readonly type: "ask";
      readonly id: number;
      readonly seq: number;
      readonly heading: string;
      /** None for a message, which only has to be read. */
      readonly fields: readonly AskField[];
      readonly problems: Readonly<Record<string, string>>;
    }
  | { readonly type: "variables-done"; readonly id: number; readonly unreadable: readonly string[] }
  | { readonly type: "init-error"; readonly id: number; readonly message: string }
  | {
      readonly type: "result";
      readonly id: number;
      readonly ok: boolean;
      readonly output: string;
      /** The `.s` text of the stack after the line, one string per line. */
      readonly stack: readonly string[];
      /** The same stack level by level. */
      readonly panel?: StackPanel;
      readonly vocab: string;
      readonly vocabs: readonly string[];
      readonly error?: RunError;
      /** What the line did to the variables, when it did something. */
      readonly variables?: VariableChanges;
    }
  /** The stack as one text that `restore` reads back, and how many values it had to leave out. */
  | {
      readonly type: "saved";
      readonly id: number;
      readonly data: string;
      readonly skipped: number;
    }
  /** What the solver form asked for, or why there is none. */
  | {
      readonly type: "solver-result";
      readonly id: number;
      readonly reply?: SolverReply;
      readonly error?: RunError;
    }
  | { readonly type: "reset-done"; readonly id: number; readonly vocab: string }
  | {
      readonly type: "inspect-result";
      readonly id: number;
      readonly qname: string;
      readonly ok: boolean;
      /** Metadata as plain text (empty when not ok). */
      readonly meta: string;
      /** The word's source text, or a short description when it has none. */
      readonly source: string;
      /** Output of the language's own `help`. */
      readonly help: string;
      readonly error?: string;
    }
  | { readonly type: "fatal"; readonly message: string };

const isRecord = (v: unknown): v is Record<string, unknown> =>
  typeof v === "object" && v !== null && !Array.isArray(v);
const isId = (v: unknown): v is number =>
  typeof v === "number" && Number.isSafeInteger(v) && v >= 0;
const isStringArray = (v: unknown): v is string[] =>
  Array.isArray(v) && v.every((x) => typeof x === "string");

/** Shape check of a catalogue (not a full schema validation: the producer is our own worker). */
export function isCatalogueShape(v: unknown): v is Catalogue {
  return (
    isRecord(v) &&
    v["format"] === 1 &&
    typeof v["version"] === "string" &&
    isStringArray(v["vocabs"]) &&
    Array.isArray(v["ops"]) &&
    v["ops"].every(
      (op) => isRecord(op) && typeof op["qname"] === "string" && typeof op["vocab"] === "string",
    )
  );
}

const PACK_ID = /^[a-z][a-z0-9]*(-[a-z0-9]+)*$/;

/** The `packs` of an `init`: at most `MAX_PACKS` ids of the pack id pattern, no duplicates; absent means none. */
function parsePacks(v: unknown): string[] | null {
  if (v === undefined) return [];
  if (!isStringArray(v) || v.length > MAX_PACKS) return null;
  const seen = new Set<string>();
  for (const id of v) {
    if (id.length > MAX_PACK_ID_CHARS || !PACK_ID.test(id) || seen.has(id)) return null;
    seen.add(id);
  }
  return v;
}

const isName = (v: unknown): v is string => typeof v === "string" && nameProblem(v) === null;

function parseVariables(v: unknown): VariableData[] | null {
  if (!Array.isArray(v)) return null;
  const out: VariableData[] = [];
  for (const x of v as unknown[]) {
    if (!isRecord(x) || !isName(x["name"]) || typeof x["data"] !== "string") return null;
    out.push({ name: x["name"], data: x["data"] });
  }
  return out;
}

function parseChanges(v: unknown): VariableChanges | undefined | null {
  if (v === undefined) return undefined;
  if (!isRecord(v) || !Array.isArray(v["set"]) || !Array.isArray(v["removed"])) return null;
  const set = (v["set"] as unknown[]).map(asVariable).filter((x) => x !== null);
  const removed = (v["removed"] as unknown[]).filter(isName);
  return set.length === v["set"].length && removed.length === v["removed"].length
    ? { set, removed }
    : null;
}

function parseUnits(v: unknown): UserUnit[] | null {
  if (!Array.isArray(v)) return null;
  const units: UserUnit[] = [];
  for (const u of v) {
    if (!isRecord(u) || typeof u["name"] !== "string" || typeof u["source"] !== "string")
      return null;
    units.push({ name: u["name"], source: u["source"] });
  }
  return units;
}

const MAX_OPTIONS = 32;
const MAX_OPTION_KEY_CHARS = 64;
const MAX_OPTION_VALUE_CHARS = 256;

/** What is wrong with the `options` of a `run`, or null; the limits of the baker's message guard. */
export function runOptionsProblem(v: unknown): string | null {
  if (v === undefined) return null;
  if (!isRecord(v)) return "the options are not an object";
  const entries = Object.entries(v);
  if (entries.length > MAX_OPTIONS) return `more than ${MAX_OPTIONS} options`;
  for (const [key, value] of entries) {
    if (key.length > MAX_OPTION_KEY_CHARS || !OPTION_KEY_RE.test(key))
      return `'${key.slice(0, MAX_OPTION_KEY_CHARS)}' is not an option key`;
    const scalar =
      (typeof value === "string" && value.length <= MAX_OPTION_VALUE_CHARS) ||
      typeof value === "boolean" ||
      (typeof value === "number" && Number.isFinite(value));
    if (!scalar) return `the value of '${key}' is not a short text, a number or a boolean`;
  }
  return null;
}

/** The answers of a form; null is Cancel, undefined is badly shaped. */
function parseAnswers(v: unknown): AskAnswers | null | undefined {
  if (v === null) return null;
  if (!isRecord(v)) return undefined;
  const out: [string, { text: string; enc?: string }][] = [];
  for (const [name, a] of Object.entries(v)) {
    if (!isRecord(a) || typeof a["text"] !== "string") return undefined;
    const enc = a["enc"];
    if (enc !== undefined && typeof enc !== "string") return undefined;
    out.push([name, { text: a["text"], ...(enc === undefined ? {} : { enc }) }]);
  }
  return Object.fromEntries(out);
}

const isAskField = (v: unknown): v is AskField =>
  isRecord(v) &&
  typeof v["name"] === "string" &&
  typeof v["type"] === "string" &&
  (v["options"] === undefined || isStringArray(v["options"])) &&
  (v["constraint"] === undefined || isRecord(v["constraint"]));

function parseStackAction(v: unknown): StackAction | null {
  if (!isRecord(v)) return null;
  const op = v["op"];
  const level = v["level"];
  if (op === "undo" || op === "last-args") return { op };
  const index = v["index"];
  if (op === "answer") return isId(index) ? { op, index } : null;
  if (op === "restore") return typeof v["data"] === "string" ? { op, data: v["data"] } : null;
  const name = v["name"];
  if (op === "recall") return isName(name) ? { op, name } : null;
  if (op === "edit")
    return isName(name) && typeof v["text"] === "string" ? { op, name, text: v["text"] } : null;
  if (op === "store-answer")
    return isId(index) && typeof name === "string" ? { op, index, name } : null;
  if (op === "store")
    // The worker says what is wrong with a name that was typed.
    return isId(level) && level >= 1 && typeof name === "string" ? { op, level, name } : null;
  if (op !== "pick" && op !== "roll" && op !== "drop") return null;
  return isId(level) && level >= 1 ? { op, level } : null;
}

/** Validate a message received by the worker; `null` when it is not a well formed `ClientMessage`. */
export function parseClientMessage(data: unknown): ClientMessage | null {
  if (!isRecord(data)) return null;
  const id = data["id"];
  switch (data["type"]) {
    case "init": {
      const units = parseUnits(data["units"]);
      const packs = parsePacks(data["packs"]);
      const variables = parseVariables(data["variables"] ?? []);
      return isId(id) && units !== null && packs !== null && variables !== null
        ? { type: "init", id, units, packs, variables }
        : null;
    }
    case "variables": {
      const set = parseVariables(data["set"]);
      const removed = data["removed"];
      return isId(id) && set !== null && Array.isArray(removed) && removed.every(isName)
        ? { type: "variables", id, set, removed }
        : null;
    }
    case "run": {
      if (!isId(id) || typeof data["source"] !== "string") return null;
      const run = { type: "run", id, source: data["source"] } as const;
      const options = data["options"];
      if (options === undefined) return run;
      const problem = runOptionsProblem(options);
      return problem === null
        ? { ...run, options: options as RunOptionValues }
        : { ...run, optionsError: problem };
    }
    case "answer": {
      const answers = parseAnswers(data["answers"]);
      return isId(id) && answers !== undefined ? { type: "answer", id, answers } : null;
    }
    case "stack": {
      const action = parseStackAction(data["action"]);
      return isId(id) && action !== null ? { type: "stack", id, action } : null;
    }
    case "save":
      return isId(id) ? { type: "save", id } : null;
    case "solver": {
      const query = parseSolverQuery(data["query"]);
      const options = data["options"];
      if (!isId(id) || query === null) return null;
      if (options === undefined) return { type: "solver", id, query };
      return runOptionsProblem(options) === null
        ? { type: "solver", id, query, options: options as RunOptionValues }
        : null;
    }
    case "reset":
      return isId(id) ? { type: "reset", id } : null;
    case "inspect":
      return isId(id) && typeof data["qname"] === "string"
        ? { type: "inspect", id, qname: data["qname"] }
        : null;
    case "dispose":
      return { type: "dispose" };
    default:
      return null;
  }
}

function parseRunError(v: unknown): RunError | undefined | null {
  if (v === undefined) return undefined;
  if (!isRecord(v) || typeof v["code"] !== "string" || typeof v["message"] !== "string")
    return null;
  return { code: v["code"], message: v["message"] };
}

const isLevel = (v: unknown): v is StackLevel =>
  isRecord(v) &&
  typeof v["text"] === "string" &&
  (v["layout"] === undefined || isStringArray(v["layout"]));

const isPanel = (v: unknown): v is StackPanel =>
  isRecord(v) &&
  Array.isArray(v["levels"]) &&
  v["levels"].every(isLevel) &&
  isId(v["depth"]) &&
  isId(v["undo"]) &&
  isId(v["lastArgs"]);

/** Validate a message received by the client; `null` when it is not a well formed `WorkerMessage`. */
export function parseWorkerMessage(data: unknown): WorkerMessage | null {
  if (!isRecord(data)) return null;
  const id = data["id"];
  switch (data["type"]) {
    case "ready":
      return isId(id) &&
        isCatalogueShape(data["catalogue"]) &&
        isStringArray(data["warnings"]) &&
        typeof data["vocab"] === "string" &&
        isStringArray(data["vocabs"]) &&
        isStringArray(data["packs"]) &&
        isStringArray(data["unreadable"])
        ? {
            type: "ready",
            id,
            catalogue: data["catalogue"],
            warnings: data["warnings"],
            vocab: data["vocab"],
            vocabs: data["vocabs"],
            packs: data["packs"],
            unreadable: data["unreadable"],
          }
        : null;
    case "ask": {
      const { seq, heading, fields, problems } = data;
      return isId(id) &&
        isId(seq) &&
        typeof heading === "string" &&
        Array.isArray(fields) &&
        fields.every(isAskField) &&
        isRecord(problems) &&
        isStringArray(Object.values(problems))
        ? {
            type: "ask",
            id,
            seq,
            heading,
            fields,
            problems: problems as Readonly<Record<string, string>>,
          }
        : null;
    }
    case "variables-done":
      return isId(id) && isStringArray(data["unreadable"])
        ? { type: "variables-done", id, unreadable: data["unreadable"] }
        : null;
    case "init-error":
      return isId(id) && typeof data["message"] === "string"
        ? { type: "init-error", id, message: data["message"] }
        : null;
    case "result": {
      const error = parseRunError(data["error"]);
      const panel = data["panel"];
      const variables = parseChanges(data["variables"]);
      if (
        !isId(id) ||
        typeof data["ok"] !== "boolean" ||
        typeof data["output"] !== "string" ||
        !isStringArray(data["stack"]) ||
        (panel !== undefined && !isPanel(panel)) ||
        typeof data["vocab"] !== "string" ||
        !isStringArray(data["vocabs"]) ||
        variables === null ||
        error === null
      ) {
        return null;
      }
      return {
        type: "result",
        id,
        ok: data["ok"],
        output: data["output"],
        stack: data["stack"],
        vocab: data["vocab"],
        vocabs: data["vocabs"],
        ...(panel !== undefined ? { panel } : {}),
        ...(variables !== undefined ? { variables } : {}),
        ...(error !== undefined ? { error } : {}),
      };
    }
    case "solver-result": {
      const reply = data["reply"] === undefined ? undefined : parseSolverReply(data["reply"]);
      const error = parseRunError(data["error"]);
      if (!isId(id) || reply === null || error === null) return null;
      if ((reply === undefined) === (error === undefined)) return null; // one of the two
      return {
        type: "solver-result",
        id,
        ...(reply !== undefined ? { reply } : {}),
        ...(error !== undefined ? { error } : {}),
      };
    }
    case "saved":
      return isId(id) && typeof data["data"] === "string" && isId(data["skipped"])
        ? { type: "saved", id, data: data["data"], skipped: data["skipped"] }
        : null;
    case "reset-done":
      return isId(id) && typeof data["vocab"] === "string"
        ? { type: "reset-done", id, vocab: data["vocab"] }
        : null;
    case "inspect-result":
      if (
        !isId(id) ||
        typeof data["qname"] !== "string" ||
        typeof data["ok"] !== "boolean" ||
        typeof data["meta"] !== "string" ||
        typeof data["source"] !== "string" ||
        typeof data["help"] !== "string" ||
        (data["error"] !== undefined && typeof data["error"] !== "string")
      ) {
        return null;
      }
      return {
        type: "inspect-result",
        id,
        qname: data["qname"],
        ok: data["ok"],
        meta: data["meta"],
        source: data["source"],
        help: data["help"],
        ...(data["error"] !== undefined ? { error: data["error"] } : {}),
      };
    case "fatal":
      return typeof data["message"] === "string"
        ? { type: "fatal", message: data["message"] }
        : null;
    default:
      return null;
  }
}
