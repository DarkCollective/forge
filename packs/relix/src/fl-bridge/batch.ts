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
 * Calling FL from a synchronous engine: discover, batch, replay (RELIX.md sections 6.5, 7.5 and 8; work package R9b).
 *
 * The engine is synchronous and FL is not, so a query that calls `fl.*` functions runs more than once:
 *
 *   1. run the script. An `fl.*` call with no NULL argument looks up the session's cache; a miss records the call (function and
 *      tagged arguments) and returns NULL as a placeholder. A round with misses is not an answer: nothing in it is kept.
 *   2. batch the misses. The engine records each distinct argument tuple once, so a miss is already a distinct call. They are
 *      grouped by function (one FL batch per function per round) and each is run through the worker's runtime.
 *   3. fill the cache with the values, or with the FL error of a tuple that failed, and run again.
 *
 * A run with no misses saw no placeholder: every value is the one the query defines, and an FL error it read is real. A call
 * whose argument is another call resolves one level per round, so depth d takes d fill rounds and d + 1 engine runs.
 *
 * This file has three parts. `discoverBatchReplay` is the loop and knows nothing of FL or of the pack: it is given the engine's
 * two calls and a resolver. `makeResolver` is the resolver of the pack: it turns a miss into a call of the FL op through
 * `ForgeRuntime.call`, with the bake's signal, shared flag and step budget, and the value mapping of R9a in both directions.
 * The rest is the state that the worker hands over (`setFlHost`, `beginFlBake`), the registration of the functions a script uses
 * (`declareFl`) and the counters the tests read (`flStats`).
 */
import { ForgeError, ERROR_CODES, bytes } from "@forge/lang";
import type { AbortSignalLike, ErrorCode, ForgeRuntime, Value } from "@forge/lang";
import type { Catalogue } from "@forge/ops";
import type { RelixWeb } from "../../engine/relix-web.mjs";
import { computeExposure, opOfName, shimSpec } from "./exposure.js";
import type { ExposureReport, FlFunction } from "./exposure.js";
import { fillValueText, flResultToRelix, parseRelixJson, relixArgToFl } from "./map.js";
import type { RelixJson, RelixKind, TaggedArg } from "./map.js";

// ---------------------------------------------------------------------------------------------
// Limits (section 8.1)
// ---------------------------------------------------------------------------------------------

/** Fill rounds a query may need: one per level of nested calls (section 6.5, a proposal). */
export const MAX_FL_ROUNDS = 8;
/** Distinct argument tuples one run may hold (section 6.5, a proposal). */
export const MAX_FL_CALLS = 200_000;

interface FlLimits {
  maxRounds: number;
  maxCalls: number;
}

const limits: FlLimits = { maxRounds: MAX_FL_ROUNDS, maxCalls: MAX_FL_CALLS };

/** The limits of the loop in force: `maxRounds` is read by the loop, `maxCalls` is given to the engine. */
export function flLimits(): Readonly<FlLimits> {
  return limits;
}

/** Test seam: lowers (or restores) the limits. The product has no knob for them: they are fixed by section 8.1. */
export function setFlLimitsForTests(next: Partial<FlLimits> = {}): void {
  limits.maxRounds = next.maxRounds ?? MAX_FL_ROUNDS;
  limits.maxCalls = next.maxCalls ?? MAX_FL_CALLS;
}

// ---------------------------------------------------------------------------------------------
// The loop
// ---------------------------------------------------------------------------------------------

/** A call the engine needs: the key of the cache entry, the function and its tagged arguments. */
export interface FlMiss {
  readonly key: string;
  readonly function: string;
  readonly args: readonly TaggedArg[];
}

/** What an FL call came to: the value, as the text `flFill` reads, or the FL error of that tuple. */
export type FlOutcome =
  | { readonly value: string }
  | {
      readonly error: {
        readonly code: string;
        readonly message: string;
        readonly detail?: unknown;
      };
    };

/** The engine's answer to a run, parsed. */
export interface EngineReply {
  readonly ok: boolean;
  readonly error?: {
    readonly kind?: string;
    readonly code?: string;
    readonly [k: string]: unknown;
  };
  readonly fl?: { readonly misses?: readonly unknown[] };
  readonly [k: string]: unknown;
}

export interface LoopControl {
  /** One engine run of the script; the raw JSON text of the answer. */
  run(): string;
  /** `flFill` with the entries as JSON text. */
  fill(entries: string): void;
  /** The FL call of one miss. It throws only to end the whole run (a stop, a limit); an FL error is an outcome. */
  resolve(miss: FlMiss): Promise<FlOutcome>;
  /** Called before each run and each call: throws when the bake was aborted or its time is up. */
  checkStop(): void;
  /** Fill rounds allowed. */
  readonly maxRounds: number;
}

export interface LoopResult {
  readonly raw: string;
  readonly reply: EngineReply;
  /** Engine runs, fill rounds, and FL calls made (a call answered from the bake's memo is not one). */
  readonly runs: number;
  readonly rounds: number;
}

function roundsLimit(max: number): ForgeError {
  return new ForgeError({
    code: "E_LIMIT_STEPS",
    message: `the query needs more than ${max} rounds of fl calls (nested fl calls resolve one level per round)`,
    detail: { source: "relix", limit: "flRounds", max },
  });
}

/** The misses of a raw answer, read with the exact reader so that no digit of a NUMBER argument is lost. */
export function readMisses(raw: string): FlMiss[] {
  const doc = parseRelixJson(raw) as ReadonlyMap<string, RelixJson>;
  const fl = doc.get("fl") as ReadonlyMap<string, RelixJson> | undefined;
  const list = (fl?.get("misses") ?? []) as readonly ReadonlyMap<string, RelixJson>[];
  return list.map((m) => ({
    key: m.get("key") as string,
    function: m.get("function") as string,
    args: ((m.get("args") ?? []) as readonly ReadonlyMap<string, RelixJson>[]).map((a) => ({
      t: a.get("t") as RelixKind,
      v: a.get("v") as RelixJson,
    })),
  }));
}

function entryText(key: string, outcome: FlOutcome): string {
  const k = JSON.stringify(key);
  if ("value" in outcome) return `{"key":${k},"value":${outcome.value}}`;
  return `{"key":${k},"error":${JSON.stringify(outcome.error)}}`;
}

/**
 * Discover, batch, replay. Returns the last answer, the one with no misses (it may be a failure: an engine error, or an FL
 * error read by the final run), or throws when a limit or a stop ends the loop.
 */
export async function discoverBatchReplay(c: LoopControl): Promise<LoopResult> {
  let runs = 0;
  let rounds = 0;
  for (;;) {
    c.checkStop();
    runs++;
    const raw = c.run();
    const reply = JSON.parse(raw) as EngineReply;
    const missCount = reply.fl?.misses?.length ?? 0;
    // A limit or a stop is real whatever the placeholders did; any other failure of a round with misses is discarded.
    const ended =
      reply.ok === false && (reply.error?.kind === "limit" || reply.error?.kind === "cancelled");
    if (missCount === 0 || ended) return { raw, reply, runs, rounds };
    if (++rounds > c.maxRounds) throw roundsLimit(c.maxRounds);
    const misses = readMisses(raw);
    // One batch per function: the misses in the order the engine met them, grouped by function.
    const byFunction = new Map<string, FlMiss[]>();
    for (const m of misses) {
      const group = byFunction.get(m.function);
      if (group === undefined) byFunction.set(m.function, [m]);
      else group.push(m);
    }
    const entries: string[] = [];
    for (const group of byFunction.values()) {
      for (const m of group) {
        c.checkStop();
        entries.push(entryText(m.key, await c.resolve(m)));
      }
    }
    c.fill(`[${entries.join(",")}]`);
  }
}

// ---------------------------------------------------------------------------------------------
// The pack's side: the worker's runtime and catalogue
// ---------------------------------------------------------------------------------------------

/** What the worker's `activate` hands over. */
export interface FlHost {
  readonly runtime: ForgeRuntime;
  readonly catalogue: Catalogue;
}

/** What stops a batch: the bake's own signal and flag and its deadline, or a count's. */
export interface StopSource {
  readonly signal?: AbortSignalLike | undefined;
  readonly abortFlag: Int32Array | null;
  readonly deadlineAt: number | null;
  /** The step budget of the bake: the FL runs spend it. */
  readonly maxSteps: number;
}

let host: FlHost | null = null;
let report: ExposureReport | null = null;
let reportOf: string | null = null;

/** Called by `activate`: the runtime FL runs in and the catalogue the functions are exposed from. */
export function setFlHost(next: FlHost | null): void {
  host = next;
  report = null;
  reportOf = null;
}

/** The exposure of the host's catalogue, computed on first use and kept while the catalogue is the same. */
export function flReport(): ExposureReport | null {
  if (host === null) return null;
  if (report === null || reportOf !== host.catalogue.version) {
    report = computeExposure(host.catalogue.ops, host.catalogue.version);
    reportOf = host.catalogue.version;
  }
  return report;
}

/** The counters of the bake in progress (or the last), for tests and for the trace. */
export interface FlStats {
  /** Calls of an FL op made (`ForgeRuntime.call`): one per distinct tuple in a bake. */
  calls: number;
  /** Calls answered from the bake's memo. */
  memoHits: number;
  /** FL steps spent. */
  steps: number;
  /** Engine runs and fill rounds of the last loop. */
  runs: number;
  rounds: number;
  /** Calls per function. */
  byFunction: Record<string, number>;
}

const stats: FlStats = { calls: 0, memoHits: 0, steps: 0, runs: 0, rounds: 0, byFunction: {} };
const memo = new Map<string, FlOutcome>();

/** Called when a bake starts: a new memo and new counters (FL ops are deterministic, so a memo is valid inside one bake). */
export function beginFlBake(): void {
  memo.clear();
  stats.calls = 0;
  stats.memoHits = 0;
  stats.steps = 0;
  stats.runs = 0;
  stats.rounds = 0;
  stats.byFunction = {};
}

export function flStats(): Readonly<FlStats> {
  return stats;
}

/** Notes how many runs and rounds the last loop took. */
export function noteLoop(result: Pick<LoopResult, "runs" | "rounds">): void {
  stats.runs = result.runs;
  stats.rounds = result.rounds;
}

// ---------------------------------------------------------------------------------------------
// Declaring the functions a script uses
// ---------------------------------------------------------------------------------------------

const CALL_RE = /(?<![A-Za-z0-9_.])fl\.[A-Za-z0-9_]+\.[A-Za-z0-9_]+(?=\()/gi;

/** The `fl.*` names a script calls, lower case, once each. */
export function flNamesIn(script: string): string[] {
  return [...new Set((script.match(CALL_RE) ?? []).map((n) => n.toLowerCase()))];
}

/**
 * Registers the functions the script calls with the session (section 6.3: registration is lazy). A name that is not an exposed
 * op is left out, so the engine reports it as an unknown function at its position. Returns the functions declared.
 */
export function declareFl(engine: RelixWeb, session: number, script: string): FlFunction[] {
  const rep = flReport();
  if (rep === null) return [];
  const fns: FlFunction[] = [];
  for (const name of flNamesIn(script)) {
    const fn = opOfName(rep, name);
    if (fn !== null) fns.push(fn);
  }
  if (fns.length === 0) return [];
  const r = JSON.parse(engine.flConfigure(session, { functions: fns.map(shimSpec) })) as {
    ok: boolean;
    error?: { message?: string };
  };
  if (!r.ok)
    throw new ForgeError({
      code: "E_INTERNAL",
      message: `the fl functions could not be declared: ${r.error?.message ?? "unknown"}`,
      detail: { source: "relix" },
    });
  return fns;
}

// ---------------------------------------------------------------------------------------------
// The stop check
// ---------------------------------------------------------------------------------------------

/** Throws `E_ABORTED` when the bake was aborted and `E_LIMIT_TIME` when its time is up. */
export function stopCheck(s: StopSource, now: number = Date.now()): void {
  if (s.signal?.aborted === true || (s.abortFlag !== null && Atomics.load(s.abortFlag, 0) !== 0))
    throw new ForgeError({
      code: "E_ABORTED",
      message: "query cancelled",
      detail: { source: "relix", relix: { kind: "cancelled", message: "query cancelled" } },
    });
  if (s.deadlineAt !== null && now >= s.deadlineAt)
    throw new ForgeError({
      code: "E_LIMIT_TIME",
      message: "the time limit was reached while fl functions were called",
      detail: { source: "relix", limit: "timeout" },
    });
}

// ---------------------------------------------------------------------------------------------
// The resolver: one call of an FL op
// ---------------------------------------------------------------------------------------------

const KNOWN = new Set<string>(ERROR_CODES);
/** Codes that end the whole run instead of being the answer of one tuple: a stop, and the bake's own budgets. */
const ENDS_RUN = new Set<string>(["E_ABORTED", "E_LIMIT_TIME", "E_LIMIT_STEPS"]);

const TEXT_ENCODER = new TextEncoder();

/** The bytes a `toggle` argument stands for: its text read in the toggle's encoding. */
function toggleBytes(text: string, enc: string): Uint8Array {
  switch (enc) {
    case "hex": {
      const clean = text.replace(/\s+/g, "");
      if (!/^(?:[0-9a-fA-F]{2})*$/.test(clean))
        throw new ForgeError({
          code: "E_COERCE",
          message: "the text is not hex",
          detail: { source: "relix", reason: "toggle" },
        });
      const out = new Uint8Array(clean.length / 2);
      for (let i = 0; i < out.length; i++) out[i] = parseInt(clean.slice(2 * i, 2 * i + 2), 16);
      return out;
    }
    case "latin1": {
      const out = new Uint8Array(text.length);
      for (let i = 0; i < text.length; i++) {
        const c = text.charCodeAt(i);
        if (c > 255)
          throw new ForgeError({
            code: "E_COERCE",
            message: "the text has a character outside Latin-1",
            detail: { source: "relix", reason: "toggle" },
          });
        out[i] = c;
      }
      return out;
    }
    case "base64": {
      let bin: string;
      try {
        bin = atob(text.replace(/\s+/g, ""));
      } catch {
        throw new ForgeError({
          code: "E_COERCE",
          message: "the text is not Base64",
          detail: { source: "relix", reason: "toggle" },
        });
      }
      const out = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
      return out;
    }
    default:
      return TEXT_ENCODER.encode(text);
  }
}

/** The FL values of a miss's arguments: each by the slot of the op's parameter at its position. */
export function flArguments(fn: FlFunction, args: readonly TaggedArg[]): Value[] {
  return args.map((a, i) => {
    const p = fn.params[i];
    if (p === undefined)
      throw new ForgeError({
        code: "E_PARAM_INVALID",
        message: `${fn.name} takes at most ${fn.total} arguments`,
        detail: { source: "relix", function: fn.name },
      });
    if (p.fl === "toggle" && a.t === "STRING" && typeof a.v === "string")
      return bytes(toggleBytes(a.v, p.enc ?? "utf8"));
    return relixArgToFl(a, { type: p.fl, ...(p.kind === undefined ? {} : { kind: p.kind }) });
  });
}

/** A value of an FL error's detail as JSON text, or null when it cannot be written (a cycle, a bigint). */
function safeDetail(detail: unknown): unknown {
  try {
    return JSON.parse(
      JSON.stringify(detail ?? {}, (_k, v: unknown) =>
        typeof v === "bigint" ? v.toString() : v instanceof Uint8Array ? undefined : v,
      ),
    );
  } catch {
    return {};
  }
}

/**
 * The resolver of the pack: calls the FL op of a miss and says what came of it. `stop` is what ends it early.
 * An FL error is an outcome (it may never be read); a stop, the bake's step budget or a failure of the bridge itself ends the run.
 */
export function makeResolver(stop: StopSource): (miss: FlMiss) => Promise<FlOutcome> {
  let spent = 0;
  return async (miss) => {
    const hit = memo.get(miss.key);
    if (hit !== undefined) {
      stats.memoHits++;
      return hit;
    }
    const rep = flReport();
    const fn = rep === null ? null : opOfName(rep, miss.function);
    if (host === null || fn === null)
      throw new ForgeError({
        code: "E_INTERNAL",
        message: `${miss.function} is not an exposed fl function`,
        detail: { source: "relix", function: miss.function },
      });
    let outcome: FlOutcome;
    try {
      const values = flArguments(fn, miss.args);
      stopCheck(stop);
      stats.calls++;
      stats.byFunction[fn.name] = (stats.byFunction[fn.name] ?? 0) + 1;
      const left = Math.max(1, stop.maxSteps - spent);
      const res = await host.runtime.call(fn.qname, values, {
        ...(stop.signal === undefined ? {} : { signal: stop.signal }),
        ...(stop.abortFlag === null ? {} : { abortFlag: stop.abortFlag }),
        limits: { maxSteps: left },
      });
      spent += res.steps;
      stats.steps += res.steps;
      if (!res.ok) {
        const e = res.error;
        if (ENDS_RUN.has(e.code)) {
          // An abort the signal or flag explains is the bake's; anything else of these is the bake's budget.
          stopCheck(stop);
          throw new ForgeError({
            code: e.code,
            message: e.message,
            detail: { source: "relix", via: "relix", function: fn.name },
          });
        }
        outcome = {
          error: { code: e.code, message: e.message, detail: safeDetail(e.detail) },
        };
      } else {
        const top = res.stack[res.stack.length - 1];
        if (top === undefined)
          throw new ForgeError({
            code: "E_INTERNAL",
            message: `${fn.qname} left no value`,
            detail: { source: "relix", function: fn.name },
          });
        outcome = { value: fillValueText(flResultToRelix(top)) };
      }
    } catch (e) {
      // A mapping failure (E_COERCE from a value that does not cross, E_LIMIT_VALUE) is the error of this tuple.
      if (e instanceof ForgeError && !ENDS_RUN.has(e.code) && e.code !== "E_INTERNAL") {
        outcome = {
          error: {
            code: e.code,
            message: e.message,
            detail: safeDetail(e.toJSON()["detail"]),
          },
        };
      } else {
        throw e;
      }
    }
    if (memo.size < limits.maxCalls) memo.set(miss.key, outcome);
    return outcome;
  };
}

/** True when `code` is a code of the language (an FL error's code is one; the shim echoes it back). */
export function isKnownCode(code: unknown): code is ErrorCode {
  return typeof code === "string" && KNOWN.has(code);
}
