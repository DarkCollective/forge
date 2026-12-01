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
 * The main-thread client (RECIPES.md sections 8.5 and 8.7): promises over a `WorkerHost`, the shared
 * abort flag, and the watchdog that terminates a worker that cannot be stopped any other way.
 */
import { checkBakeInputs } from "./inputs.js";
import { effectiveLimits } from "./limits.js";
import { isWorkerMessage } from "./protocol.js";
import {
  DEFAULT_INIT_TIMEOUT_MS,
  InitError,
  PROTOCOL_VERSION,
  WATCHDOG_DEFAULTS,
} from "./types.js";
import type {
  BakeError,
  BakeErrorCode,
  BakeEvent,
  BakeOptions,
  BakeResult,
  BakerClient,
  BakerInit,
  AbortLike,
  CreateBakerClientFn,
  ExtCheckAnswer,
  ExtCheckRequest,
  ExtCountAnswer,
  ExtCountControl,
  ExtCountRequest,
  ExtViewAnswer,
  ExtViewRequest,
  InitInfo,
  SerialBakeOptions,
  WireInput,
  WorkerHost,
  WorkerMessage,
} from "./types.js";

/** Longest delay a timer can take. */
const MAX_TIMER = 2 ** 31 - 1;

interface PendingInit {
  readonly resolve: (info: InitInfo) => void;
  readonly reject: (error: Error) => void;
  timer: unknown;
}

interface PendingCheck {
  readonly resolve: (answer: ExtCheckAnswer) => void;
}

interface PendingView {
  readonly resolve: (answer: ExtViewAnswer) => void;
}

/** A count that the worker has been asked for and has not answered. */
interface PendingCount {
  readonly resolve: (answer: ExtCountAnswer) => void;
  readonly flag: Int32Array | null;
  /** The watchdog: ends the worker if it has not answered by the deadline, or by the grace after an abort. */
  timer: unknown;
  /** The caller stopped waiting; the entry stays only so that a worker that does not stop can be ended. */
  aborted: boolean;
}

interface ActiveBake {
  readonly id: number;
  readonly t0: number;
  readonly onEvent: ((event: BakeEvent) => void) | undefined;
  readonly flag: Int32Array | null;
  readonly maxMillis: number;
  readonly settled: Promise<BakeResult>;
  readonly settle: (result: BakeResult) => void;
  lastPath: string | null;
  deadlineTimer: unknown;
  deadlineAt: number;
  deadlineRemaining: number | null;
  cancelTimer: unknown;
}

function synthesised(
  id: number,
  code: BakeErrorCode,
  message: string,
  path: string | null,
  elapsedMs: number,
  terminated: boolean,
): BakeResult {
  const error: BakeError = {
    code,
    message,
    path,
    word: null,
    detail: {},
    ...(terminated ? { terminated: true } : {}),
  };
  return {
    id,
    ok: false,
    error,
    steps: [],
    coercions: [],
    coercionsTruncated: false,
    warnings: [],
    stats: { elapsedMs, vmSteps: 0, effects: [] },
  };
}

function UNAVAILABLE(reason: string): { readonly status: "unavailable"; readonly reason: string } {
  return { status: "unavailable", reason };
}

function notReady(id: number, message: string): BakeResult {
  return synthesised(id, "E_NOT_READY", message, null, 0, false);
}

export const createBakerClient: CreateBakerClientFn = (options): BakerClient => {
  const cancelGraceMs = options.cancelGraceMs ?? WATCHDOG_DEFAULTS.cancelGraceMs;
  const deadlineGraceMs = options.deadlineGraceMs ?? WATCHDOG_DEFAULTS.deadlineGraceMs;
  const sharedAllowed = options.sharedAbort !== false;
  const initTimeoutMs = options.initTimeoutMs ?? DEFAULT_INIT_TIMEOUT_MS;

  let host: WorkerHost | null = null;
  let lastInit: BakerInit | null = null;
  let nextReq = 1;
  let nextId = 1;
  /** Resolves when the current host has an initialised runtime; replaced when a host is recreated. */
  let hostReady: Promise<boolean> = Promise.resolve(true);
  const pendingInits = new Map<number, PendingInit>();
  let nextCheck = 1;
  const pendingChecks = new Map<number, PendingCheck>();
  let nextView = 1;
  const pendingViews = new Map<number, PendingView>();
  let active: ActiveBake | null = null;
  let nextCount = 1;
  const pendingCounts = new Map<number, PendingCount>();

  function clearTimers(a: ActiveBake): void {
    clearTimeout(a.deadlineTimer);
    clearTimeout(a.cancelTimer);
    a.deadlineTimer = undefined;
    a.cancelTimer = undefined;
  }

  function finish(a: ActiveBake, result: BakeResult): void {
    clearTimers(a);
    active = null;
    a.settle(result);
  }

  /** Stop the worker for good, fail what was waiting for it, and let the next call create a new one. */
  function dropHost(): void {
    const old = host;
    host = null;
    old?.terminate();
    for (const p of pendingInits.values()) {
      clearTimeout(p.timer as ReturnType<typeof setTimeout>);
      p.reject(new Error("the worker was terminated"));
    }
    pendingInits.clear();
    for (const c of pendingChecks.values()) c.resolve(UNAVAILABLE("terminated"));
    pendingChecks.clear();
    for (const v of pendingViews.values()) v.resolve(UNAVAILABLE("terminated"));
    pendingViews.clear();
    for (const c of pendingCounts.values()) {
      clearTimeout(c.timer as ReturnType<typeof setTimeout>);
      c.resolve({ status: "unavailable", reason: "terminated" });
    }
    pendingCounts.clear();
  }

  /** Asks every count that is running to stop, through its flag; the caller of each stops waiting. */
  function abortCounts(): void {
    for (const [reqId, c] of pendingCounts) abortCount(reqId, c, "aborted");
  }

  function abortCount(reqId: number, c: PendingCount, reason: string): void {
    if (c.aborted) return;
    c.aborted = true;
    if (c.flag !== null) Atomics.store(c.flag, 0, 1);
    c.resolve({ status: "unavailable", reason });
    // A worker that has not answered within the grace is ended, as for a bake that does not stop.
    clearTimeout(c.timer as ReturnType<typeof setTimeout>);
    c.timer = setTimeout(() => {
      if (pendingCounts.get(reqId) === c) dropHost();
    }, cancelGraceMs);
  }

  /** Takes the pending `init` of `reqId` out of the table, with its deadline, and returns it. */
  function takeInit(reqId: number): PendingInit | undefined {
    const p = pendingInits.get(reqId);
    pendingInits.delete(reqId);
    if (p !== undefined) clearTimeout(p.timer as ReturnType<typeof setTimeout>);
    return p;
  }

  function kill(code: BakeErrorCode, message: string): void {
    const a = active;
    dropHost();
    if (a === null) return;
    finish(a, synthesised(a.id, code, message, a.lastPath, performance.now() - a.t0, true));
  }

  function handle(h: WorkerHost, message: WorkerMessage): void {
    if (h !== host) return;
    switch (message.type) {
      case "ready":
        takeInit(message.reqId)?.resolve(message.info);
        return;
      case "init-error":
        takeInit(message.reqId)?.reject(
          new InitError(message.error.code, message.error.message, message.error.detail),
        );
        return;
      case "event": {
        const a = active;
        if (a === null || a.id !== message.id) return;
        onEvent(a, message.event);
        return;
      }
      case "result": {
        const a = active;
        if (a === null || a.id !== message.id) return;
        finish(a, message.result);
        return;
      }
      case "ext.checked": {
        const c = pendingChecks.get(message.reqId);
        pendingChecks.delete(message.reqId);
        c?.resolve(message.answer);
        return;
      }
      case "ext.counted": {
        const c = pendingCounts.get(message.reqId);
        pendingCounts.delete(message.reqId);
        if (c !== undefined) clearTimeout(c.timer as ReturnType<typeof setTimeout>);
        c?.resolve(message.answer);
        return;
      }
      case "ext.viewed": {
        const v = pendingViews.get(message.reqId);
        pendingViews.delete(message.reqId);
        v?.resolve(message.answer);
        return;
      }
      case "fatal":
        kill("E_INTERNAL", `the worker failed: ${message.message}`);
        return;
    }
  }

  function armDeadline(a: ActiveBake, ms: number): void {
    if (!Number.isFinite(ms)) return;
    const delay = Math.min(Math.max(ms, 0), MAX_TIMER);
    a.deadlineAt = performance.now() + delay;
    a.deadlineTimer = setTimeout(() => {
      kill("E_LIMIT_TIME", "the bake exceeded its time limit and was terminated");
    }, delay);
  }

  function onEvent(a: ActiveBake, event: BakeEvent): void {
    if (event.type === "progress") a.lastPath = event.path;
    else if (event.type === "paused" && a.deadlineTimer !== undefined) {
      a.deadlineRemaining = Math.max(0, a.deadlineAt - performance.now());
      clearTimeout(a.deadlineTimer);
      a.deadlineTimer = undefined;
    } else if (event.type === "resumed" && a.deadlineRemaining !== null) {
      armDeadline(a, a.deadlineRemaining);
      a.deadlineRemaining = null;
    }
    try {
      a.onEvent?.(event);
    } catch {
      // A faulty listener must not disturb the protocol.
    }
  }

  /** The current host, creating one (and re-sending the last `init`) when there is none. */
  function ensureHost(): WorkerHost {
    if (host !== null) return host;
    const h = options.host();
    host = h;
    h.onMessage((message) => {
      if (!isWorkerMessage(message)) {
        if (h === host) kill("E_INTERNAL", "the worker sent a malformed message");
        return;
      }
      handle(h, message);
    });
    h.onError((error) => {
      if (h === host) kill("E_INTERNAL", `the worker failed: ${error.message}`);
    });
    if (lastInit !== null)
      hostReady = sendInit(h, lastInit).then(
        () => true,
        () => false,
      );
    return h;
  }

  function sendInit(h: WorkerHost, init: BakerInit): Promise<InitInfo> {
    return new Promise<InitInfo>((resolve, reject) => {
      const reqId = nextReq++;
      const pending: PendingInit = { resolve, reject, timer: undefined };
      pendingInits.set(reqId, pending);
      // The deadline of PACKS.md section 4.2 (PK21): an init that does not answer ends the worker, so that a pack that
      // never finishes loading cannot hold the page.
      if (Number.isFinite(initTimeoutMs) && initTimeoutMs > 0) {
        pending.timer = setTimeout(
          () => {
            if (takeInit(reqId) === undefined) return;
            if (h === host) lastInit = null; // never replay an init that did not finish
            reject(
              new InitError(
                "E_LIMIT_TIME",
                `the worker did not answer init within ${String(initTimeoutMs)} ms and was terminated`,
                { reason: "init-timeout" },
              ),
            );
            if (h === host) dropHost();
          },
          Math.min(initTimeoutMs, MAX_TIMER),
        );
      }
      h.postMessage({ type: "init", reqId, protocol: PROTOCOL_VERSION, init });
    });
  }

  async function init(request: BakerInit = {}): Promise<InitInfo> {
    await cancel();
    lastInit = null; // a recreated host must not also replay the old init
    const h = ensureHost();
    lastInit = request;
    const attempt = sendInit(h, request);
    hostReady = attempt.then(
      () => true,
      () => false,
    );
    return attempt;
  }

  async function bake(
    recipe: unknown,
    input: Uint8Array,
    bakeOptions: BakeOptions = {},
  ): Promise<BakeResult> {
    abortCounts();
    if (active !== null) await cancel();
    const id = nextId++;
    if (lastInit === null) return notReady(id, "the baker has not been initialised");
    const h = ensureHost();
    if (!(await hostReady)) return notReady(id, "the worker could not be initialised");
    if (h !== host) return synthesised(id, "E_INTERNAL", "the worker failed", null, 0, true);

    const { onEvent: listener, abortFlag: _ignored, inputs, ...serial } = bakeOptions;
    void _ignored;
    const wire: SerialBakeOptions = serial;
    const effective = effectiveLimits(bakeOptions.trust ?? "untrusted", bakeOptions.limits);
    // The rules of RECIPES-1.2.md section 7.2 are checked here, before anything is sent, and again by the core.
    const bad = checkBakeInputs(inputs, input.length, effective.maxTotalBytes);
    if (bad !== null) {
      return {
        id,
        ok: false,
        error: bad,
        steps: [],
        coercions: [],
        coercionsTruncated: false,
        warnings: [],
        stats: { elapsedMs: 0, vmSteps: 0, effects: [] },
      };
    }
    const copy = new ArrayBuffer(input.length);
    new Uint8Array(copy).set(input);
    // Each input is copied as `input` is, so the caller keeps its own bytes and the worker owns the transferred ones.
    const wireInputs: WireInput[] | undefined = inputs?.map((i) => {
      const data = new ArrayBuffer(i.bytes.length);
      new Uint8Array(data).set(i.bytes);
      return { name: i.name, data };
    });

    const useFlag =
      sharedAllowed &&
      typeof SharedArrayBuffer !== "undefined" &&
      (globalThis as { crossOriginIsolated?: boolean }).crossOriginIsolated === true;
    const sab = useFlag ? new SharedArrayBuffer(4) : undefined;

    let settle: (result: BakeResult) => void = () => undefined;
    const settled = new Promise<BakeResult>((resolve) => (settle = resolve));
    const a: ActiveBake = {
      id,
      t0: performance.now(),
      onEvent: listener,
      flag: sab === undefined ? null : new Int32Array(sab),
      maxMillis: effective.maxMillis,
      settled,
      settle,
      lastPath: null,
      deadlineTimer: undefined,
      deadlineAt: 0,
      deadlineRemaining: null,
      cancelTimer: undefined,
    };
    active = a;
    armDeadline(a, a.maxMillis + deadlineGraceMs);
    h.postMessage(
      {
        type: "bake",
        id,
        recipe,
        input: copy,
        ...(wireInputs === undefined ? {} : { inputs: wireInputs }),
        options: wire,
        ...(sab === undefined ? {} : { abort: sab }),
      },
      [copy, ...(wireInputs ?? []).map((i) => i.data)],
    );
    return settled;
  }

  /** Asks the worker's checker (TOOLKIT.md X5). Never rejects, never starts a worker, never competes with a bake. */
  async function extCheck(request: ExtCheckRequest, signal?: AbortLike): Promise<ExtCheckAnswer> {
    const aborted = (): boolean => signal?.aborted === true;
    if (host === null || lastInit === null) return UNAVAILABLE("not-ready");
    if (active !== null) return UNAVAILABLE("busy");
    if (aborted()) return UNAVAILABLE("aborted");
    const h = host;
    if (!(await hostReady) || h !== host) return UNAVAILABLE("not-ready");
    if (active !== null) return UNAVAILABLE("busy");
    if (aborted()) return UNAVAILABLE("aborted");
    return new Promise<ExtCheckAnswer>((resolve) => {
      const reqId = nextCheck++;
      const done = (answer: ExtCheckAnswer): void => {
        signal?.removeEventListener("abort", onAbort);
        resolve(answer);
      };
      const onAbort = (): void => {
        pendingChecks.delete(reqId);
        done(UNAVAILABLE("aborted"));
      };
      signal?.addEventListener("abort", onAbort, { once: true });
      pendingChecks.set(reqId, { resolve: done });
      h.postMessage({ type: "ext.check", reqId, request });
    });
  }

  /** Asks the worker's viewer (RELIX.md section 9.1). Never rejects, never starts a worker, never competes with a bake. */
  async function extView(request: ExtViewRequest, signal?: AbortLike): Promise<ExtViewAnswer> {
    const aborted = (): boolean => signal?.aborted === true;
    if (host === null || lastInit === null) return UNAVAILABLE("not-ready");
    if (active !== null) return UNAVAILABLE("busy");
    if (aborted()) return UNAVAILABLE("aborted");
    const h = host;
    if (!(await hostReady) || h !== host) return UNAVAILABLE("not-ready");
    if (active !== null) return UNAVAILABLE("busy");
    if (aborted()) return UNAVAILABLE("aborted");
    return new Promise<ExtViewAnswer>((resolve) => {
      const reqId = nextView++;
      const done = (answer: ExtViewAnswer): void => {
        signal?.removeEventListener("abort", onAbort);
        resolve(answer);
      };
      const onAbort = (): void => {
        pendingViews.delete(reqId);
        done(UNAVAILABLE("aborted"));
      };
      signal?.addEventListener("abort", onAbort, { once: true });
      pendingViews.set(reqId, { resolve: done });
      h.postMessage({ type: "ext.view", reqId, request });
    });
  }

  /**
   * Asks the worker's counter (RELIX.md RQ2). Never rejects, never starts a worker, never competes with a bake: a bake that
   * starts stops it. It is bounded by the time of an untrusted bake (the engine stops at it; the worker is ended a grace
   * later if it does not) and stopped by `signal` through the shared flag, which a page that is not cross-origin isolated
   * does not have: the worker is then ended after the grace.
   */
  async function extCount(
    request: ExtCountRequest,
    control: ExtCountControl = {},
  ): Promise<ExtCountAnswer> {
    const signal = control.signal;
    const unavailable = (reason: string): ExtCountAnswer => ({ status: "unavailable", reason });
    const aborted = (): boolean => signal?.aborted === true;
    if (host === null || lastInit === null) return unavailable("not-ready");
    if (active !== null) return unavailable("busy");
    if (aborted()) return unavailable("aborted");
    const h = host;
    if (!(await hostReady) || h !== host) return unavailable("not-ready");
    if (active !== null) return unavailable("busy");
    if (aborted()) return unavailable("aborted");
    const useFlag =
      sharedAllowed &&
      typeof SharedArrayBuffer !== "undefined" &&
      (globalThis as { crossOriginIsolated?: boolean }).crossOriginIsolated === true;
    const sab = useFlag ? new SharedArrayBuffer(4) : undefined;
    return new Promise<ExtCountAnswer>((resolve) => {
      const reqId = nextCount++;
      const done = (answer: ExtCountAnswer): void => {
        signal?.removeEventListener("abort", onAbort);
        resolve(answer);
      };
      const entry: PendingCount = {
        resolve: done,
        flag: sab === undefined ? null : new Int32Array(sab),
        timer: undefined,
        aborted: false,
      };
      const onAbort = (): void => abortCount(reqId, entry, "aborted");
      signal?.addEventListener("abort", onAbort, { once: true });
      pendingCounts.set(reqId, entry);
      const limit = effectiveLimits("untrusted").maxMillis + deadlineGraceMs;
      entry.timer = setTimeout(
        () => {
          if (pendingCounts.get(reqId) !== entry) return;
          pendingCounts.delete(reqId);
          dropHost();
          done({
            status: "failed",
            code: "E_LIMIT_TIME",
            message: "the count exceeded its time limit and was terminated",
          });
        },
        Math.min(limit, MAX_TIMER),
      );
      h.postMessage({
        type: "ext.count",
        reqId,
        request,
        ...(sab === undefined ? {} : { abort: sab }),
      });
    });
  }

  function control(type: "step" | "continue"): Promise<void> {
    if (active !== null && host !== null) host.postMessage({ type, id: active.id });
    return Promise.resolve();
  }

  async function cancel(): Promise<void> {
    const a = active;
    if (a === null) return;
    if (a.cancelTimer === undefined) {
      if (a.flag !== null) Atomics.store(a.flag, 0, 1);
      host?.postMessage({ type: "cancel", id: a.id });
      a.cancelTimer = setTimeout(() => {
        kill("E_ABORTED", "the bake did not stop and was terminated");
      }, cancelGraceMs);
    }
    await a.settled;
  }

  return {
    hardKill: true,
    init,
    bake,
    extCheck,
    extCount,
    extView,
    step: () => control("step"),
    continue: () => control("continue"),
    cancel,
    async dispose() {
      await cancel();
      host?.postMessage({ type: "dispose" });
      dropHost();
      lastInit = null;
      hostReady = Promise.resolve(true);
    },
  };
};
