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
 * `init` with pack ids (PACKS.md section 4.2): the guard, the core, the port and the client. The pack loader is a
 * fake over the real core bundle: the worker has no pack knowledge, and the real loader is tested in @forge/packs and
 * with this core in apps/web.
 */
import { PackInitError } from "@forge/ops";
import type { BakeContext, WorkerPackHost } from "@forge/ops";
import { loadBundleNode } from "@forge/ops/node";
import { afterEach, describe, expect, test, vi } from "vitest";
import { utf8 } from "../test/helpers.js";
import { createBakerClient } from "./client.js";
import { createBakerCore } from "./core.js";
import { attachBakerCore } from "./port.js";
import { isClientMessage, isWorkerMessage } from "./protocol.js";
import { DEFAULT_INIT_TIMEOUT_MS, InitError } from "./types.js";
import type { BakerPackLoader, ClientMessage, WorkerHost, WorkerMessage } from "./types.js";

const RECIPE = {
  forge: 1,
  steps: [{ kind: "op", op: "hex:encode", params: { case: "lower", delimiter: "none" } }],
};

interface Fake {
  readonly loader: BakerPackLoader;
  readonly asked: { names: unknown; packs: readonly string[] }[];
  readonly hosts: WorkerPackHost[];
}

/** A loader that knows the packs `fx1` and `fx2` (the second requires the first), over core's own bundle. */
function fakeLoader(activate?: (host: WorkerPackHost) => void): Fake {
  const asked: Fake["asked"] = [];
  const hosts: WorkerPackHost[] = [];
  return {
    asked,
    hosts,
    loader: {
      async loadBundle(names, packs) {
        asked.push({ names, packs });
        for (const id of packs) {
          if (id !== "fx1" && id !== "fx2") {
            throw new PackInitError("unknown-pack", `unknown pack '${id}'`, { pack: id });
          }
        }
        if (packs.includes("fx2") && !packs.includes("fx1")) {
          throw new PackInitError("pack-closure", "fx2 requires fx1", {
            pack: "fx2",
            missing: ["fx1"],
          });
        }
        return {
          ...(await loadBundleNode(names)),
          packs: [...packs],
          activate: (host) => {
            hosts.push(host);
            activate?.(host);
            return Promise.resolve();
          },
        };
      },
    },
  };
}

async function initFailure(promise: Promise<unknown>): Promise<InitError> {
  const e = await promise.then(
    () => undefined,
    (x: unknown) => x,
  );
  expect(e).toBeInstanceOf(InitError);
  return e as InitError;
}

describe("the guard", () => {
  const init = (value: unknown) => ({ type: "init", reqId: 1, protocol: 2, init: value });

  test.each([
    ["no packs", {}],
    ["an empty list", { packs: [] }],
    ["ids", { packs: ["relix", "media-2", "a"] }],
    ["packs with vocabs and units", { vocabs: "all", units: [], packs: ["demo"] }],
  ])("accepts %s", (_n, value) => {
    expect(isClientMessage(init(value))).toBe(true);
  });

  test.each([
    ["a string", { packs: "relix" }],
    ["a non-string id", { packs: [1] }],
    ["an empty id", { packs: [""] }],
    ["an upper-case id", { packs: ["Relix"] }],
    ["an id with a slash", { packs: ["a/b"] }],
    ["an id of 33 characters", { packs: ["a".repeat(33)] }],
    ["a duplicate", { packs: ["a", "a"] }],
    ["65 ids", { packs: Array.from({ length: 65 }, (_, i) => `p${String(i)}`) }],
    ["an unknown key", { packs: [], extra: 1 }],
  ])("rejects %s", (_n, value) => {
    expect(isClientMessage(init(value))).toBe(false);
  });

  test("accepts 64 ids of 32 characters", () => {
    const packs = Array.from(
      { length: 64 },
      (_, i) => `${"a".repeat(30)}${String(i).padStart(2, "0")}`,
    );
    expect(packs[0]).toHaveLength(32);
    expect(isClientMessage(init({ packs }))).toBe(true);
  });

  test("a ready message must echo packs", () => {
    const info = { protocol: 2, catalogueVersion: "0123456789abcdef", vocabs: [] };
    expect(isWorkerMessage({ type: "ready", reqId: 1, info })).toBe(false);
    expect(isWorkerMessage({ type: "ready", reqId: 1, info: { ...info, packs: ["demo"] } })).toBe(
      true,
    );
  });
});

describe("the core", () => {
  test("a baker without packs says so in InitInfo", async () => {
    const baker = createBakerCore({ loadBundle: loadBundleNode });
    expect((await baker.init()).packs).toEqual([]);
    expect((await baker.init({ packs: [] })).packs).toEqual([]);
  });

  test("a core-only baker refuses a pack id with E_PROTOCOL unknown-pack", async () => {
    const baker = createBakerCore({ loadBundle: loadBundleNode });
    const e = await initFailure(baker.init({ packs: ["demo"] }));
    expect(e.code).toBe("E_PROTOCOL");
    expect(e.detail).toMatchObject({ reason: "unknown-pack", pack: "demo" });
  });

  test("a baker with neither loader fails inside, not as a protocol error", async () => {
    const baker = createBakerCore({});
    await expect(baker.init()).rejects.toThrow(/neither loadBundle nor packLoader/);
  });

  test("the pack list reaches the loader, and the loaded packs are echoed in InitInfo", async () => {
    const fake = fakeLoader();
    const baker = createBakerCore({ packLoader: fake.loader });
    const info = await baker.init({ packs: ["fx1", "fx2"] });
    expect(info.packs).toEqual(["fx1", "fx2"]);
    expect(fake.asked).toEqual([{ names: "all", packs: ["fx1", "fx2"] }]);
    const none = await baker.init({ vocabs: ["hex"] });
    expect(none.packs).toEqual([]);
    expect(fake.asked[1]).toMatchObject({ packs: [] });
    expect(fake.asked[1]?.names).toContain("recipe");
  });

  test("a refusal of the loader is E_PROTOCOL with detail.reason and the rest of its detail", async () => {
    const baker = createBakerCore({ packLoader: fakeLoader().loader });
    const unknown = await initFailure(baker.init({ packs: ["ghost"] }));
    expect(unknown.code).toBe("E_PROTOCOL");
    expect(unknown.detail).toEqual({ reason: "unknown-pack", pack: "ghost" });
    const open = await initFailure(baker.init({ packs: ["fx2"] }));
    expect(open.detail).toEqual({ reason: "pack-closure", pack: "fx2", missing: ["fx1"] });
  });

  test("a failed init leaves the baker not ready", async () => {
    const baker = createBakerCore({ packLoader: fakeLoader().loader });
    await baker.init({ packs: ["fx1"] });
    await initFailure(baker.init({ packs: ["ghost"] }));
    const result = await baker.bake(RECIPE, utf8("hi"), { trust: "trusted" });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error.code).toBe("E_NOT_READY");
  });

  test("an error that is not a refusal stays an ordinary error", async () => {
    const baker = createBakerCore({
      packLoader: { loadBundle: () => Promise.reject(new Error("disk on fire")) },
    });
    const e = await baker.init({ packs: ["fx1"] }).catch((x: unknown) => x);
    expect(e).not.toBeInstanceOf(InitError);
    expect((e as Error).message).toBe("disk on fire");
  });

  test("activate gets the runtime, the catalogue and the enabled list; onBake brackets each bake", async () => {
    const events: string[] = [];
    const contexts: BakeContext[] = [];
    const fake = fakeLoader((host) => {
      host.onBake((bake) => {
        contexts.push(bake);
        events.push("start-1");
        return () => events.push("end-1");
      });
      host.onBake(() => {
        events.push("start-2");
        return () => events.push("end-2");
      });
      host.onBake(() => {
        events.push("start-3");
        throw new Error("a faulty hook");
      });
      host.onBake(() => {
        events.push("start-4");
        return () => {
          throw new Error("a faulty end");
        };
      });
    });
    const baker = createBakerCore({ packLoader: fake.loader });
    await baker.init({ packs: ["fx1"] });
    const host = fake.hosts[0] as WorkerPackHost;
    expect(host.enabledPacks).toEqual(["fx1"]);
    expect(host.catalogue.ops.length).toBeGreaterThan(0);
    expect(host.runtime.currentVocab()).toBeTypeOf("string");

    const first = await baker.bake(RECIPE, utf8("hi"), { trust: "trusted" });
    expect(first).toMatchObject({ ok: true, output: { kind: "str", text: "6869" } });
    expect(events).toEqual(["start-1", "start-2", "start-3", "start-4", "end-2", "end-1"]);
    const context = contexts[0] as BakeContext;
    expect(context.signal.aborted).toBe(false);
    expect(context.abortFlag).toBeNull();
    expect(context.limits.maxMillis).toBeGreaterThan(0);
    expect(context.deadlineAt).toBeGreaterThan(Date.now() - 1000);

    const flag = new Int32Array(new SharedArrayBuffer(4));
    await baker.bake(RECIPE, utf8("hi"), { trust: "trusted", abortFlag: flag });
    expect(contexts[1]?.abortFlag).toBe(flag);
  });

  test("a failed bake still runs the end hooks", async () => {
    const events: string[] = [];
    const baker = createBakerCore({
      packLoader: fakeLoader((host) => {
        host.onBake(() => {
          events.push("start");
          return () => events.push("end");
        });
      }).loader,
    });
    await baker.init({ packs: ["fx1"] });
    const bad = await baker.bake({ forge: 1, steps: [{ kind: "op", op: "nope:nope" }] }, utf8(""));
    expect(bad.ok).toBe(false);
    // An invalid recipe fails before the bake starts, so no hook ran; a valid one that fails at run time does.
    expect(events).toEqual([]);
    const bakeFail = await baker.bake(RECIPE, utf8("hi"), {
      trust: "trusted",
      limits: { maxSteps: 1 },
    });
    expect(bakeFail.ok).toBe(false);
    expect(events).toEqual(["start", "end"]);
  });

  test("the nested Magic baker gets the loader too", async () => {
    const fake = fakeLoader();
    const baker = createBakerCore({ packLoader: fake.loader });
    await baker.init({ packs: ["fx1"] });
    const result = await baker.bake(
      { forge: 1, steps: [{ kind: "op", op: "magic:magic", params: { depth: 1 } }] },
      utf8("68656c6c6f"),
      { trust: "trusted" },
    );
    expect(result.ok || result.error.code !== "E_INTERNAL").toBe(true);
    expect(fake.asked.length).toBeGreaterThanOrEqual(2);
    expect(fake.asked.at(-1)?.packs).toEqual(["fx1"]);
  });
});

interface Wire {
  readonly sent: WorkerMessage[];
  send(message: unknown): void;
  waitFor(type: WorkerMessage["type"]): Promise<WorkerMessage>;
}

function attach(core: ReturnType<typeof createBakerCore>): Wire {
  const sent: WorkerMessage[] = [];
  const waiters: { type: string; resolve: (m: WorkerMessage) => void }[] = [];
  let handler: (m: ClientMessage) => void = () => undefined;
  attachBakerCore(
    {
      postMessage(message) {
        sent.push(message);
        for (const w of [...waiters]) {
          if (w.type === message.type) {
            waiters.splice(waiters.indexOf(w), 1);
            w.resolve(message);
          }
        }
      },
      onMessage(h) {
        handler = h;
      },
    },
    core,
  );
  return {
    sent,
    send: (m) => handler(m as ClientMessage),
    waitFor: (type) =>
      new Promise((resolve) => {
        const hit = sent.find((m) => m.type === type);
        if (hit !== undefined) resolve(hit);
        else waiters.push({ type, resolve });
      }),
  };
}

describe("the port", () => {
  test("ready echoes the packs", async () => {
    const wire = attach(createBakerCore({ packLoader: fakeLoader().loader }));
    wire.send({ type: "init", reqId: 1, protocol: 2, init: { packs: ["fx1"] } });
    expect(await wire.waitFor("ready")).toMatchObject({ reqId: 1, info: { packs: ["fx1"] } });
  });

  test("a refused pack list is an init-error with E_PROTOCOL and the reason in detail", async () => {
    const wire = attach(createBakerCore({ packLoader: fakeLoader().loader }));
    wire.send({ type: "init", reqId: 3, protocol: 2, init: { packs: ["ghost"] } });
    expect(await wire.waitFor("init-error")).toMatchObject({
      reqId: 3,
      error: { code: "E_PROTOCOL", detail: { reason: "unknown-pack", pack: "ghost" } },
    });
  });

  test("a protocol 1 client is still refused with E_PROTOCOL, packs or not", async () => {
    const wire = attach(createBakerCore({ packLoader: fakeLoader().loader }));
    wire.send({ type: "init", reqId: 4, protocol: 1, init: { packs: ["fx1"] } });
    expect(await wire.waitFor("init-error")).toMatchObject({
      reqId: 4,
      error: { code: "E_PROTOCOL" },
    });
    expect(wire.sent.some((m) => m.type === "ready")).toBe(false);
  });

  test("an init that fails for another reason stays E_INTERNAL with empty detail", async () => {
    const wire = attach(
      createBakerCore({ packLoader: { loadBundle: () => Promise.reject(new Error("boom")) } }),
    );
    wire.send({ type: "init", reqId: 5, protocol: 2, init: {} });
    expect(await wire.waitFor("init-error")).toMatchObject({
      error: { code: "E_INTERNAL", message: "boom", detail: {} },
    });
  });

  test("a malformed pack list is fatal, as any malformed message is", async () => {
    const wire = attach(createBakerCore({ packLoader: fakeLoader().loader }));
    wire.send({ type: "init", reqId: 6, protocol: 2, init: { packs: "demo" } });
    expect(await wire.waitFor("fatal")).toMatchObject({ message: "malformed message" });
  });
});

const tick = async (): Promise<void> => {
  for (let i = 0; i < 5; i++) await Promise.resolve();
};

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

describe("the client", () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  test("an init-error rejects with an InitError that carries the code and the detail", async () => {
    const host = new StubHost();
    const client = createBakerClient({ host: () => host });
    const attempt = client.init({ packs: ["ghost"] });
    await tick();
    const reqId = (host.sent[0] as { reqId: number }).reqId;
    expect(host.sent[0]).toMatchObject({ init: { packs: ["ghost"] } });
    host.reply({
      type: "init-error",
      reqId,
      error: {
        code: "E_PROTOCOL",
        message: "unknown pack 'ghost'",
        path: null,
        word: null,
        detail: { reason: "unknown-pack", pack: "ghost" },
      },
    });
    const e = await initFailure(attempt);
    expect(e.code).toBe("E_PROTOCOL");
    expect(e.message).toBe("unknown pack 'ghost'");
    expect(e.detail).toEqual({ reason: "unknown-pack", pack: "ghost" });
  });

  test("an init that does not answer in initTimeoutMs ends the worker and rejects", async () => {
    vi.useFakeTimers();
    const hosts: StubHost[] = [];
    const client = createBakerClient({
      host: () => {
        const h = new StubHost();
        hosts.push(h);
        return h;
      },
      initTimeoutMs: 500,
    });
    const attempt = client.init({ packs: ["slow"] });
    const settled = initFailure(attempt);
    await vi.advanceTimersByTimeAsync(499);
    expect(hosts[0]?.terminated).toBe(false);
    await vi.advanceTimersByTimeAsync(2);
    const e = await settled;
    expect(e.code).toBe("E_LIMIT_TIME");
    expect(e.detail).toEqual({ reason: "init-timeout" });
    expect(hosts[0]?.terminated).toBe(true);
    // The init that did not finish is not replayed: the next bake is not ready, and no new worker is created for it.
    const result = await client.bake({ forge: 1, steps: [] }, new Uint8Array());
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error.code).toBe("E_NOT_READY");
    expect(hosts).toHaveLength(1);
  });

  test("an init that answers in time is not disturbed by its deadline", async () => {
    vi.useFakeTimers();
    const host = new StubHost();
    const client = createBakerClient({ host: () => host, initTimeoutMs: 500 });
    const attempt = client.init();
    await tick();
    host.reply({
      type: "ready",
      reqId: (host.sent[0] as { reqId: number }).reqId,
      info: { protocol: 2, catalogueVersion: "0123456789abcdef", vocabs: [], packs: [] },
    });
    await attempt;
    await vi.advanceTimersByTimeAsync(10_000);
    expect(host.terminated).toBe(false);
  });

  test("the default deadline is 20 seconds, and 0 or Infinity turn it off", async () => {
    expect(DEFAULT_INIT_TIMEOUT_MS).toBe(20_000);
    vi.useFakeTimers();
    for (const initTimeoutMs of [0, Infinity]) {
      const host = new StubHost();
      const client = createBakerClient({ host: () => host, initTimeoutMs });
      void client.init().catch(() => undefined);
      await vi.advanceTimersByTimeAsync(60_000);
      expect(host.terminated).toBe(false);
    }
    const host = new StubHost();
    const client = createBakerClient({ host: () => host });
    const attempt = initFailure(client.init());
    await vi.advanceTimersByTimeAsync(19_999);
    expect(host.terminated).toBe(false);
    await vi.advanceTimersByTimeAsync(2);
    await attempt;
    expect(host.terminated).toBe(true);
  });
});
