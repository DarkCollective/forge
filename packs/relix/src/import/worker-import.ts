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
 * The Worker's side of "Import Relix": the handler that `activate` registers for `ext.view` requests of kind `relix-import`.
 * It reads the page's `ImportPayload`, runs the engine's `decompose` (the engine is loaded on first use, as every engine call
 * is), and answers with JSON text of an `AnalyseAnswer` or a `BuildAnswer`. A bad payload is answered `failed`, never thrown.
 * It never runs a query: `decompose` only parses.
 */
import type { ExtViewAnswer, ExtViewRequest } from "@forge/ops";
import { loadEngine } from "../engine.js";
import { analyseScript, buildScript } from "./index.js";
import type { DecomposeFn, ImportPayload, WireBinding } from "./index.js";

const isObject = (v: unknown): v is Record<string, unknown> =>
  typeof v === "object" && v !== null && !Array.isArray(v);

function bindingOf(v: unknown): WireBinding | null {
  if (!isObject(v)) return null;
  if (v["kind"] === "saved" && typeof v["op"] === "string") return { kind: "saved", op: v["op"] };
  if (v["kind"] === "tab" && typeof v["tab"] === "string") {
    return {
      kind: "tab",
      tab: v["tab"],
      ...(typeof v["format"] === "string" ? { format: v["format"] } : {}),
      ...(typeof v["header"] === "boolean" ? { header: v["header"] } : {}),
    };
  }
  return null;
}

function payloadOf(raw: string): ImportPayload | null {
  let v: unknown;
  try {
    v = JSON.parse(raw);
  } catch {
    return null;
  }
  if (!isObject(v) || typeof v["text"] !== "string") return null;
  if (v["request"] === "analyse") return { request: "analyse", text: v["text"] };
  if (v["request"] === "build" && typeof v["query"] === "string" && isObject(v["bindings"])) {
    const bindings: Record<string, WireBinding> = {};
    for (const [name, b] of Object.entries(v["bindings"])) {
      const read = bindingOf(b);
      if (read === null) return null;
      bindings[name] = read;
    }
    return { request: "build", text: v["text"], query: v["query"], bindings };
  }
  return null;
}

/** The handler for tests and for the Worker: `decompose` is the engine's, injected. */
export function answerImportWith(request: ExtViewRequest, decompose: DecomposeFn): ExtViewAnswer {
  const payload = payloadOf(request.payload);
  if (payload === null) {
    return { status: "failed", message: "The request to import was not understood.", notes: [] };
  }
  const answer =
    payload.request === "analyse"
      ? analyseScript(payload.text, decompose)
      : buildScript(payload, decompose);
  return { status: "ok", text: JSON.stringify(answer), notes: [] };
}

export async function answerImport(request: ExtViewRequest): Promise<ExtViewAnswer> {
  if (payloadOf(request.payload) === null) return answerImportWith(request, () => "");
  const engine = await loadEngine();
  return answerImportWith(request, (script) => engine.decompose(script));
}
