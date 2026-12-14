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
 * The generic `ext.count` request (RELIX.md RQ2): the guards, the core's dispatch to the counter a pack registered and the
 * limits it hands it, the port's rule that a count never waits for a bake, and the client's promise, flag and watchdog. The
 * hook of a step's output (`onStepOutput`) is tested with the relix pack, whose relation kind reads what it made ready.
 */
import type { ExtCountAnswer, ExtCountContext, ExtCountRequest, WorkerPackHost } from "@forge/ops";
import { loadBundleNode } from "@forge/ops/node";
import { describe, expect, test, vi } from "vitest";
import { utf8 } from "../test/helpers.js";
import { createBakerClient } from "./client.js";
import { createBakerCore } from "./core.js";
import { attachBakerCore } from "./port.js";
import { isClientMessage, isWorkerMessage } from "./protocol.js";
import type { BakerPackLoader, ClientMessage, WorkerHost, WorkerMessage } from "./types.js";

const REQUEST: ExtCountRequest = { kind: "fx-rel", path: "/steps/1" };
const count = (request: unknown, extra: Record<string, unknown> = {}) => ({
  type: "ext.count",
  reqId: 1,
  request,
  ...extra,
});

type Counter = (r: ExtCountRequest, c: ExtCountContext) => ExtCountAnswer | Promise<ExtCountAnswer>;

function loaderWith(counter: Counter | null): BakerPackLoader {
  return {
    async loadBundle(names, packs) {
      return {
        ...(await loadBundleNode(names)),
        packs: [...packs],
        activate(host: WorkerPackHost) {
          if (counter !== null) host.onExtCount?.("fx-rel", counter);
          return Promise.resolve();
        },
      };
    },
  };
}

describe("the guards", () => {
  test("accept a request, with and without a flag", () => {
    expect(isClientMessage(count(REQUEST))).toBe(true);
    expect(isClientMessage(count(REQUEST, { abort: new SharedArrayBuffer(4) }))).toBe(true);
  });

  test.each([
    ["an unknown key", { ...REQUEST, extra: 1 }],
    ["no kind", { ...REQUEST, kind: undefined }],
    ["a path that is not a string", { ...REQUEST, path: 3 }],
    ["a path that is far too long", { ...REQUEST, path: "x".repeat(16_385) }],
  ])("refuse %s", (_n, request) => {
    expect(isClientMessage(count(request))).toBe(false);
  });

  test("refuse a flag that is not shared, a bad reqId and an extra key", () => {
    expect(isClientMessage(count(REQUEST, { abort: new ArrayBuffer(4) }))).toBe(false);
    expect(isClientMessage({ type: "ext.count", reqId: -1, request: REQUEST })).toBe(false);
    expect(isClientMessage(count(REQUEST, { id: 1 }))).toBe(false);
  });

  test("the answer is checked too", () => {
    const answer = (a: unknown) => isWorkerMessage({ type: "ext.counted", reqId: 1, answer: a });
    expect(answer({ status: "ok", rows: 0 })).toBe(true);
    expect(answer({ status: "ok", rows: 12_000 })).toBe(true);
    expect(answer({ status: "failed", code: "E_LIMIT_TIME", message: "m" })).toBe(true);
    expect(answer({ status: "unavailable", reason: "busy" })).toBe(true);
    expect(answer({ status: "ok", rows: -1 })).toBe(false);
    expect(answer({ status: "ok", rows: 1.5 })).toBe(false);
    expect(answer({ status: "ok" })).toBe(false);
    expect(answer({ status: "failed", code: "E" })).toBe(false);
    expect(answer({ status: "ok", rows: 1, extra: 1 })).toBe(false);
    expect(answer({ status: "nope" })).toBe(false);
    expect(answer(null)).toBe(false);
  });
});

describe("the core", () => {
  test("is unavailable before an init and for a kind with no counter, and a throw is a failure", async () => {
    const baker = createBakerCore({ packLoader: loaderWith(null) });
    expect(await baker.extCount?.(REQUEST)).toEqual({ status: "unavailable", reason: "not-ready" });
    await baker.init({ packs: ["fx"] });
    expect(await baker.extCount?.(REQUEST)).toEqual({
      status: "unavailable",
      reason: "no-counter",
    });
    const bad = createBakerCore({
      packLoader: loaderWith(() => {
        throw new Error("boom");
      }),
    });
    await bad.init({ packs: ["fx"] });
    expect(await bad.extCount?.(REQUEST)).toEqual({
      status: "failed",
      code: "E_INTERNAL",
      message: "boom",
    });
  });

  test("hands the counter the flag, the limits of an untrusted bake and a deadline at their time limit", async () => {
    let seen: ExtCountContext | undefined;
    const baker = createBakerCore({
      packLoader: loaderWith((_r, c) => {
        seen = c;
        return { status: "ok", rows: 7 };
      }),
    });
    await baker.init({ packs: ["fx"] });
    const flag = new Int32Array(new SharedArrayBuffer(4));
    const before = Date.now();
    expect(await baker.extCount?.(REQUEST, { abortFlag: flag })).toEqual({
      status: "ok",
      rows: 7,
    });
    expect(seen?.abortFlag).toBe(flag);
    expect(seen?.limits.maxMillis).toBe(10_000);
    expect(seen?.deadlineAt).toBeGreaterThanOrEqual(before + 10_000);
    expect(seen?.deadlineAt).toBeLessThanOrEqual(Date.now() + 10_000);
    await baker.extCount?.(REQUEST);
    expect(seen?.abortFlag).toBeNull();
  });

  test("a host that has no onExtCount is not a problem for the pack", async () => {
    const baker = createBakerCore({ loadBundle: loadBundleNode });
    await baker.init();
    expect(await baker.extCount?.(REQUEST)).toEqual({
      status: "unavailable",
      reason: "no-counter",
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
  test("answers a count after the init, echoes its reqId and passes the shared flag", async () => {
    let flag: Int32Array | null = null;
    const w = wire(
      createBakerCore({
        packLoader: loaderWith((_r, c) => {
          flag = c.abortFlag;
          return { status: "ok", rows: 3 };
        }),
      }),
    );
    w.send({ type: "init", reqId: 1, protocol: 2, init: { packs: ["fx"] } });
    const sab = new SharedArrayBuffer(4);
    w.send({ type: "ext.count", reqId: 7, request: REQUEST, abort: sab });
    await until(() => w.sent.some((m) => m.type === "ext.counted"));
    expect(w.sent.map((m) => m.type)).toEqual(["ready", "ext.counted"]);
    expect(w.sent[1]).toEqual({
      type: "ext.counted",
      reqId: 7,
      answer: { status: "ok", rows: 3 },
    });
    expect((flag as Int32Array | null)?.buffer).toBe(sab);
  });

  test("a core with no counts answers no-counter", () => {
    const core = createBakerCore({ loadBundle: loadBundleNode });
    const w = wire({ ...core, extCount: undefined } as typeof core);
    w.send({ type: "ext.count", reqId: 2, request: REQUEST });
    expect(w.sent).toEqual([
      { type: "ext.counted", reqId: 2, answer: { status: "unavailable", reason: "no-counter" } },
    ]);
  });

  test("while a bake runs it is answered busy at once, and the bake is neither cancelled nor waited for", async () => {
    let asked = 0;
    const w = wire(
      createBakerCore({
        packLoader: loaderWith(() => {
          asked++;
          return { status: "ok", rows: 1 };
        }),
      }),
    );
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
    w.send({ type: "ext.count", reqId: 9, request: REQUEST });
    expect(w.sent.at(-1)).toEqual({
      type: "ext.counted",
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

async function readyClient(options: { cancelGraceMs?: number; deadlineGraceMs?: number } = {}) {
  const host = new StubHost();
  const client = createBakerClient({ host: () => host, ...options });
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

const counts = (host: StubHost) =>
  host.sent.filter((m) => m.type === "ext.count") as {
    reqId: number;
    request: ExtCountRequest;
    abort?: SharedArrayBuffer;
  }[];

describe("the client", () => {
  test("is unavailable before an init, and never starts a worker for a count", async () => {
    let made = 0;
    const client = createBakerClient({
      host: () => {
        made++;
        return new StubHost();
      },
    });
    expect(await client.extCount(REQUEST)).toEqual({ status: "unavailable", reason: "not-ready" });
    expect(made).toBe(0);
  });

  test("sends the request and resolves with the answer of the matching reqId", async () => {
    const { host, client } = await readyClient();
    const a = client.extCount(REQUEST);
    const b = client.extCount({ ...REQUEST, path: "/steps/2" });
    await tick();
    const sent = counts(host);
    expect(sent).toHaveLength(2);
    host.reply({
      type: "ext.counted",
      reqId: sent[1]?.reqId as number,
      answer: { status: "ok", rows: 2 },
    });
    host.reply({
      type: "ext.counted",
      reqId: sent[0]?.reqId as number,
      answer: { status: "failed", code: "E_LIMIT_TIME", message: "m" },
    });
    expect(await b).toEqual({ status: "ok", rows: 2 });
    expect(await a).toEqual({ status: "failed", code: "E_LIMIT_TIME", message: "m" });
  });

  test("an aborted count answers aborted, its late reply is dropped, and the worker that does not stop is ended", async () => {
    vi.useFakeTimers();
    try {
      const { host, client } = await readyClient({ cancelGraceMs: 500 });
      const controller = new AbortController();
      const pending = client.extCount(REQUEST, { signal: controller.signal });
      await vi.advanceTimersByTimeAsync(0);
      controller.abort();
      expect(await pending).toEqual({ status: "unavailable", reason: "aborted" });
      expect(host.terminated).toBe(false);
      await vi.advanceTimersByTimeAsync(499);
      expect(host.terminated).toBe(false);
      await vi.advanceTimersByTimeAsync(2);
      expect(host.terminated).toBe(true);
    } finally {
      vi.useRealTimers();
    }
  });

  test("a worker that answers after the abort is not ended", async () => {
    vi.useFakeTimers();
    try {
      const { host, client } = await readyClient({ cancelGraceMs: 500 });
      const controller = new AbortController();
      const pending = client.extCount(REQUEST, { signal: controller.signal });
      await vi.advanceTimersByTimeAsync(0);
      controller.abort();
      await pending;
      host.reply({
        type: "ext.counted",
        reqId: counts(host)[0]?.reqId as number,
        answer: { status: "failed", code: "E_ABORTED", message: "stopped" },
      });
      await vi.advanceTimersByTimeAsync(5_000);
      expect(host.terminated).toBe(false);
    } finally {
      vi.useRealTimers();
    }
  });

  test("a count that runs past the time of an untrusted bake ends the worker with E_LIMIT_TIME", async () => {
    vi.useFakeTimers();
    try {
      const { host, client } = await readyClient({ deadlineGraceMs: 1_000 });
      const pending = client.extCount(REQUEST);
      await vi.advanceTimersByTimeAsync(10_999);
      expect(host.terminated).toBe(false);
      await vi.advanceTimersByTimeAsync(2);
      expect(await pending).toMatchObject({ status: "failed", code: "E_LIMIT_TIME" });
      expect(host.terminated).toBe(true);
    } finally {
      vi.useRealTimers();
    }
  });

  test("a bake that starts stops a count that is running, and a lost worker settles it", async () => {
    const { client } = await readyClient();
    const pending = client.extCount(REQUEST);
    await tick();
    const bake = client.bake({ forge: 1, steps: [] }, utf8(""));
    expect(await pending).toEqual({ status: "unavailable", reason: "aborted" });
    await tick();
    await client.cancel();
    await bake;

    const second = await readyClient();
    const lost = second.client.extCount(REQUEST);
    await tick();
    second.host.reply({ type: "fatal", message: "gone" });
    expect(await lost).toEqual({ status: "unavailable", reason: "terminated" });
  });

  test("is busy, without a message, while a bake is in progress", async () => {
    const { host, client } = await readyClient();
    const bake = client.bake({ forge: 1, steps: [] }, utf8(""));
    await tick();
    const before = host.sent.length;
    expect(await client.extCount(REQUEST)).toEqual({ status: "unavailable", reason: "busy" });
    expect(host.sent.length).toBe(before);
    await client.cancel();
    await bake;
  });
});
