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
 * What the security tests of R14 (RELIX.md section 11.2) share: a baker over the real pack loader and the real engine, so a
 * hostile recipe is baked as a user's would be, and the helpers that read its answer.
 */
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { createPackLoader } from "@forge/packs";
import type { PackManifest, WorkerPackEntry } from "@forge/packs";
import { createNodeProvider } from "@forge/ops/node";
import { createBakerCore } from "@forge/worker";
import type { Baker, BakeResult } from "@forge/worker";
import { expect } from "vitest";

export const root = fileURLToPath(new URL("../..", import.meta.url)).replace(/\/$/, "");
const manifest = JSON.parse(readFileSync(`${root}/manifest.json`, "utf8")) as PackManifest;
const coreRoot = fileURLToPath(new URL("../../../../packages/ops", import.meta.url));

export const relixEntry: WorkerPackEntry = {
  requires: [],
  vocabularies: ["relix"],
  kinds: ["relation", "relix-expr"],
  effects: [],
  conversions: manifest.conversions ?? [],
  load: () => import("../../src/worker.js"),
};

/** A baker with the relix pack on (`packs` true) or with no pack at all. */
export async function makeBaker(packs = true): Promise<Baker> {
  const loader = createPackLoader({
    core: createNodeProvider(coreRoot),
    packs: packs ? { relix: relixEntry } : {},
  });
  const baker = createBakerCore({ packLoader: loader, hardKill: true });
  await baker.init({ packs: packs ? ["relix"] : [] });
  return baker;
}

export const op = (name: string, params: Record<string, unknown> = {}) => ({
  kind: "op",
  op: name,
  ...(Object.keys(params).length === 0 ? {} : { params }),
});
export const recipeOf = (...steps: unknown[]) => ({ forge: 1, steps });
export const csv = (header: string, rows: readonly string[]): Uint8Array =>
  new TextEncoder().encode([header, ...rows].join("\n") + "\n");
export const toJson = op("table:to-json", { indent: 0 });

/** The rows of a bake that ends in `table:to-json`. */
export function rowsOf(r: BakeResult): Record<string, unknown>[] {
  expect(r.ok ? null : r.error).toBeNull();
  const out = (r as { output: { text: string | null } }).output;
  return JSON.parse(out.text as string) as Record<string, unknown>[];
}

export type BakeError = Extract<BakeResult, { ok: false }>["error"];

export function errorOf(r: BakeResult): BakeError {
  expect(r.ok).toBe(false);
  return (r as Extract<BakeResult, { ok: false }>).error;
}
