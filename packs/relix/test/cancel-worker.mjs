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
 * The thread that runs the real engine for `cancel.test.ts`. The engine runs in one synchronous call, so the flag can only
 * be set from another thread: this file is the "bake Worker", the test is the page. It uses the compiled `dist/engine.js`
 * (the test builds the pack first), the same module the pack's worker entry uses.
 *
 * Messages in: `{ op: "run", id, flag, deadlineMs, loadFirst }` runs the long query as a bake would. `flag` is a
 * SharedArrayBuffer(4) or null; `deadlineMs` is the bake's time in milliseconds or null; `loadFirst` loads the engine
 * before the bake hook starts (otherwise the flag reaches the engine when it loads). `{ op: "next", id }` runs a trivial
 * query. Messages out: `{ op: "started", id }` just before the engine call, `{ op: "done", id, answer, ms }` after it.
 */
/* global performance, AbortController */
import { parentPort } from "node:worker_threads";
import { beginBake, engineIfLoaded, loadEngine, runLimits } from "../dist/engine.js";

/** 3000 x 3000 rows grouped: about fifty seconds uncancelled on the machine this was written on. */
const LONG =
  'source R from generator { name: "Range", lo: "1", hi: "3000" };\nquery { γ COUNT(*) → c (R × π n → m (R)) };';

let session = 0;

async function run({ id, flag, deadlineMs, loadFirst }) {
  const abortFlag = flag === null ? null : new Int32Array(flag);
  const controller = new AbortController();
  const bake = {
    signal: controller.signal,
    abortFlag,
    limits: {},
    deadlineAt: null,
  };
  if (loadFirst) await loadEngine();
  const end = beginBake(bake);
  const engine = await loadEngine();
  if (session === 0) session = JSON.parse(engine.open()).session;
  // The engine's first query pays a cold start of about half a second (RELIX.md section 8.2, R0): take it out of the
  // timings, which are about stopping a running query. The deadline counts from here, for the same reason.
  engine.run(session, "query { UNIT };", null);
  if (deadlineMs !== null) bake.deadlineAt = Date.now() + deadlineMs;
  parentPort.postMessage({ op: "started", id, loaded: engineIfLoaded() !== null });
  const t = performance.now();
  const answer = JSON.parse(engine.run(session, LONG, { limits: runLimits() }));
  const ms = performance.now() - t;
  end();
  parentPort.postMessage({ op: "done", id, answer, ms });
}

async function next({ id }) {
  const engine = await loadEngine();
  const answer = JSON.parse(engine.run(session, "query { UNIT };", null));
  parentPort.postMessage({ op: "done", id, answer, ms: 0 });
}

parentPort.on("message", (m) => {
  (m.op === "run" ? run(m) : next(m)).catch((e) =>
    parentPort.postMessage({ op: "error", id: m.id, message: String(e?.stack ?? e) }),
  );
});
