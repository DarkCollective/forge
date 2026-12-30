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
import { loadBundleNode } from "@forge/ops/node";
import { describe, expect, it } from "vitest";
import type { Value } from "@forge/lang";
import { createVariableSession } from "@forge/ops";
import type { VariableData } from "@forge/ops";
import { createConsoleCore } from "./console-core.js";
import type { ClientMessage, StackAction, WorkerMessage } from "./protocol.js";

const USER = `IN: user
: sq ( n:int -- int ) "square" doc "Mine" category n n * ;
`;

type Req =
  | {
      type: "init";
      units: { name: string; source: string }[];
      packs?: string[];
      variables?: VariableData[];
    }
  | { type: "run"; source: string }
  | { type: "stack"; action: StackAction }
  | { type: "save" }
  | { type: "variables"; set: VariableData[]; removed: string[] }
  | { type: "reset" }
  | { type: "inspect"; qname: string };

function harness() {
  const core = createConsoleCore({ loadBundle: loadBundleNode });
  const out: WorkerMessage[] = [];
  let id = 0;
  const send = async <T extends WorkerMessage["type"]>(
    message: Req,
    type: T,
  ): Promise<Extract<WorkerMessage, { type: T }>> => {
    const before = out.length;
    await core.handle({ packs: [], ...message, id: ++id } as ClientMessage, (m) => out.push(m));
    const found = out.slice(before).find((m) => m.type === type);
    if (!found) throw new Error(`no ${type} in ${JSON.stringify(out.slice(before))}`);
    return found as Extract<WorkerMessage, { type: T }>;
  };
  return { core, out, send };
}

describe("console core", () => {
  it("builds a catalogue that includes user ops", async () => {
    const { send } = harness();
    const ready = await send({ type: "init", units: [{ name: "user", source: USER }] }, "ready");
    expect(ready.catalogue.ops.some((o) => o.qname === "user:sq")).toBe(true);
    expect(ready.vocab).toBe("user");
    expect(ready.vocabs).toContain("core");
  });

  it("keeps the stack between lines and shows it with .s", async () => {
    const { send } = harness();
    await send({ type: "init", units: [] }, "ready");
    const a = await send({ type: "run", source: "2 3 +" }, "result");
    expect(a.ok).toBe(true);
    expect(a.stack).toEqual(["<1> 5"]);
    const b = await send({ type: "run", source: "10 *" }, "result");
    expect(b.stack).toEqual(["<1> 50"]);
  });

  it("uses a definition on the next line and leaves the stack alone on an error", async () => {
    const { send } = harness();
    await send({ type: "init", units: [] }, "ready");
    const def = await send({ type: "run", source: ": sq ( n:int -- int ) n n * ;" }, "result");
    expect(def.ok).toBe(true);
    const r = await send({ type: "run", source: "7 sq" }, "result");
    expect(r.stack).toEqual(["<1> 49"]);
    const bad = await send({ type: "run", source: "1 0 /" }, "result");
    expect(bad.ok).toBe(false);
    expect(bad.error?.code).toBe("E_DIV_ZERO");
    expect(bad.error?.message).toContain("E_DIV_ZERO");
    expect(bad.stack).toEqual(["<1> 49"]);
  });

  it("reports a missing stack-effect header as an error", async () => {
    const { send } = harness();
    await send({ type: "init", units: [] }, "ready");
    const r = await send({ type: "run", source: ": sq dup * ;" }, "result");
    expect(r.ok).toBe(false);
    expect(r.error?.code).toBe("E_HEADER");
  });

  it("stops a runaway loop with a step limit and recovers", async () => {
    const core = createConsoleCore({ loadBundle: loadBundleNode, limits: { maxSteps: 100_000 } });
    const out: WorkerMessage[] = [];
    const post = (m: WorkerMessage): void => void out.push(m);
    await core.handle({ type: "init", id: 1, units: [], packs: [] }, post);
    await core.handle({ type: "run", id: 2, source: "[ true ] [ ] while" }, post);
    const looped = out.find((m) => m.type === "result");
    expect(looped).toMatchObject({ ok: false, error: { code: "E_LIMIT_STEPS" } });
    await core.handle({ type: "run", id: 3, source: "1 1 +" }, post);
    expect(out[out.length - 1]).toMatchObject({ ok: true, stack: ["<1> 2"] });
  });

  it("does not run a line with badly shaped options, says why, and keeps the session", async () => {
    const core = createConsoleCore({ loadBundle: loadBundleNode });
    const out: WorkerMessage[] = [];
    const post = (m: WorkerMessage): void => void out.push(m);
    await core.handle({ type: "init", id: 1, units: [], packs: [] }, post);
    await core.handle({ type: "run", id: 2, source: "7" }, post);
    await core.handle({ type: "run", id: 3, source: "8", optionsError: "boom" }, post);
    expect(out.at(-1)).toMatchObject({
      ok: false,
      stack: ["<1> 7"],
      error: { code: "E_PARAM_INVALID", message: expect.stringContaining("boom") },
    });
  });

  it("changes the current vocabulary with VOCAB", async () => {
    const { send } = harness();
    await send({ type: "init", units: [] }, "ready");
    const r = await send({ type: "run", source: "VOCAB hex" }, "result");
    expect(r.vocab).toBe("hex");
  });

  it("resets the session but keeps the user words", async () => {
    const { send } = harness();
    await send({ type: "init", units: [{ name: "user", source: USER }] }, "ready");
    await send({ type: "run", source: "VOCAB hex 4 5" }, "result");
    const done = await send({ type: "reset" }, "reset-done");
    expect(done.vocab).toBe("user");
    const r = await send({ type: "run", source: "3 sq" }, "result");
    expect(r.stack).toEqual(["<1> 9"]);
  });

  it("falls back to a runtime without a broken user unit and reports the error", async () => {
    const { send, out } = harness();
    const ready = await send(
      { type: "init", units: [{ name: "user", source: "IN: user\n: broken (" }] },
      "ready",
    );
    expect(out.find((m) => m.type === "init-error")).toBeDefined();
    expect(ready.catalogue.ops.length).toBeGreaterThan(0);
    expect(ready.catalogue.ops.some((o) => o.vocab === "user")).toBe(false);
    const r = await send({ type: "run", source: "1 2 +" }, "result");
    expect(r.ok).toBe(true);
  });

  it("refuses a user unit that defines into a bundled vocabulary", async () => {
    const { send, out } = harness();
    await send(
      { type: "init", units: [{ name: "user", source: "IN: hex\n: x ( -- ) ;" }] },
      "ready",
    );
    expect(out.find((m) => m.type === "init-error")).toBeDefined();
  });

  it("inspects a word: metadata, help and source as text", async () => {
    const { send } = harness();
    await send({ type: "init", units: [{ name: "user", source: USER }] }, "ready");
    const r = await send({ type: "inspect", qname: "user:sq" }, "inspect-result");
    expect(r.ok).toBe(true);
    expect(r.meta).toContain("qname: user:sq");
    expect(r.source).toContain("n n *");
    const unknown = await send({ type: "inspect", qname: "nope:nope" }, "inspect-result");
    expect(unknown.ok).toBe(false);
    expect(unknown.error).toBeTruthy();
  });
});

describe("the stack panel", () => {
  const texts = (m: Extract<WorkerMessage, { type: "result" }>): string[] =>
    (m.panel?.levels ?? []).map((l) => l.text);

  async function session(...lines: string[]) {
    const h = harness();
    await h.send({ type: "init", units: [] }, "ready");
    for (const source of lines) await h.send({ type: "run", source }, "result");
    const act = (action: StackAction) => h.send({ type: "stack", action }, "result");
    return { ...h, act };
  }

  it("picks, rolls and drops a level counted from the top", async () => {
    const { act } = await session("10 20 30");
    expect(texts(await act({ op: "pick", level: 3 }))).toEqual(["10", "30", "20", "10"]);
    expect(texts(await act({ op: "roll", level: 2 }))).toEqual(["30", "10", "20", "10"]);
    expect(texts(await act({ op: "drop", level: 4 }))).toEqual(["30", "10", "20"]);
    const none = await act({ op: "drop", level: 9 });
    expect(none).toMatchObject({ ok: false, error: { message: "the stack has no level 9" } });
    expect(texts(none)).toEqual(["30", "10", "20"]);
  });

  it("undoes line by line, and a line that fails or changes nothing is not a step", async () => {
    const { act, send } = await session("1 2", "+", "1 0 /", '"x" .');
    const now = await send({ type: "run", source: "" }, "result");
    expect(texts(now)).toEqual(["3"]);
    expect(now.panel?.undo).toBe(2);
    expect(texts(await act({ op: "undo" }))).toEqual(["2", "1"]);
    expect(texts(await act({ op: "undo" }))).toEqual([]);
    expect((await act({ op: "undo" })).ok).toBe(false);
  });

  it("brings back what the last line took", async () => {
    const { act } = await session("5 6 7", "* +");
    const back = await act({ op: "last-args" });
    expect(texts(back)).toEqual(["7", "6", "5", "47"]);
    expect(texts(await act({ op: "undo" }))).toEqual(["47"]);
  });

  it("saves the stack as text, and a new session restores it with nothing to undo", async () => {
    const { send } = await session('1 { 2.5 "a" }', "[ 1 ]");
    const saved = await send({ type: "save" }, "saved");
    expect(saved.skipped).toBe(1);
    const { act } = await session();
    const back = await act({ op: "restore", data: saved.data });
    expect(texts(back)).toEqual(['{ 2.5 "a" }', "1"]);
    expect(back.output).toBe("Saved stack restored: 2 values.");
    expect(back.panel?.undo).toBe(0);
  });

  it("a reset forgets the steps and the arguments", async () => {
    const { act, send } = await session("1 2", "+");
    await send({ type: "reset" }, "reset-done");
    expect((await act({ op: "undo" })).ok).toBe(false);
    expect((await act({ op: "last-args" })).ok).toBe(false);
  });
});

describe("variables in the console", () => {
  it("never stores a key, not even inside a list", () => {
    const variables = createVariableSession();
    const key: Value = { tag: "bytes", v: new Uint8Array([1, 2]), secret: true };
    expect(() => variables.store("K", key)).toThrow("a key cannot be stored");
    expect(() => variables.store("K", { tag: "list", v: [key] })).toThrow("such as a key");
    expect(variables.commit()).toEqual({ set: [], removed: [] });
  });

  async function session(variables: VariableData[] = []) {
    const { send } = harness();
    const ready = await send({ type: "init", units: [], variables }, "ready");
    const run = (source: string) => send({ type: "run", source }, "result");
    const act = (action: StackAction) => send({ type: "stack", action }, "result");
    const top = async (source: string) => (await run(source)).panel?.levels[0]?.text;
    return { send, ready, run, act, top };
  }

  it("stores and recalls a value of every kind that has a text", async () => {
    const { run, top } = await session();
    for (const [i, value] of ["5", "2.5", '"a b"', "true", "{ 1 { 2 } }"].entries()) {
      const stored = await run(`${value} "v${i}" sto`);
      expect(stored.error).toBeUndefined();
      expect(stored.panel?.depth).toBe(0);
      expect(stored.variables?.set).toMatchObject([{ name: `v${i}`, text: value }]);
      expect(await top(`"v${i}" rcl ${value} =`)).toBe("true");
      await run("drop");
    }
    expect(await top("vars")).toBe('{ "v0" "v1" "v2" "v3" "v4" }');
  });

  it("tells the page only what changed, and nothing of a line that fails", async () => {
    const { run, top } = await session([{ name: "A", data: '["int","1"]' }]);
    expect((await run('1 "A" sto')).variables).toBeUndefined();
    const failed = await run('7 "A" sto 8 "B" sto drop drop drop');
    expect(failed.ok).toBe(false);
    expect(failed.variables).toBeUndefined();
    expect(await top('"A" rcl')).toBe("1");
    // within a line, the later words see what the earlier ones did
    const line = await run('"A" rcl 1 + "A" sto "A" rcl 2 * "B" sto "A" purge');
    expect(line.variables).toMatchObject({ set: [{ name: "B", text: "4" }], removed: ["A"] });
    expect((await run('3 "C" sto "C" purge')).variables).toBeUndefined();
  });

  it("says what is wrong with a name or a value", async () => {
    const { run } = await session([{ name: "A", data: '["int","1"]' }]);
    const message = async (line: string) => (await run(line)).error?.message;
    expect(await message('"B" rcl')).toContain("no variable named 'B'");
    expect(await message('"a" rcl')).toContain("there is 'A'");
    expect(await message('"B" purge')).toContain("no variable named 'B'");
    expect(await message('1 "pi" sto')).toContain("is a number");
    expect(await message('1 "a b" sto')).toContain("letters, digits");
    expect(await message('[ 1 ] "Q" sto')).toContain("a word of your own");
    expect(await message('1100000 zero-bytes "Q" sto')).toContain("too large");
  });

  it("outlives a reset, and follows changes of the page", async () => {
    const { send, run, top } = await session();
    await run('5 "A" sto');
    await send({ type: "reset" }, "reset-done");
    expect(await top('"A" rcl')).toBe("5");
    await send(
      { type: "variables", set: [{ name: "A", data: '["int","6"]' }], removed: [] },
      "variables-done",
    );
    expect(await top('"A" rcl')).toBe("6");
    await send({ type: "variables", set: [], removed: ["A"] }, "variables-done");
    expect((await run('"A" rcl')).ok).toBe(false);
  });

  it("names the values of a pack that is off, and keeps them", async () => {
    const { ready, run } = await session([
      { name: "M", data: '["ext","no-such-kind","1"]' },
      { name: "A", data: '["int","1"]' },
    ]);
    expect(ready.unreadable).toEqual(["M"]);
    expect((await run('"M" rcl')).error?.message).toContain("a pack that is off");
  });

  it("stores, recalls and edits for the page", async () => {
    const { run, act } = await session();
    await run("1 2.5 7");
    const stored = await act({ op: "store", level: 2, name: "A" });
    expect(stored.variables?.set).toMatchObject([{ name: "A", type: "num", text: "2.5" }]);
    expect(stored.panel?.depth).toBe(3);
    expect((await act({ op: "store", level: 9, name: "A" })).error?.message).toContain(
      "no level 9",
    );
    expect((await act({ op: "store", level: 1, name: "e" })).error?.message).toContain("a number");
    expect((await act({ op: "recall", name: "A" })).panel?.levels[0]?.text).toBe("2.5");
    const changed = await act({ op: "edit", name: "A", text: " 1e3 " });
    expect(changed.variables?.set).toMatchObject([{ name: "A", text: "1000.0" }]);
    expect(changed.panel?.depth).toBe(4);
    const whole = await act({ op: "edit", name: "A", text: "+12" });
    expect(whole.variables?.set).toMatchObject([{ type: "int", text: "12" }]);
    for (const text of ["", "x", "1 2", "0x10"])
      expect((await act({ op: "edit", name: "A", text })).error?.message).toContain("not a number");
    await run('"one" "S" sto { 1 } "L" sto');
    expect((await act({ op: "edit", name: "S", text: " two" })).variables?.set).toMatchObject([
      { data: '["str"," two"]' },
    ]);
    expect((await act({ op: "edit", name: "L", text: "2" })).error?.message).toContain("recall");
  });

  it("lets the words of the user read and store them too", async () => {
    const { send } = harness();
    const source = `IN: user
: bump ( any -- any ) "Add one to N." doc "Mine" category drop "N" var:rcl 1 + dup "N" var:sto ;`;
    const variables = [{ name: "N", data: '["int","4"]' }];
    const ready = await send(
      { type: "init", units: [{ name: "user", source }], variables },
      "ready",
    );
    expect(ready.catalogue.ops.some((o) => o.qname === "user:bump")).toBe(true);
    const line = await send({ type: "run", source: "0 bump" }, "result");
    expect(line.panel?.levels[0]?.text).toBe("5");
    expect(line.variables?.set).toMatchObject([{ name: "N", text: "5" }]);
  });
});
