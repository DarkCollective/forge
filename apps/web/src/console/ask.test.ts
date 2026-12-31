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
import { afterEach, describe, expect, it, vi } from "vitest";
import { CANCELLED } from "../fl/cancelled.js";
import {
  createConsoleClient,
  type AskRequest,
  type ConsoleTransport,
} from "../fl/console-client.js";
import { createConsoleCore } from "../fl/console-core.js";
import { parseClientMessage, parseWorkerMessage } from "../fl/protocol.js";
import { createActions, createAppStore } from "../state/actions.js";
import { DEFAULT_LAYOUT } from "../state/layout.js";
import { createConsoleController } from "./controller.js";

// Programs that ask for values (UI.md section 5.7), from the page's controller to the worker's core and back.

function setup(runTimeoutMs = 10_000) {
  const terminate = vi.fn();
  const transport = (): ConsoleTransport => {
    const core = createConsoleCore({ loadBundle: loadBundleNode });
    let handler: ((d: unknown) => void) | undefined;
    return {
      post(message) {
        const parsed = parseClientMessage(structuredClone(message));
        if (parsed === null) throw new Error("a malformed message");
        void core.handle(parsed, (m) => queueMicrotask(() => handler?.(structuredClone(m))));
      },
      onMessage: (h) => void (handler = h),
      onFailure: () => undefined,
      terminate,
    };
  };
  const store = createAppStore({ layout: { ...DEFAULT_LAYOUT }, theme: "system" });
  const client = createConsoleClient({
    createTransport: transport,
    runTimeoutMs,
    onAsk: (request) => controller.asked(request),
    onRestart: (result) => controller.restarted(result),
  });
  const controller = createConsoleController({
    client,
    store,
    actions: createActions(store, false),
  });
  const form = (until: (r: AskRequest) => boolean = () => true): Promise<AskRequest> =>
    vi.waitFor(() => {
      const { asking } = controller.getState();
      if (asking === null || !until(asking))
        throw new Error(`no form yet: ${last(controller)?.text}`);
      return asking;
    });
  return { controller, form, terminate };
}

const last = (c: ReturnType<typeof setup>["controller"]) => c.getState().entries.at(-1);

let made: ReturnType<typeof setup> | undefined;
const start = (ms?: number) => (made = setup(ms));
afterEach(() => made?.controller.dispose());

describe("a line that asks", () => {
  it("waits, puts the answers on the stack and logs them", async () => {
    const { controller, form } = start();
    await controller.submit("1");
    const done = controller.submit('"Tip on a bill bill:num rate:num=15" ask * 100 /');
    const { heading, fields, problems } = await form();
    expect(heading).toBe("Tip on a bill");
    expect(fields).toEqual([
      { name: "bill", type: "num" },
      { name: "rate", type: "num", default: 15 },
    ]);
    expect(problems).toEqual({});
    controller.answer({ bill: { text: "60" }, rate: { text: "15" } });
    await done;
    expect(controller.getState()).toMatchObject({ asking: null, busy: false });
    expect(controller.getState().stack).toEqual(["<2> 1 9.0"]);
    expect(last(controller)?.text).toBe("Tip on a bill\nbill: 60\nrate: 15");
  });

  it("asks again for what cannot be read, and keeps the form", async () => {
    const { controller, form } = start();
    const done = controller.submit('"a:int[1..9] b:num c:number d:bytes e:key{hex} f:int" ask');
    const { seq } = await form();
    const bad = { a: "12", b: "x", c: "", d: "f", e: "zz", f: "1.5" };
    const answers = (texts: Record<string, string>) =>
      Object.fromEntries(Object.entries(texts).map(([k, text]) => [k, { text }]));
    controller.answer(answers(bad));
    const again = await form((r) => Object.keys(r.problems).length > 0);
    expect(again.seq).toBe(seq);
    expect(again.problems).toEqual({
      a: "12 violates [1..9]",
      b: "write a number",
      c: "fill this in",
      d: "this is not hex",
      e: "this is not hex",
      f: "write a whole number",
    });
    controller.answer(
      answers({ a: "3", b: "1e2", c: "9007199254740993", d: "ff", e: "00", f: "-1" }),
    );
    await done;
    const { levels } = controller.getState().panel;
    expect(levels.map((l) => l.text)).toEqual([
      "-1",
      expect.stringContaining("redacted"),
      "#[ ff ]",
      "9007199254740993",
      "100.0",
      "3",
    ]);
    expect(last(controller)?.text).toContain("e: (a key)");
  });

  it("cancels without a trace, even inside try, and Stop only cancels", async () => {
    const { controller, form, terminate } = start();
    await controller.submit("5");
    for (const cancel of [() => controller.answer(null), () => controller.stop()]) {
      const done = controller.submit('drop [ "a:int" ask ] [ drop 0 ] try');
      await form();
      cancel();
      await done;
      expect(controller.getState().stack).toEqual(["<1> 5"]);
      expect(last(controller)).toMatchObject({ kind: "info", text: CANCELLED });
    }
    expect(terminate).not.toHaveBeenCalled();
  });

  it("asks one form after another, and a message only has to be read", async () => {
    const { controller, form } = start();
    const done = controller.submit('"a:str=x" ask "Now b" message "b:bool c:choice{p|q}=q" ask');
    const first = await form();
    controller.answer({ a: { text: "" } });
    const second = await form((r) => r.seq !== first.seq);
    expect(second).toMatchObject({ heading: "Now b", fields: [] });
    controller.answer({});
    await form((r) => r.fields.length === 2);
    controller.answer({ b: { text: "true" }, c: { text: "p" } });
    await done;
    expect(controller.getState().stack).toEqual(['<3> "" true "p"']);
  });

  it("is not stopped by the watchdog while a person thinks, and is when it runs on", async () => {
    const { controller, form, terminate } = start(150);
    const done = controller.submit('"a:int" ask');
    await form();
    await new Promise((r) => setTimeout(r, 300));
    expect(terminate).not.toHaveBeenCalled();
    controller.answer({ a: { text: "1" } });
    await done;
    expect(controller.getState().stack).toEqual(["<1> 1"]);
  });

  it("does not keep the solver waiting", async () => {
    const { controller, form } = start();
    const done = controller.submit('"a:int" ask');
    await form();
    await expect(controller.ask({ op: "library" })).rejects.toThrow("your answer");
    controller.answer(null);
    await done;
  });

  it("says why a text cannot be asked", async () => {
    const { controller } = start();
    await controller.submit('"a:list" ask');
    expect(last(controller)?.text).toContain("cannot ask for a list");
  });
});

describe("the messages of a form", () => {
  it("are checked on both sides", () => {
    const answer = { type: "answer", id: 1, answers: { a: { text: "1", enc: "hex" } } };
    expect(parseClientMessage(answer)).toEqual(answer);
    expect(parseClientMessage({ ...answer, answers: null })).toMatchObject({ answers: null });
    for (const answers of [
      undefined,
      1,
      { a: "1" },
      { a: { text: 1 } },
      { a: { text: "", enc: 1 } },
    ])
      expect(parseClientMessage({ ...answer, answers })).toBeNull();
    const ask = {
      type: "ask",
      id: 1,
      seq: 1,
      heading: "",
      fields: [{ name: "a", type: "int" }],
      problems: {},
    };
    expect(parseWorkerMessage(ask)).toEqual(ask);
    for (const bad of [
      { seq: "1" },
      { heading: 1 },
      { fields: [{ name: "a" }] },
      { fields: [{ name: "a", type: "choice", options: [1] }] },
      { problems: { a: 1 } },
    ])
      expect(parseWorkerMessage({ ...ask, ...bad })).toBeNull();
  });
});
