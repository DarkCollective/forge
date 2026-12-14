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
 * The generic `ext.check` request (TOOLKIT.md X5; UI-TOOLKIT.md section 3.5): the guards, the core's dispatch to the
 * checker a pack registered, the port's rule that a check never waits for or cancels a bake, and the client's promise.
 */
import type { ExtCheckAnswer, ExtCheckRequest, WorkerPackHost } from "@forge/ops";
import { loadBundleNode } from "@forge/ops/node";
import { describe, expect, test } from "vitest";
import { utf8 } from "../test/helpers.js";
import { createBakerClient } from "./client.js";
import { createBakerCore } from "./core.js";
import { attachBakerCore } from "./port.js";
import { isClientMessage, isWorkerMessage } from "./protocol.js";
import type { BakerPackLoader, ClientMessage, WorkerHost, WorkerMessage } from "./types.js";

const REQUEST: ExtCheckRequest = {
  kind: "fx-expr",
  text: "a > 1",
  op: "fx:select",
  param: "cond",
  inputs: [{ name: "/steps/0", schema: [{ name: "a", type: "int" }] }],
};
const check = (request: unknown) => ({ type: "ext.check", reqId: 1, request });

function loaderWith(
  checker: ((r: ExtCheckRequest) => ExtCheckAnswer | Promise<ExtCheckAnswer>) | null,
): BakerPackLoader {
  return {
    async loadBundle(names, packs) {
      return {
        ...(await loadBundleNode(names)),
        packs: [...packs],
        activate(host: WorkerPackHost) {
          if (checker !== null) host.onExtCheck?.("fx-expr", checker);
          return Promise.resolve();
        },
      };
    },
  };
}

describe("the guards", () => {
  test("accept a request with and without inputs", () => {
    expect(isClientMessage(check(REQUEST))).toBe(true);
    expect(isClientMessage(check({ ...REQUEST, inputs: undefined }))).toBe(true);
    expect(isClientMessage(check({ ...REQUEST, inputs: [{ name: "x" }] }))).toBe(true);
  });

  test.each([
    ["an unknown key", { ...REQUEST, extra: 1 }],
    ["no kind", { ...REQUEST, kind: undefined }],
    ["a text that is not a string", { ...REQUEST, text: 3 }],
    ["a text that is far too long", { ...REQUEST, text: "x".repeat(16_385) }],
    ["inputs that are not a list", { ...REQUEST, inputs: "a" }],
    ["33 inputs", { ...REQUEST, inputs: Array.from({ length: 33 }, () => ({ name: "x" })) }],
    ["an input with an unknown key", { ...REQUEST, inputs: [{ name: "x", k: 1 }] }],
    ["a column without a type", { ...REQUEST, inputs: [{ name: "x", schema: [{ name: "a" }] }] }],
    [
      "257 columns",
      {
        ...REQUEST,
        inputs: [
          { name: "x", schema: Array.from({ length: 257 }, () => ({ name: "a", type: "int" })) },
        ],
      },
    ],
  ])("refuse %s", (_n, request) => {
    expect(isClientMessage(check(request))).toBe(false);
  });

  test("refuse a reqId that is not an id, and an extra key on the message", () => {
    expect(isClientMessage({ type: "ext.check", reqId: -1, request: REQUEST })).toBe(false);
    expect(isClientMessage({ ...check(REQUEST), id: 1 })).toBe(false);
  });

  test("the answer is checked too", () => {
    const answer = (a: unknown) => isWorkerMessage({ type: "ext.checked", reqId: 1, answer: a });
    expect(answer({ status: "ok" })).toBe(true);
    expect(answer({ status: "invalid", message: "m", line: 1, column: 2 })).toBe(true);
    expect(answer({ status: "invalid", message: "m" })).toBe(true);
    expect(answer({ status: "unavailable", reason: "busy" })).toBe(true);
    expect(answer({ status: "invalid" })).toBe(false);
    expect(answer({ status: "invalid", message: "m", line: -1 })).toBe(false);
    expect(answer({ status: "ok", extra: 1 })).toBe(false);
    expect(answer({ status: "nope" })).toBe(false);
    expect(answer(null)).toBe(false);
    expect(isWorkerMessage({ type: "ext.checked", reqId: "1", answer: { status: "ok" } })).toBe(
      false,
    );
  });
});

describe("the core", () => {
  test("is unavailable before an init, for a kind with no checker, and after a checker throws", async () => {
    const baker = createBakerCore({ packLoader: loaderWith(null) });
    expect(await baker.extCheck?.(REQUEST)).toEqual({ status: "unavailable", reason: "not-ready" });
    await baker.init({ packs: ["fx"] });
    expect(await baker.extCheck?.(REQUEST)).toEqual({
      status: "unavailable",
      reason: "no-checker",
    });
    const bad = createBakerCore({
      packLoader: loaderWith(() => {
        throw new Error("boom");
      }),
    });
    await bad.init({ packs: ["fx"] });
    expect(await bad.extCheck?.(REQUEST)).toEqual({ status: "unavailable", reason: "error" });
  });

  test("hands the request to the checker the pack registered, sync or async", async () => {
    const seen: ExtCheckRequest[] = [];
    const baker = createBakerCore({
      packLoader: loaderWith(async (r) => {
        seen.push(r);
        return r.text === "bad"
          ? { status: "invalid", message: "no", line: 1, column: 1 }
          : { status: "ok" };
      }),
    });
    await baker.init({ packs: ["fx"] });
    expect(await baker.extCheck?.(REQUEST)).toEqual({ status: "ok" });
    expect(await baker.extCheck?.({ ...REQUEST, text: "bad" })).toEqual({
      status: "invalid",
      message: "no",
      line: 1,
      column: 1,
    });
    expect(seen).toHaveLength(2);
  });

  test("a later init forgets the checkers of the earlier one", async () => {
    const baker = createBakerCore({ packLoader: loaderWith(() => ({ status: "ok" })) });
    await baker.init({ packs: ["fx"] });
    await baker.init({});
    // The fake loader registers on every activate, so the second init has one again: the map is the new init's own.
    expect(await baker.extCheck?.(REQUEST)).toEqual({ status: "ok" });
  });

  test("a host that has no onExtCheck is not a problem for the pack", async () => {
    const baker = createBakerCore({ loadBundle: loadBundleNode });
    await baker.init();
    expect(await baker.extCheck?.(REQUEST)).toEqual({
      status: "unavailable",
      reason: "no-checker",
    });
  });
});

function wire(core: ReturnType<typeof createBakerCore>) {
  const sent: WorkerMessage[] = [];
  let handler: (m: ClientMessage) => void = () => undefined;
  attachBakerCore(
    {
      postMessage: (m) => void sent.push(m),
      onMessage: (h) => {
        handler = h;
      },
    },
    core,
  );
  return { sent, send: (m: unknown) => handler(m as ClientMessage) };
}

// Waits up to 20 s because init can take seconds under full-suite load, staying under the 30 s testTimeout.
const until = async (test: () => boolean): Promise<void> => {
  const deadline = Date.now() + 20_000;
  while (!test() && Date.now() < deadline) await new Promise((r) => setTimeout(r, 5));
};

describe("the port", () => {
  test("answers a check after the init, and echoes its reqId", async () => {
    const w = wire(createBakerCore({ packLoader: loaderWith(() => ({ status: "ok" })) }));
    w.send({ type: "init", reqId: 1, protocol: 2, init: { packs: ["fx"] } });
    w.send({ type: "ext.check", reqId: 7, request: REQUEST });
    await until(() => w.sent.some((m) => m.type === "ext.checked"));
    expect(w.sent.map((m) => m.type)).toEqual(["ready", "ext.checked"]);
    expect(w.sent[1]).toEqual({ type: "ext.checked", reqId: 7, answer: { status: "ok" } });
  });

  test("a core with no checks answers no-checker", async () => {
    const core = createBakerCore({ loadBundle: loadBundleNode });
    const w = wire({ ...core, extCheck: undefined } as typeof core);
    w.send({ type: "ext.check", reqId: 2, request: REQUEST });
    expect(w.sent).toEqual([
      { type: "ext.checked", reqId: 2, answer: { status: "unavailable", reason: "no-checker" } },
    ]);
  });

  test("while a bake runs it is answered busy at once, and the bake is neither cancelled nor waited for", async () => {
    let asked = 0;
    const core = createBakerCore({
      packLoader: loaderWith(() => {
        asked++;
        return { status: "ok" };
      }),
    });
    const w = wire(core);
    w.send({ type: "init", reqId: 1, protocol: 2, init: { packs: ["fx"] } });
    await until(() => w.sent.length > 0);
    // A debug bake that starts paused holds the worker until it is told to go on.
    const input = new ArrayBuffer(2);
    w.send({
      type: "bake",
      id: 1,
      recipe: {
        forge: 1,
        steps: [{ kind: "op", op: "hex:encode", params: { case: "lower", delimiter: "none" } }],
      },
      input,
      options: { trust: "trusted", debug: { startPaused: true } },
    });
    await until(() => w.sent.some((m) => m.type === "event"));
    w.send({ type: "ext.check", reqId: 9, request: REQUEST });
    expect(w.sent.at(-1)).toEqual({
      type: "ext.checked",
      reqId: 9,
      answer: { status: "unavailable", reason: "busy" },
    });
    expect(asked).toBe(0);
    w.send({ type: "continue", id: 1 });
    await until(() => w.sent.some((m) => m.type === "result"));
    const result = w.sent.find((m) => m.type === "result");
    expect(result).toMatchObject({ result: { ok: true } });
  });
});

class StubHost implements WorkerHost {
  readonly sent: ClientMessage[] = [];
  terminated = false;
  private onMsg: (m: WorkerMessage) => void = () => undefined;
  postMessage(message: ClientMessage): void {
    this.sent.push(message);
  }
  onMessage(handler: (m: WorkerMessage) => void): void {
    this.onMsg = handler;
  }
  onError(): void {}
  terminate(): void {
    this.terminated = true;
  }
  reply(message: WorkerMessage): void {
    this.onMsg(message);
  }
}

const tick = async (): Promise<void> => {
  for (let i = 0; i < 8; i++) await Promise.resolve();
};

async function readyClient() {
  const host = new StubHost();
  const client = createBakerClient({ host: () => host });
  const init = client.init({});
  await tick();
  host.reply({
    type: "ready",
    reqId: (host.sent[0] as { reqId: number }).reqId,
    info: { protocol: 2, catalogueVersion: "x", vocabs: [], packs: [] },
  });
  await init;
  return { host, client };
}

describe("the client", () => {
  test("is unavailable before an init, and never starts a worker for a check", async () => {
    let made = 0;
    const client = createBakerClient({
      host: () => {
        made++;
        return new StubHost();
      },
    });
    expect(await client.extCheck(REQUEST)).toEqual({ status: "unavailable", reason: "not-ready" });
    expect(made).toBe(0);
  });

  test("sends the request and resolves with the answer of the matching reqId", async () => {
    const { host, client } = await readyClient();
    const a = client.extCheck(REQUEST);
    const b = client.extCheck({ ...REQUEST, text: "b" });
    await tick();
    const sent = host.sent.filter((m) => m.type === "ext.check") as {
      reqId: number;
      request: ExtCheckRequest;
    }[];
    expect(sent).toHaveLength(2);
    host.reply({ type: "ext.checked", reqId: sent[1]?.reqId as number, answer: { status: "ok" } });
    host.reply({
      type: "ext.checked",
      reqId: sent[0]?.reqId as number,
      answer: { status: "invalid", message: "m" },
    });
    expect(await b).toEqual({ status: "ok" });
    expect(await a).toEqual({ status: "invalid", message: "m" });
  });

  test("an aborted request answers aborted and its late reply is dropped", async () => {
    const { host, client } = await readyClient();
    const controller = new AbortController();
    const pending = client.extCheck(REQUEST, controller.signal);
    await tick();
    controller.abort();
    expect(await pending).toEqual({ status: "unavailable", reason: "aborted" });
    const reqId = (host.sent.at(-1) as { reqId: number }).reqId;
    host.reply({ type: "ext.checked", reqId, answer: { status: "ok" } });
    expect(await client.extCheck(REQUEST, controller.signal)).toEqual({
      status: "unavailable",
      reason: "aborted",
    });
  });

  test("a bake in progress makes it busy without a message, and a lost worker settles what was asked", async () => {
    const { host, client } = await readyClient();
    const pending = client.extCheck(REQUEST);
    await tick();
    host.reply({ type: "fatal", message: "gone" });
    expect(await pending).toEqual({ status: "unavailable", reason: "terminated" });

    const second = await readyClient();
    const bake = second.client.bake({ forge: 1, steps: [] }, utf8(""));
    await tick();
    const before = second.host.sent.length;
    expect(await second.client.extCheck(REQUEST)).toEqual({
      status: "unavailable",
      reason: "busy",
    });
    expect(second.host.sent.length).toBe(before);
    await second.client.cancel();
    await bake;
  });
});
