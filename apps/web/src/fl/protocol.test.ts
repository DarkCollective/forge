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
import { describe, expect, it } from "vitest";
import { parseClientMessage, parseWorkerMessage } from "./protocol.js";

const catalogue = { format: 1, version: "0".repeat(16), vocabs: [], ops: [] };

describe("parseClientMessage", () => {
  it("accepts well formed requests", () => {
    expect(
      parseClientMessage({ type: "init", id: 1, units: [{ name: "user", source: "IN: user" }] }),
    ).not.toBeNull();
    expect(parseClientMessage({ type: "run", id: 2, source: "1" })).toEqual({
      type: "run",
      id: 2,
      source: "1",
    });
    expect(parseClientMessage({ type: "reset", id: 3 })).not.toBeNull();
    expect(parseClientMessage({ type: "inspect", id: 4, qname: "core:dup" })).not.toBeNull();
    expect(parseClientMessage({ type: "dispose" })).toEqual({ type: "dispose" });
  });

  it("reads the pack list of an init: absent is none, and it has the baker's guard", () => {
    const init = (extra: object) => ({ type: "init", id: 1, units: [], ...extra });
    expect(parseClientMessage(init({}))).toMatchObject({ packs: [] });
    expect(parseClientMessage(init({ packs: ["relix", "media-2"] }))).toMatchObject({
      packs: ["relix", "media-2"],
    });
    for (const packs of [
      "relix",
      [1],
      [""],
      ["Relix"],
      ["a/b"],
      ["a".repeat(33)],
      ["a", "a"],
      Array.from({ length: 65 }, (_, i) => `p${String(i)}`),
    ]) {
      expect(parseClientMessage(init({ packs }))).toBeNull();
    }
    const most = Array.from(
      { length: 64 },
      (_, i) => `${"a".repeat(30)}${String(i).padStart(2, "0")}`,
    );
    expect(parseClientMessage(init({ packs: most }))).not.toBeNull();
  });

  it("rejects bad shapes", () => {
    for (const bad of [
      null,
      "run",
      [],
      { type: "run" },
      { type: "run", id: -1, source: "" },
      { type: "run", id: 1.5, source: "" },
      { type: "run", id: 1, source: 5 },
      { type: "init", id: 1, units: [{ name: "u" }] },
      { type: "init", id: 1, units: "x" },
      { type: "nope", id: 1 },
    ]) {
      expect(parseClientMessage(bad)).toBeNull();
    }
  });
});

describe("the stack messages", () => {
  const result = {
    type: "result",
    id: 1,
    ok: true,
    output: "",
    stack: [],
    vocab: "user",
    vocabs: [],
  };
  const panel = { levels: [{ text: "1", layout: ["1"] }], depth: 1, undo: 0, lastArgs: 0 };

  it("accepts the actions and refuses a bad level or an unknown action", () => {
    for (const action of [
      { op: "undo" },
      { op: "last-args" },
      { op: "drop", level: 1 },
      { op: "restore", data: "[]" },
    ])
      expect(parseClientMessage({ type: "stack", id: 1, action })).toMatchObject({ action });
    for (const action of [
      null,
      { op: "drop" },
      { op: "drop", level: 0 },
      { op: "roll", level: 1.5 },
      { op: "restore" },
      { op: "swap", level: 1 },
    ])
      expect(parseClientMessage({ type: "stack", id: 1, action })).toBeNull();
  });

  it("checks the panel and the saved text", () => {
    expect(parseWorkerMessage({ ...result, panel })).toMatchObject({ panel });
    expect(parseWorkerMessage({ ...result, panel: { ...panel, levels: [{}] } })).toBeNull();
    expect(parseWorkerMessage({ ...result, panel: { ...panel, undo: "1" } })).toBeNull();
    expect(parseWorkerMessage({ type: "saved", id: 1, data: "[]", skipped: 0 })).not.toBeNull();
    expect(parseWorkerMessage({ type: "saved", id: 1, data: [], skipped: 0 })).toBeNull();
  });
});

describe("variables on the wire", () => {
  const variable = { name: "A", data: "[]", type: "int", text: "1" };

  it("checks names and shapes, both ways", () => {
    const init = { type: "init", id: 1, units: [], packs: [] };
    expect(parseClientMessage(init)).toMatchObject({ variables: [] });
    expect(parseClientMessage({ ...init, variables: [variable] })).toMatchObject({
      variables: [{ name: "A", data: "[]" }],
    });
    expect(parseClientMessage({ ...init, variables: [{ name: "1", data: "[]" }] })).toBeNull();
    const sync = { type: "variables", id: 1, set: [variable], removed: ["B"] };
    expect(parseClientMessage(sync)).toMatchObject({ type: "variables", removed: ["B"] });
    expect(parseClientMessage({ ...sync, removed: ["a b"] })).toBeNull();
    expect(parseClientMessage({ ...sync, set: [{ name: "A" }] })).toBeNull();

    const action = (a: unknown) => parseClientMessage({ type: "stack", id: 1, action: a });
    expect(action({ op: "store", level: 1, name: "a b" })).not.toBeNull(); // the worker answers
    expect(action({ op: "store", level: 0, name: "A" })).toBeNull();
    expect(action({ op: "recall", name: "A" })).not.toBeNull();
    expect(action({ op: "recall", name: "" })).toBeNull();
    expect(action({ op: "edit", name: "A" })).toBeNull();
    expect(action({ op: "edit", name: "A", text: "2" })).not.toBeNull();

    const result = {
      type: "result",
      id: 2,
      ok: true,
      output: "",
      stack: [],
      vocab: "user",
      vocabs: [],
    };
    const changes = { set: [variable], removed: ["B"] };
    expect(parseWorkerMessage({ ...result, variables: changes })).toMatchObject({
      variables: changes,
    });
    expect(parseWorkerMessage({ ...result, variables: { set: [{}], removed: [] } })).toBeNull();
    expect(parseWorkerMessage({ ...result, variables: { set: [], removed: [1] } })).toBeNull();
    expect(parseWorkerMessage({ type: "variables-done", id: 1, unreadable: ["A"] })).not.toBeNull();
    expect(parseWorkerMessage({ type: "variables-done", id: 1 })).toBeNull();
  });
});

describe("parseWorkerMessage", () => {
  it("requires a ready message to echo the packs", () => {
    const ready = {
      type: "ready",
      id: 1,
      catalogue,
      warnings: [],
      vocab: "user",
      vocabs: ["core"],
      unreadable: [],
    };
    expect(parseWorkerMessage(ready)).toBeNull();
    expect(parseWorkerMessage({ ...ready, packs: [1] })).toBeNull();
    expect(parseWorkerMessage({ ...ready, packs: ["demo"] })).toMatchObject({ packs: ["demo"] });
  });

  it("accepts well formed answers", () => {
    expect(
      parseWorkerMessage({
        type: "ready",
        id: 1,
        catalogue,
        warnings: [],
        vocab: "user",
        vocabs: ["core"],
        packs: [],
        unreadable: ["M"],
      }),
    ).not.toBeNull();
    expect(parseWorkerMessage({ type: "init-error", id: 1, message: "x" })).not.toBeNull();
    const result = parseWorkerMessage({
      type: "result",
      id: 2,
      ok: false,
      output: "",
      stack: ["<0>"],
      vocab: "user",
      vocabs: [],
      error: { code: "E_X", message: "m" },
    });
    expect(result).toMatchObject({ type: "result", error: { code: "E_X" } });
    expect(parseWorkerMessage({ type: "reset-done", id: 3, vocab: "user" })).not.toBeNull();
    expect(
      parseWorkerMessage({
        type: "inspect-result",
        id: 4,
        qname: "a:b",
        ok: true,
        meta: "",
        source: "",
        help: "",
      }),
    ).not.toBeNull();
    expect(parseWorkerMessage({ type: "fatal", message: "boom" })).not.toBeNull();
  });

  it("rejects bad shapes", () => {
    for (const bad of [
      undefined,
      { type: "ready", id: 1, catalogue: { format: 2 }, warnings: [], vocab: "u", vocabs: [] },
      {
        type: "ready",
        id: 1,
        catalogue: { ...catalogue, ops: [1] },
        warnings: [],
        vocab: "u",
        vocabs: [],
      },
      { type: "result", id: 1, ok: "yes", output: "", stack: [], vocab: "u", vocabs: [] },
      { type: "result", id: 1, ok: true, output: "", stack: [1], vocab: "u", vocabs: [] },
      {
        type: "result",
        id: 1,
        ok: false,
        output: "",
        stack: [],
        vocab: "u",
        vocabs: [],
        error: { code: 1 },
      },
      { type: "fatal" },
      { type: "x" },
    ]) {
      expect(parseWorkerMessage(bad)).toBeNull();
    }
  });
});

describe("run options", () => {
  const run = { type: "run", id: 1, source: "1" };

  it("is an optional member", () => {
    expect(parseClientMessage(run)).toEqual(run);
    const options = { "math.angle": "deg", "math.complex": false, "a-b.c-d": 2 };
    expect(parseClientMessage({ ...run, options })).toEqual({ ...run, options });
  });

  it("refuses a bad shape with a reason, keeping the request", () => {
    const many = Object.fromEntries(Array.from({ length: 33 }, (_, i) => [`m.o${i}`, 1]));
    for (const options of [
      null,
      "deg",
      [],
      many,
      { angle: "deg" },
      { "math.Angle": "deg" },
      { [`m.${"a".repeat(64)}`]: 1 },
      { "m.a": "x".repeat(257) },
      { "m.a": Number.NaN },
      { "m.a": {} },
      { "m.a": null },
    ]) {
      const parsed = parseClientMessage({ ...run, options });
      expect(parsed).toMatchObject({ type: "run", id: 1, optionsError: expect.any(String) });
      expect(parsed).not.toHaveProperty("options");
    }
  });

  it("does not take optionsError from the message", () => {
    expect(parseClientMessage({ ...run, optionsError: "x" })).toEqual(run);
  });
});
