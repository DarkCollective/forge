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
 * The bake Worker of the lazy-load harness: the pack's real worker entry (`src/worker.ts`) and engine module
 * (`src/engine.ts`), bundled by Vite as the app would bundle them. `init` is the start-up of a bake Worker that has the pack
 * enabled (kinds registered, hook installed); `run` is the first primitive that needs the engine.
 */
import type { WorkerPack, WorkerPackHost } from "@forge/ops";
import pack from "../../src/worker.js";
import { engineIfLoaded, loadEngine } from "../../src/engine.js";

const scope = self as unknown as Worker;
scope.addEventListener("securitypolicyviolation", ((e: SecurityPolicyViolationEvent) => {
  scope.postMessage({ op: "violation", text: `${e.violatedDirective} ${e.blockedURI}` });
}) as EventListener);

interface Command {
  readonly op: "init" | "run";
  readonly id: number;
}

scope.addEventListener("message", (e: MessageEvent<Command>) => {
  const { op, id } = e.data;
  void (async () => {
    if (op === "init") {
      const worker = pack as WorkerPack;
      worker.registerKinds(() => undefined);
      await worker.activate?.({
        runtime: undefined as never,
        catalogue: undefined as never,
        enabledPacks: ["relix"],
        onBake: () => undefined,
      } satisfies WorkerPackHost);
      scope.postMessage({ id, engineLoaded: engineIfLoaded() !== null });
      return;
    }
    const t = performance.now();
    const engine = await loadEngine();
    const loadMs = performance.now() - t;
    const session = (JSON.parse(engine.open()) as { session: number }).session;
    const answer = JSON.parse(engine.run(session, "query { UNIT };", null)) as unknown;
    scope.postMessage({ id, version: engine.version(), loadMs, answer, engineLoaded: true });
  })();
});
