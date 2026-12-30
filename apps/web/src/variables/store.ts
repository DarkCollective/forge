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
// The variables of this browser (UI.md section 5.6): one store for the whole page. The console uses it now; the pipeline
// and the solver form are to read and write the same one. Each variable is a kv row of its own, so that two open tabs
// changing different variables do not undo each other's work.
import { setKv, type Database } from "../persist/db.js";
import {
  asVariable,
  nameProblem,
  roomProblem,
  type Variable,
  type VariableChanges,
} from "./variable.js";

export const KV_VARIABLE = "variable:";
const UNDO_DEPTH = 20;

/** Who made a change: the console's worker (which has it already), a run of the pipeline, this page, or another tab. */
export type Origin = "worker" | "run" | "page" | "tab";

/** The part of `BroadcastChannel` in use; tests pass a stub. */
export interface TabChannel {
  postMessage(message: unknown): void;
  addEventListener(type: "message", listener: (e: { readonly data: unknown }) => void): void;
}

export interface VariableStore {
  /** Settled when the stored variables have been read; never rejects. */
  readonly ready: Promise<void>;
  /** All variables, by name. */
  list(): readonly Variable[];
  get(name: string): Variable | undefined;
  /** Why these changes do not fit beside the other variables, or null. */
  roomFor(changes: VariableChanges): string | null;
  /** Rejects when the browser refused the write; the page has the change all the same. */
  apply(changes: VariableChanges, origin: Origin, what: string): Promise<void>;
  rename(from: string, to: string): Promise<void>;
  /** What `undo` would take back, or null. */
  undoable(): string | null;
  undo(): Promise<void>;
  subscribe(listener: (names: readonly string[], origin: Origin) => void): () => void;
}

interface Step {
  readonly what: string;
  readonly before: readonly (readonly [name: string, variable: Variable | undefined])[];
}

export function createVariableStore(
  open: () => Promise<Database>,
  channel?: TabChannel,
): VariableStore {
  const variables = new Map<string, Variable>();
  const listeners = new Set<(names: readonly string[], origin: Origin) => void>();
  let past: readonly Step[] = [];
  /** Reads and writes, one after the other. */
  let queue: Promise<void> = Promise.resolve();

  const notify = (names: readonly string[], origin: Origin): void => {
    if (names.length > 0) for (const l of [...listeners]) l(names, origin);
  };

  function enqueue(job: () => Promise<void>): Promise<void> {
    const done = queue.then(job);
    queue = done.catch(() => undefined);
    return done;
  }

  function put(name: string, variable: Variable | undefined): void {
    if (variable === undefined) variables.delete(name);
    else variables.set(name, variable);
  }

  /** Write what the page holds for these names, and tell the other tabs. */
  const write = (names: readonly string[]): Promise<void> =>
    enqueue(async () => {
      const db = await open();
      for (const name of names) {
        const variable = variables.get(name);
        if (variable === undefined) await db.delete("kv", KV_VARIABLE + name);
        else await setKv(db, KV_VARIABLE + name, variable);
      }
      channel?.postMessage(names);
    });

  function commit(
    entries: readonly (readonly [string, Variable | undefined])[],
    origin: Origin,
  ): Promise<void> {
    const names = entries.map(([name]) => name);
    if (names.length === 0) return Promise.resolve();
    for (const [name, variable] of entries) put(name, variable);
    const written = write(names);
    notify(names, origin);
    return written;
  }

  const ready = enqueue(async () => {
    const rows = await (await open()).getAll<{ key: string; value: unknown }>("kv");
    const names: string[] = [];
    for (const { key, value } of rows) {
      if (!key.startsWith(KV_VARIABLE)) continue;
      const variable = asVariable(value);
      if (variable === null || KV_VARIABLE + variable.name !== key) continue;
      variables.set(variable.name, variable);
      names.push(variable.name);
    }
    notify(names, "tab");
  }).catch((e: unknown) => {
    console.warn(`variables: ${e instanceof Error ? e.message : String(e)}`);
  });

  channel?.addEventListener("message", ({ data }) => {
    if (!Array.isArray(data)) return;
    const names = data.filter((n): n is string => typeof n === "string" && nameProblem(n) === null);
    enqueue(async () => {
      const db = await open();
      for (const name of names) {
        const row = await db.get<{ value: unknown }>("kv", KV_VARIABLE + name);
        put(name, asVariable(row?.value) ?? undefined);
      }
      notify(names, "tab");
    }).catch(() => undefined);
  });

  const store: VariableStore = {
    ready,
    list: () => [...variables.values()].sort((a, b) => (a.name < b.name ? -1 : 1)),
    get: (name) => variables.get(name),

    roomFor({ set, removed }) {
      const sizes = new Map([...variables].map(([name, v]) => [name, v.data.length]));
      for (const name of removed) sizes.delete(name);
      for (const { name, data } of set) {
        const problem = roomProblem(sizes, name, data.length);
        if (problem !== null) return problem;
        sizes.set(name, data.length);
      }
      return null;
    },

    apply({ set, removed }, origin, what) {
      const entries = [
        ...removed.filter((n) => variables.has(n)).map((n) => [n, undefined] as const),
        ...set.map((v) => [v.name, v] as const),
      ];
      if (entries.length > 0) {
        const before = entries.map(([name]) => [name, variables.get(name)] as const);
        past = [...past, { what, before }].slice(-UNDO_DEPTH);
      }
      return commit(entries, origin);
    },

    rename(from, to) {
      const variable = variables.get(from);
      const problem = nameProblem(to);
      if (variable === undefined)
        return Promise.reject(new Error(`there is no variable '${from}'`));
      if (problem !== null) return Promise.reject(new Error(problem));
      if (from === to) return Promise.resolve();
      if (variables.has(to))
        return Promise.reject(new Error(`there is a variable '${to}' already`));
      return store.apply(
        { set: [{ ...variable, name: to }], removed: [from] },
        "page",
        `renaming ${from} to ${to}`,
      );
    },

    undoable: () => past.at(-1)?.what ?? null,

    undo() {
      const step = past.at(-1);
      if (step === undefined) return Promise.resolve();
      past = past.slice(0, -1);
      return commit(step.before, "page");
    },

    subscribe(listener) {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
  };
  return store;
}
