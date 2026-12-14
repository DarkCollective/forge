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
 * The generic `ext.view` request (RELIX.md section 9.1): the guards, the core's dispatch to the viewer a pack registered, the
 * port's rule that a view never waits for or cancels a bake, and the client's promise.
 */
import type { ExtViewAnswer, ExtViewRequest, WorkerPackHost } from "@forge/ops";
import { loadBundleNode } from "@forge/ops/node";
import { describe, expect, test } from "vitest";
import { createBakerClient } from "./client.js";
import { createBakerCore } from "./core.js";
import { attachBakerCore } from "./port.js";
import { MAX_EXT_VIEW_UNITS, isClientMessage, isWorkerMessage } from "./protocol.js";
import type { BakerPackLoader, ClientMessage, WorkerHost, WorkerMessage } from "./types.js";

const REQUEST: ExtViewRequest = { kind: "fx-view", payload: '{"recipe":{"steps":[]}}' };
const view = (request: unknown) => ({ type: "ext.view", reqId: 1, request });

function loaderWith(
  viewer: ((r: ExtViewRequest) => ExtViewAnswer | Promise<ExtViewAnswer>) | null,
): BakerPackLoader {
  return {
    async loadBundle(names, packs) {
      return {
        ...(await loadBundleNode(names)),
        packs: [...packs],
        activate(host: WorkerPackHost) {
          if (viewer !== null) host.onExtView?.("fx-view", viewer);
          return Promise.resolve();
        },
      };
    },
  };
}

describe("the guards", () => {
  test("accept a request, and refuse what is not one", () => {
    expect(isClientMessage(view(REQUEST))).toBe(true);
    expect(isClientMessage(view({ ...REQUEST, payload: "x".repeat(MAX_EXT_VIEW_UNITS) }))).toBe(
      true,
    );
    for (const bad of [
      { ...REQUEST, extra: 1 },
      { ...REQUEST, kind: undefined },
      { ...REQUEST, payload: 3 },
      { ...REQUEST, payload: "x".repeat(MAX_EXT_VIEW_UNITS + 1) },
    ]) {
      expect(isClientMessage(view(bad))).toBe(false);
    }
    expect(isClientMessage({ type: "ext.view", reqId: -1, request: REQUEST })).toBe(false);
    expect(isClientMessage({ ...view(REQUEST), id: 1 })).toBe(false);
  });

  test("the answer is checked too", () => {
    const answer = (a: unknown) => isWorkerMessage({ type: "ext.viewed", reqId: 1, answer: a });
    const notes = [{ message: "m", paths: ["/steps/0"] }];
    expect(answer({ status: "ok", text: "t", notes })).toBe(true);
    expect(answer({ status: "failed", message: "m", notes: [] })).toBe(true);
    expect(answer({ status: "unavailable", reason: "busy" })).toBe(true);
    expect(answer({ status: "ok", text: "t" })).toBe(false);
    expect(answer({ status: "ok", text: 1, notes })).toBe(false);
    expect(answer({ status: "ok", text: "t", notes: [{ message: "m", paths: [1] }] })).toBe(false);
    expect(answer({ status: "ok", text: "t", notes: [{ message: "m" }] })).toBe(false);
    expect(answer({ status: "ok", text: "t", notes, extra: 1 })).toBe(false);
    expect(answer({ status: "nope" })).toBe(false);
  });
});

describe("the core", () => {
  test("is unavailable before an init and for a kind with no viewer", async () => {
    const baker = createBakerCore({ packLoader: loaderWith(null) });
    expect(await baker.extView?.(REQUEST)).toEqual({ status: "unavailable", reason: "not-ready" });
    await baker.init({ packs: ["fx"] });
    expect(await baker.extView?.(REQUEST)).toEqual({ status: "unavailable", reason: "no-viewer" });
  });

  test("hands the request to the viewer, and a viewer that throws is a failed answer", async () => {
    const ok = createBakerCore({
      packLoader: loaderWith(async (r) => ({ status: "ok", text: r.payload, notes: [] })),
    });
    await ok.init({ packs: ["fx"] });
    expect(await ok.extView?.(REQUEST)).toEqual({ status: "ok", text: REQUEST.payload, notes: [] });
    const bad = createBakerCore({
      packLoader: loaderWith(() => {
        throw new Error("boom");
      }),
    });
    await bad.init({ packs: ["fx"] });
    expect(await bad.extView?.(REQUEST)).toEqual({ status: "failed", message: "boom", notes: [] });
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
  test("answers a view after the init, and echoes its reqId", async () => {
    const w = wire(
      createBakerCore({ packLoader: loaderWith(() => ({ status: "ok", text: "t", notes: [] })) }),
    );
    w.send({ type: "init", reqId: 1, protocol: 2, init: { packs: ["fx"] } });
    w.send({ type: "ext.view", reqId: 7, request: REQUEST });
    await until(() => w.sent.some((m) => m.type === "ext.viewed"));
    expect(w.sent.map((m) => m.type)).toEqual(["ready", "ext.viewed"]);
    expect(w.sent[1]).toEqual({
      type: "ext.viewed",
      reqId: 7,
      answer: { status: "ok", text: "t", notes: [] },
    });
  });

  test("a core with no viewing answers no-viewer", () => {
    const core = createBakerCore({ loadBundle: loadBundleNode });
    const w = wire({ ...core, extView: undefined } as typeof core);
    w.send({ type: "ext.view", reqId: 2, request: REQUEST });
    expect(w.sent).toEqual([
      { type: "ext.viewed", reqId: 2, answer: { status: "unavailable", reason: "no-viewer" } },
    ]);
  });

  test("while a bake runs it is answered busy at once, and the bake is neither cancelled nor waited for", async () => {
    let asked = 0;
    const core = createBakerCore({
      packLoader: loaderWith(() => {
        asked++;
        return { status: "ok", text: "", notes: [] };
      }),
    });
    const w = wire(core);
    w.send({ type: "init", reqId: 1, protocol: 2, init: { packs: ["fx"] } });
    await until(() => w.sent.length > 0);
    w.send({
      type: "bake",
      id: 1,
      recipe: {
        forge: 1,
        steps: [{ kind: "op", op: "hex:encode", params: { case: "lower", delimiter: "none" } }],
      },
      input: new ArrayBuffer(2),
      options: { trust: "trusted", debug: { startPaused: true } },
    });
    await until(() => w.sent.some((m) => m.type === "event"));
    w.send({ type: "ext.view", reqId: 9, request: REQUEST });
    expect(w.sent.at(-1)).toEqual({
      type: "ext.viewed",
      reqId: 9,
      answer: { status: "unavailable", reason: "busy" },
    });
    expect(asked).toBe(0);
    w.send({ type: "continue", id: 1 });
    await until(() => w.sent.some((m) => m.type === "result"));
    expect(w.sent.find((m) => m.type === "result")).toMatchObject({ result: { ok: true } });
  });
});

class StubHost implements WorkerHost {
  readonly sent: ClientMessage[] = [];
  private onMsg: (m: WorkerMessage) => void = () => undefined;
  postMessage(message: ClientMessage): void {
    this.sent.push(message);
  }
  onMessage(handler: (m: WorkerMessage) => void): void {
    this.onMsg = handler;
  }
  onError(): void {}
  terminate(): void {}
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
  test("is unavailable before an init, and never starts a worker for a view", async () => {
    let made = 0;
    const client = createBakerClient({
      host: () => {
        made++;
        return new StubHost();
      },
    });
    expect(await client.extView(REQUEST)).toEqual({ status: "unavailable", reason: "not-ready" });
    expect(made).toBe(0);
  });

  test("resolves with the answer of the matching reqId", async () => {
    const { host, client } = await readyClient();
    const a = client.extView(REQUEST);
    const b = client.extView({ ...REQUEST, payload: "b" });
    await tick();
    const sent = host.sent.filter((m) => m.type === "ext.view") as { reqId: number }[];
    expect(sent).toHaveLength(2);
    host.reply({
      type: "ext.viewed",
      reqId: sent[1]?.reqId as number,
      answer: { status: "ok", text: "b", notes: [] },
    });
    host.reply({
      type: "ext.viewed",
      reqId: sent[0]?.reqId as number,
      answer: { status: "failed", message: "m", notes: [] },
    });
    expect(await b).toEqual({ status: "ok", text: "b", notes: [] });
    expect(await a).toEqual({ status: "failed", message: "m", notes: [] });
  });

  test("an aborted request answers aborted, and a lost worker settles what was asked", async () => {
    const { host, client } = await readyClient();
    const controller = new AbortController();
    const pending = client.extView(REQUEST, controller.signal);
    await tick();
    controller.abort();
    expect(await pending).toEqual({ status: "unavailable", reason: "aborted" });
    const second = client.extView(REQUEST);
    await tick();
    host.reply({ type: "fatal", message: "gone" });
    expect(await second).toEqual({ status: "unavailable", reason: "terminated" });
  });
});
