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
 * The page of the lazy-load harness (`../lazy-load.mjs`): starts a module Worker like the app's bake Worker, and exposes
 * what happened on `window` for the script to read. It sets no inline script and no style, as the production CSP requires.
 */
const violations: string[] = [];
document.addEventListener("securitypolicyviolation", (e) => {
  violations.push(`page: ${e.violatedDirective} ${e.blockedURI}`);
});

const worker = new Worker(new URL("./bake-worker.ts", import.meta.url), { type: "module" });
const waiting = new Map<number, (m: Record<string, unknown>) => void>();
let next = 1;
const host = window as unknown as Record<string, unknown>;
worker.addEventListener("message", (e: MessageEvent<Record<string, unknown>>) => {
  const m = e.data;
  if (m["op"] === "violation") violations.push(`worker: ${String(m["text"])}`);
  else waiting.get(m["id"] as number)?.(m);
});
worker.addEventListener("error", (e) => violations.push(`worker error: ${e.message}`));

function ask(op: string): Promise<Record<string, unknown>> {
  const id = next++;
  return new Promise((resolve) => {
    waiting.set(id, resolve);
    worker.postMessage({ op, id });
  });
}

host["__harness"] = {
  init: () => ask("init"),
  run: () => ask("run"),
  violations: () => violations,
  isolated: () => self.crossOriginIsolated,
};
const status = document.getElementById("status");
if (status !== null) status.textContent = "ready";
host["__ready"] = true;
