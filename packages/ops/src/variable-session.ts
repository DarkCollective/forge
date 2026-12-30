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
 * The variables as a worker sees them (UI.md section 5.6): a copy of the page's store, which is the host of the
 * vocabulary `var` (src/variable-host.ts). What a run stores is staged, and kept only when the run succeeds.
 */
import { ForgeError, extText, reprShort } from "@forge/lang";
import type { Value } from "@forge/lang";
import { loadValue, saveValue } from "./value-text.js";
import { MAX_VARIABLE_CHARS, nameProblem, roomProblem } from "./variables.js";
import type { Variable, VariableChanges, VariableData } from "./variables.js";
import { noSuchVariableDetail, noSuchVariableMessage } from "./variable-host.js";
import type { VariableHost } from "./variable-host.js";

/** The longest text that a page shows of a value. */
const SHOWN_CHARS = 400;

const refuse = (message: string, detail: Record<string, string>): ForgeError =>
  new ForgeError({ code: "E_PARAM_INVALID", message, detail });

const typeOf = (value: Value): string => (value.tag === "ext" ? value.kind : value.tag);

/** Why a value has no text form. */
function unstorable(value: Value): string {
  if (value.tag === "quot") return "a quotation cannot be stored: keep it as a word of your own";
  if (value.tag === "bytes" && value.secret === true) return "a key cannot be stored";
  return `this ${typeOf(value)} cannot be stored: it is too large (more than 1 MB), or it holds something with no text form, such as a key, a file or a quotation`;
}

/** The value that an edited text stands for: of the same type as before, a whole number and a decimal being one type. */
function edited(before: Value, text: string): Value {
  const t = text.trim();
  switch (before.tag) {
    case "str":
      return { tag: "str", v: text };
    case "bool":
      if (t === "true" || t === "false") return { tag: "bool", v: t === "true" };
      throw refuse("write true or false", { reason: "bad-text" });
    case "int":
    case "num": {
      const number = /^[+-]?(\d+\.?\d*|\.\d+)(e[+-]?\d+)?$/i.test(t);
      const value = /^[+-]?\d+$/.test(t)
        ? loadValue(JSON.stringify(["int", t.replace(/^\+/, "")]))
        : loadValue(JSON.stringify(["num", t]));
      if (!number || value === undefined)
        throw refuse(`'${t}' is not a number`, { reason: "bad-text" });
      return value;
    }
    case "ext": {
      const value = loadValue(JSON.stringify(["ext", before.kind, text]));
      if (value === undefined)
        throw refuse(`that text is not a ${before.kind}`, { reason: "bad-text" });
      return value;
    }
    default:
      throw refuse("recall this value, change it and store it again", { reason: "not-editable" });
  }
}

export interface VariableSession extends VariableHost {
  /** Take over what the page holds: all of it, or changes. */
  sync(set: readonly VariableData[], removed: readonly string[], replace: boolean): void;
  /** The names whose value cannot be read here, because the pack of its kind is off. */
  unreadable(): readonly string[];
  begin(): void;
  /** Keep what was stored since `begin`; answers what changed. */
  commit(): VariableChanges;
  /** Give a variable the value that a text stands for; its type stays. */
  edit(name: string, text: string): void;
}

export function createVariableSession(): VariableSession {
  const kept = new Map<string, string>();
  /** What the current line did: a new value, or null for a deletion. */
  let staged = new Map<string, Variable | null>();

  const dataOf = (name: string): string | undefined => {
    const change = staged.get(name);
    return change === undefined ? kept.get(name) : change?.data;
  };
  const names = (): string[] =>
    [...new Set([...kept.keys(), ...staged.keys()])].filter((n) => dataOf(n) !== undefined).sort();

  function existing(name: string): string {
    const data = dataOf(name);
    if (data !== undefined) return data;
    throw refuse(noSuchVariableMessage(name, names()), noSuchVariableDetail(name));
  }

  const session: VariableSession = {
    sync(set, removed, replace) {
      if (replace) kept.clear();
      for (const name of removed) kept.delete(name);
      for (const { name, data } of set) kept.set(name, data);
    },

    unreadable: () =>
      [...kept].filter(([, data]) => loadValue(data) === undefined).map(([name]) => name),

    begin() {
      staged = new Map();
    },

    commit() {
      const set: Variable[] = [];
      const removed: string[] = [];
      for (const [name, change] of staged) {
        if (change === null) {
          if (kept.delete(name)) removed.push(name);
        } else if (kept.get(name) !== change.data) {
          kept.set(name, change.data);
          set.push(change);
        }
      }
      staged = new Map();
      return { set, removed };
    },

    store(name, value) {
      const bad = nameProblem(name);
      if (bad !== null) throw refuse(bad, { reason: "bad-name" });
      const data = saveValue(value, MAX_VARIABLE_CHARS);
      if (data === undefined) throw refuse(unstorable(value), { reason: "not-storable" });
      const sizes = new Map(names().map((n) => [n, dataOf(n)?.length ?? 0]));
      const full = roomProblem(sizes, name, data.length);
      if (full !== null) throw refuse(full, { reason: "too-large" });
      const text =
        value.tag === "ext"
          ? extText(value.kind, value.v, SHOWN_CHARS)
          : reprShort(value, SHOWN_CHARS);
      staged.set(name, { name, data, type: typeOf(value), text });
    },

    recall(name) {
      const value = loadValue(existing(name));
      if (value === undefined)
        throw refuse(`the value of '${name}' needs a pack that is off`, { reason: "pack-off" });
      return value;
    },

    edit(name, text) {
      if (text.length > MAX_VARIABLE_CHARS)
        throw refuse("that text is too long", { reason: "too-large" });
      session.store(name, edited(session.recall(name), text));
    },

    remove(name) {
      existing(name);
      staged.set(name, null);
    },

    names,
    size: (name) => dataOf(name)?.length ?? 0,
  };
  return session;
}
