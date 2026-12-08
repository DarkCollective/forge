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
 * The Relix engine inside the bake Worker (RELIX.md sections 1.5 and 8.2; PACKS.md sections 3.4 and 4.5).
 *
 * Three things live here and nowhere else, so that the primitives of R3 only call them:
 *
 *  - the lazy load. `loadEngine()` is the one place that names the engine module. The module is reached through a dynamic
 *    `import()`, which Rollup emits as one hashed same-origin chunk, so nothing fetches it until a primitive that runs
 *    the engine asks (`script-src 'self'` allows it; the module uses no `eval`). The path is relative to this file, which
 *    is in `src/` and, once compiled, in `dist/`: `engine/` is one level up either way, as `vocab/` is.
 *  - the cancellation wiring. `beginBake` is the hook that `activate` registers with `WorkerPackHost.onBake`. It keeps the
 *    bake's shared flag, deadline and abort signal for as long as the bake runs, and hands the flag to the engine's poll
 *    (`setCancelFlag`) whenever the engine is loaded: at the start of the bake if it already is, otherwise as soon as it
 *    loads. The end of the bake removes the poll. A flag is per bake and its owner clears it; the engine never writes it.
 *  - the deadline. `timeLeftMs()` is what is left of the bake's time, and `runLimits()` is the `limits` option of a `run`
 *    that carries it as `timeoutMs`, so that the engine stops at the bake's deadline with `E_LIMIT_TIME`.
 *
 * Nothing here loads the engine on its own account: `beginBake` and `activate` do no work proportional to anything.
 *
 * The version rule (PACKS.md section 5.5). Every primitive of the pack carries `ENGINE_PRIMITIVE_OPTIONS.version`, which
 * contains the manifest's `externalCode.version`, so the op hashes move when the engine does. A primitive that runs the
 * engine carries `hardKill: true` as well (RECIPES-1.2.md section 19.1 a): `ENGINE_RUNNING_OPTIONS` is that and the
 * version. `needsHardKill` of every op that reaches such a primitive follows from it in `buildCatalogue`, and an untrusted
 * bake on a host that cannot kill refuses the recipe with `E_UNSAFE_HOST`.
 */
import type { Limits } from "@forge/lang";
import type { BakeContext } from "@forge/ops";
import type { RelixWeb, RelixWebLimits } from "../engine/relix-web.mjs";

/** The `externalCode.version` of the manifest. A test holds the two equal. */
export const ENGINE_VERSION = "1.0.0-rc13+web.2";

/** What every primitive of the pack declares: the version of the engine (the version rule of PACKS.md section 5.5). */
export const PRIMITIVE_VERSION = `relix-web ${ENGINE_VERSION}`;

/** The options of a primitive that does not run the engine: it builds a tree. */
export const ENGINE_PRIMITIVE_OPTIONS = { version: PRIMITIVE_VERSION } as const;

/** The options of a primitive that runs the engine: the version, and the need for a Worker that can be killed. */
export const ENGINE_RUNNING_OPTIONS = { version: PRIMITIVE_VERSION, hardKill: true } as const;

let loading: Promise<RelixWeb> | null = null;
let engine: RelixWeb | null = null;

/** The state of the bake in progress, or null between bakes. */
let current: BakeContext | null = null;

/**
 * The engine, loaded on the first call and kept for the life of the Worker. A failed load is not kept, so a later call
 * tries again.
 */
export function loadEngine(): Promise<RelixWeb> {
  if (engine !== null) return Promise.resolve(engine);
  loading ??= import("../engine/relix-web.mjs").then(
    (m) => {
      engine = m.default;
      // The bake that is running has asked for the engine: give it the flag now.
      if (current !== null) engine.setCancelFlag(current.abortFlag);
      return engine;
    },
    (e: unknown) => {
      loading = null;
      throw e;
    },
  );
  return loading;
}

/** The engine when it has been loaded, else null. Never loads it. */
export function engineIfLoaded(): RelixWeb | null {
  return engine;
}

/** The bake in progress, or null. */
export function currentBake(): BakeContext | null {
  return current;
}

/**
 * The hook of `WorkerPackHost.onBake`: starts the cancellation wiring for one bake and returns the function that ends it.
 * It never loads the engine.
 */
export function beginBake(bake: BakeContext): () => void {
  current = bake;
  engine?.setCancelFlag(bake.abortFlag);
  return () => {
    if (current === bake) current = null;
    // Between bakes nothing polls a flag that its owner may reuse or drop.
    engine?.setCancelFlag(null);
  };
}

/**
 * What is left of the bake's time in milliseconds, at least 1 so that an exhausted deadline stops the engine at its first
 * check; null when the bake has no deadline or none is running.
 */
export function timeLeftMs(now: number = Date.now()): number | null {
  const at = current?.deadlineAt ?? null;
  return at === null ? null : Math.max(1, Math.ceil(at - now));
}

/**
 * The `limits` option of a `run` for the bake in progress: the time left as `timeoutMs`. `0` means no limit to the engine.
 * The other knobs of RELIX.md section 8.1 are R3's, from the bake's `Limits`.
 */
export function runLimits(now: number = Date.now()): RelixWebLimits {
  return { timeoutMs: timeLeftMs(now) ?? 0 };
}

/** The effective limits of the bake in progress, for the primitives that map them to engine knobs. */
export function bakeLimits(): Limits | null {
  return current?.limits ?? null;
}

/** Test seam: forget the loaded engine and the bake. Not used by the pack. */
export function resetEngineForTests(): void {
  engine?.setCancelFlag(null);
  engine = null;
  loading = null;
  current = null;
}
