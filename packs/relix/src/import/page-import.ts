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
 * The pack's "Import Relix" as a `TextImporter` of the page entry: what the "Import" dialog of the app asks for (RELIX.md
 * section 9.2). The page holds no engine, so it asks the bake Worker, which has one, through the dialog's `ext.view` channel.
 * The Worker's side is `worker-import.ts`; both read `wire.ts`. This file imports nothing but the wire types, so the page
 * entry stays small.
 */
import type { ImportAnalysis, ImportExtView, ImportResult, TextImporter } from "@forge/packs/page";
import { IMPORT_KIND } from "./wire.js";
import type { AnalyseAnswer, BuildAnswer, ImportPayload } from "./wire.js";

const UNREACHABLE = "The Relix engine is not reachable from this page.";

/** Asks the Worker and reads the JSON text of its answer; a string is the reason it could not be had. */
async function ask(
  extView: ImportExtView | undefined,
  payload: ImportPayload,
  signal: AbortSignal,
): Promise<unknown> {
  if (extView === undefined) return UNREACHABLE;
  const a = await extView(IMPORT_KIND, JSON.stringify(payload), signal);
  if (a.status === "failed") return a.message;
  if (a.status === "unavailable") {
    return a.reason === "busy"
      ? "The pipeline is running. Try again when it has finished."
      : `The script could not be read (${a.reason}).`;
  }
  try {
    return JSON.parse(a.text) as unknown;
  } catch {
    return "The answer of the engine could not be read.";
  }
}

export function createRelixImporter(): TextImporter {
  return {
    id: "relix",
    title: "Import Relix",
    accept: ".relix,.txt,text/plain",
    formats: ["csv", "tsv", "json", "ndjson"],
    async analyse(text, extView, signal): Promise<ImportAnalysis> {
      const r = await ask(extView, { request: "analyse", text }, signal);
      if (typeof r === "string") return { ok: false, message: r };
      return r as AnalyseAnswer;
    },
    async build(request, extView, signal): Promise<ImportResult> {
      const r = await ask(
        extView,
        { request: "build", text: request.text, query: request.query, bindings: request.bindings },
        signal,
      );
      if (typeof r === "string") return { ok: false, message: r };
      return r as BuildAnswer;
    },
  };
}
