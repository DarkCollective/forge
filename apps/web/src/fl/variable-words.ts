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
// The variables as the console worker sees them (UI.md section 5.6): a copy of the page's store, and the words of the
// vocabulary `var` that read and change it. What a line stores is staged, and kept only when the line succeeds.
import { ForgeError, definePrimitive, type PrimitiveContext, type Value } from "@forge/lang";
import type { ForgeRuntime } from "@forge/lang";
import {
  MAX_VARIABLE_CHARS,
  nameProblem,
  roomProblem,
  type Variable,
  type VariableChanges,
} from "../variables/variable.js";
import type { VariableData } from "./protocol.js";
import { levelOf, loadValue, saveValue } from "./stack-values.js";

export const VARIABLE_VOCAB = "var";

const refuse = (message: string, detail: Record<string, string>): ForgeError =>
  new ForgeError({ code: "E_PARAM_INVALID", message, detail });

const typeOf = (value: Value): string => (value.tag === "ext" ? value.kind : value.tag);

/** Why a value has no text form. */
function unstorable(value: Value): string {
  if (value.tag === "quot") return "a quotation cannot be stored: keep it as a word of your own";
  if (value.tag === "bytes" && value.secret === true) return "a key cannot be stored";
  return `this ${typeOf(value)} cannot be stored: it is too large (more than 256 KB), or it holds something with no text form, such as a key, a file or a quotation`;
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

export interface VariableSession {
  /** Take over what the page holds: all of it, or changes. */
  sync(set: readonly VariableData[], removed: readonly string[], replace: boolean): void;
  /** The names whose value cannot be read here, because the pack of its kind is off. */
  unreadable(): readonly string[];
  /** Put the words into a runtime and its session scope. */
  install(runtime: ForgeRuntime): void;
  begin(): void;
  /** Keep what was stored since `begin`; answers what changed. */
  commit(): VariableChanges;
  store(name: string, value: Value): void;
  recall(name: string): Value;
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
    const other = names().find((n) => n.toLowerCase() === name.toLowerCase());
    const hint = other === undefined ? "" : ` (there is '${other}': capitals count)`;
    throw refuse(`there is no variable named '${name}'${hint}`, { reason: "no-such-variable" });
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
      const data = saveValue(value);
      if (data === undefined) throw refuse(unstorable(value), { reason: "not-storable" });
      const sizes = new Map(names().map((n) => [n, dataOf(n)?.length ?? 0]));
      const full = roomProblem(sizes, name, data.length);
      if (full !== null) throw refuse(full, { reason: "too-large" });
      staged.set(name, { name, data, type: typeOf(value), text: levelOf(value).text });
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

    install(runtime) {
      const define = (
        name: string,
        effect: string,
        doc: string,
        fn: (...args: never[]) => unknown,
      ): void => {
        runtime.registry.define(
          definePrimitive(VARIABLE_VOCAB, name, effect, fn, { doc, category: "Variables" }),
        );
      };
      // Reading and writing a large value again and again counts as steps, as other work on it does.
      const charge = (ctx: PrimitiveContext, name: string): void =>
        ctx.charge(Math.ceil((dataOf(name)?.length ?? 0) / 64));
      define(
        "sto",
        "( value:any name:str -- )",
        'Store a value as a variable of this browser, in place of the one it had: 5 "A" sto. A line that fails stores nothing.',
        (value: Value, name: string, ctx: PrimitiveContext) => {
          session.store(name, value);
          charge(ctx, name);
        },
      );
      define(
        "rcl",
        "( name:str -- any )",
        'Put a copy of a variable on the stack: "A" rcl. Capitals count.',
        (name: string, ctx: PrimitiveContext) => {
          const value = session.recall(name);
          charge(ctx, name);
          return value;
        },
      );
      define("purge", "( name:str -- )", 'Delete a variable: "A" purge.', (name: string) => {
        existing(name);
        staged.set(name, null);
      });
      define("vars", "( -- list )", "The names of the variables, in order.", () =>
        names().map((v): Value => ({ tag: "str", v })),
      );
      runtime.load(
        `IN: ${VARIABLE_VOCAB}\n${["sto", "rcl", "purge", "vars"].map((w) => `PRIMITIVE ${w}`).join("\n")}\n`,
        { unit: VARIABLE_VOCAB, trusted: true },
      );
    },
  };
  return session;
}
