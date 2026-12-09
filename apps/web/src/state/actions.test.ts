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
import { DEFAULT_LAYOUT } from "./layout.js";
import { createActions, createAppStore, HISTORY_LIMIT } from "./actions.js";

function setup() {
  const store = createAppStore({ layout: { ...DEFAULT_LAYOUT }, theme: "system" });
  const actions = createActions(store, false);
  return { store, actions };
}

describe("pipeline actions", () => {
  it("adds ops, revalidates, marks dirty and records history", () => {
    const { store, actions } = setup();
    expect(store.get().doc.dirty).toBe(false);
    const path = actions.addOp("hex:encode");
    expect(path).toBe("/steps/0");
    expect(store.get().recipe.steps).toEqual([{ kind: "op", op: "hex:encode" }]);
    expect(store.get().doc.dirty).toBe(true);
    expect(store.get().history.past).toHaveLength(1);
    // no catalogue yet: only structural checks run
    expect(store.get().issues.filter((i) => i.severity === "error")).toEqual([]);
  });

  it("insertStep refuses a misplaced Return and leaves the pipeline and history alone (WP 6.40)", () => {
    const { store, actions } = setup();
    const ret = { kind: "return" } as never;
    actions.addOp("a:a");
    const before = store.get().recipe;
    const pastBefore = store.get().history.past.length;
    // into a fork's branch, into a register, and a register that contains a return
    const fork = { kind: "fork", steps: [] } as never;
    actions.insertStep("/steps", 1, fork);
    const forkList = "/steps/1/steps";
    const after = store.get().recipe;
    const past = store.get().history.past.length;
    expect(() => actions.insertStep(forkList, 0, ret)).toThrow(RangeError);
    expect(() =>
      actions.insertStep("/steps", 0, { kind: "register", name: "r", steps: [ret] } as never),
    ).not.toThrow();
    expect(() =>
      actions.insertStep(forkList, 0, { kind: "register", name: "q", steps: [ret] } as never),
    ).toThrow(RangeError);
    expect(store.get().recipe.steps).toHaveLength(after.steps.length + 1);
    expect(past).toBe(pastBefore + 1);
    expect(before.steps).toHaveLength(1);
    // allowed places still work: the top of the recipe and an If branch
    expect(actions.insertStep("/steps", 0, ret)).toBe("/steps/0");
    actions.insertStep("/steps", 0, { kind: "if", then: [] } as never);
    expect(actions.insertStep("/steps/0/then", 0, ret)).toBe("/steps/0/then/0");
  });

  it("flags unknown ops once a catalogue is known", () => {
    const { store, actions } = setup();
    actions.addOp("nope:nope");
    actions.setCatalogue({ format: 1, version: "0".repeat(16), vocabs: [], ops: [] });
    const issues = store.get().issues;
    expect(issues.some((i) => i.code === "unknown-op" && i.path === "/steps/0/op")).toBe(true);
  });

  it("undoes and redoes, and a new edit clears redo", () => {
    const { store, actions } = setup();
    actions.addOp("a:a");
    actions.addOp("b:b");
    actions.undo();
    expect(store.get().recipe.steps).toHaveLength(1);
    actions.redo();
    expect(store.get().recipe.steps).toHaveLength(2);
    actions.undo();
    actions.addOp("c:c");
    expect(store.get().history.future).toHaveLength(0);
    actions.redo();
    expect(store.get().recipe.steps).toHaveLength(2);
  });

  it("bounds the history", () => {
    const { store, actions } = setup();
    for (let i = 0; i < HISTORY_LIMIT + 20; i++) actions.setRecipeName(`n${i}`);
    expect(store.get().history.past.length).toBe(HISTORY_LIMIT);
  });

  it("names and clears the name", () => {
    const { store, actions } = setup();
    actions.setRecipeName("Decode");
    expect(store.get().recipe.name).toBe("Decode");
    actions.setRecipeName("");
    expect("name" in store.get().recipe).toBe(false);
  });

  it("clears the selection when its step is removed", () => {
    const { store, actions } = setup();
    actions.addOp("a:a");
    actions.addOp("b:b");
    actions.selectStep("/steps/1");
    actions.removeStep("/steps/1");
    expect(store.get().ui.selectedPath).toBeNull();
  });

  it("loadDocument replaces pipeline and input, resets history and dirty", () => {
    const { store, actions } = setup();
    actions.addOp("a:a");
    actions.loadDocument({
      recipe: { forge: 1, steps: [{ kind: "op", op: "b:b" }] },
      input: new Uint8Array([1, 2]),
      inputEncoding: "hex",
      savedId: "r1",
    });
    const s = store.get();
    expect(s.history.past).toHaveLength(0);
    expect(s.doc).toEqual({ savedId: "r1", dirty: false });
    expect(s.inputs[0]?.bytes).toEqual(new Uint8Array([1, 2]));
    expect(s.inputs[0]?.encoding).toBe("hex");
  });

  it("loadDocument sets the tab's line ending from the input bytes (WP 6.19)", () => {
    const { store, actions } = setup();
    const bytes = (t: string): Uint8Array => new TextEncoder().encode(t);
    const doc = { forge: 1, steps: [] } as never;
    const tab = (): { eol: string; encoding: string; bytes: Uint8Array } => store.get().inputs[0]!;
    actions.loadDocument({ recipe: doc, input: bytes("a\r\nb\r\nc") });
    expect(tab().eol).toBe("crlf");
    actions.loadDocument({ recipe: doc, input: bytes("a\rb\rc") });
    expect(tab().eol).toBe("cr");
    // Mixed: most common wins, a tie goes to LF.
    actions.loadDocument({ recipe: doc, input: bytes("a\r\nb\r\nc\n") });
    expect(tab().eol).toBe("crlf");
    actions.loadDocument({ recipe: doc, input: bytes("a\r\nb\n") });
    expect(tab().eol).toBe("lf");
    // No breaks and empty: LF (also resets a previous CR LF).
    actions.loadDocument({ recipe: doc, input: bytes("a\r\nb\r\n") });
    actions.loadDocument({ recipe: doc, input: bytes("plain") });
    expect(tab().eol).toBe("lf");
    actions.loadDocument({ recipe: doc, input: bytes("a\r\nb\r\n") });
    actions.loadDocument({ recipe: doc, input: new Uint8Array() });
    expect(tab().eol).toBe("lf");
    // Not valid UTF-8 in a utf8 tab: LF. Valid in latin1: counted. Hex view: LF.
    const bad = new Uint8Array([0xff, 13, 10, 13, 10]);
    actions.loadDocument({ recipe: doc, input: bad });
    expect(tab().eol).toBe("lf");
    actions.loadDocument({ recipe: doc, input: bad, inputEncoding: "latin1" });
    expect(tab().eol).toBe("crlf");
    actions.loadDocument({ recipe: doc, input: bytes("a\r\nb\r\n"), inputEncoding: "hex" });
    expect(tab().eol).toBe("lf");
    expect(tab().encoding).toBe("hex");
  });

  it("loadDocument without an input leaves the tab's bytes, encoding and line ending alone (WP 6.19)", () => {
    const { store, actions } = setup();
    const id = store.get().activeInputId;
    actions.setInputBytes(id, new TextEncoder().encode("a\r\nb"));
    actions.setInputEol(id, "cr");
    actions.setInputEncoding(id, "latin1");
    actions.loadDocument({ recipe: { forge: 1, steps: [] } as never });
    const t = store.get().inputs[0]!;
    expect(t.eol).toBe("cr");
    expect(t.encoding).toBe("latin1");
    expect(Array.from(t.bytes)).toEqual(Array.from(new TextEncoder().encode("a\r\nb")));
  });

  it("loadDocument infers from the given encoding, or the tab's when none is given (WP 6.19)", () => {
    const { store, actions } = setup();
    const id = store.get().activeInputId;
    actions.setInputEncoding(id, "hex");
    actions.loadDocument({
      recipe: { forge: 1, steps: [] } as never,
      input: new TextEncoder().encode("a\r\nb\r\n"),
    });
    expect(store.get().inputs[0]!.eol).toBe("lf");
    actions.setInputEncoding(id, "utf8");
    actions.loadDocument({
      recipe: { forge: 1, steps: [] } as never,
      input: new TextEncoder().encode("a\r\nb\r\n"),
    });
    expect(store.get().inputs[0]!.eol).toBe("crlf");
  });

  it("marks a finished run stale when the pipeline or input changes", () => {
    const { store, actions } = setup();
    actions.setBake({ status: "done", result: { ok: true } as never });
    actions.addOp("a:a");
    expect(store.get().bake.stale).toBe(true);
    actions.setBake({ stale: false });
    actions.setInputBytes(store.get().activeInputId, new Uint8Array([9]));
    expect(store.get().bake.stale).toBe(true);
  });
});

describe("input tabs", () => {
  it("adds, selects and closes tabs, keeping at least one", () => {
    const { store, actions } = setup();
    const first = store.get().activeInputId;
    const second = actions.addInput();
    expect(store.get().activeInputId).toBe(second);
    actions.closeInput(second);
    expect(store.get().activeInputId).toBe(first);
    actions.closeInput(first);
    expect(store.get().inputs).toHaveLength(1);
  });
});

describe("ui actions", () => {
  it("compact tab 'console' opens the console, closing the console leaves the tab", () => {
    const { store, actions } = setup();
    actions.setCompactTab("console");
    expect(store.get().ui.consoleOpen).toBe(true);
    actions.setConsoleOpen(false);
    expect(store.get().ui.compactTab).toBe("recipe");
  });

  it("openOpHelp opens the help dialog for a known op, navigates, and closeDialog clears it", () => {
    const { store, actions } = setup();
    const op = (qname: string) => ({ qname, aliases: [] });
    actions.setCatalogue({
      format: 1,
      version: "0".repeat(16),
      vocabs: [],
      ops: [op("a:a"), op("b:b")] as never,
    });
    actions.openOpHelp("a:a");
    expect(store.get().ui.dialog).toBe("op-help");
    expect(store.get().ui.helpOp).toBe("a:a");
    actions.openOpHelp("b:b");
    expect(store.get().ui.helpOp).toBe("b:b");
    actions.closeDialog();
    expect(store.get().ui.dialog).toBeNull();
    expect(store.get().ui.helpOp).toBeNull();
  });

  it("openOpHelp ignores unknown names, odd values and a missing catalogue", () => {
    const { store, actions } = setup();
    actions.openOpHelp("a:a");
    expect(store.get().ui.dialog).toBeNull();
    actions.setCatalogue({ format: 1, version: "0".repeat(16), vocabs: [], ops: [] });
    actions.openOpHelp("a:a");
    actions.openOpHelp("");
    actions.openOpHelp(undefined as never);
    expect(store.get().ui.dialog).toBeNull();
    expect(store.get().ui.helpOp).toBeNull();
    // the generic opener cannot open it without an op
    actions.openDialog("op-help");
    expect(store.get().ui.dialog).toBeNull();
  });

  it("opening another dialog drops the help op", () => {
    const { store, actions } = setup();
    actions.openDialog("share");
    expect(store.get().ui).toMatchObject({ dialog: "share", helpOp: null });
  });

  it("announce changes the id every time", () => {
    const { store, actions } = setup();
    actions.announce("x");
    const a = store.get().ui.announcement.id;
    actions.announce("x");
    expect(store.get().ui.announcement.id).toBe(a + 1);
  });

  it("favourites toggle and dedupe", () => {
    const { store, actions } = setup();
    actions.toggleFavourite("a:a");
    actions.toggleFavourite("b:b");
    actions.toggleFavourite("a:a");
    expect(store.get().favourites).toEqual(["b:b"]);
    actions.setFavourites(["x:x", "x:x"]);
    expect(store.get().favourites).toEqual(["x:x"]);
  });
});
