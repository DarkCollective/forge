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
 * Shared setup for the qty tests: a runtime with the math and qty packs loaded through the real loader, and readers for
 * the final stack as text or as an error.
 */
import { fileURLToPath } from "node:url";
import { createPackLoader } from "@forge/packs";
import { assembleRuntime } from "@forge/ops";
import { createNodeProvider } from "@forge/ops/node";
import { extText } from "@forge/lang";
import type { ForgeRuntime, Limits, RunResult, Value } from "@forge/lang";

const coreRoot = fileURLToPath(new URL("../../../../packages/ops", import.meta.url)).replace(
  /\/$/,
  "",
);

export async function loadRuntime(): Promise<ForgeRuntime> {
  const loader = createPackLoader({
    core: createNodeProvider(coreRoot),
    packs: {
      math: {
        requires: [],
        vocabularies: ["rat", "cplx", "matrix", "math", "calc"],
        kinds: ["rat", "cplx", "matrix"],
        effects: [],
        load: () => import("@forge/pack-math/worker"),
      },
      qty: {
        requires: ["math"],
        vocabularies: ["qty", "unitlib", "quantity"],
        kinds: ["qty", "unitlib"],
        effects: [],
        load: () => import("@forge/pack-qty/worker"),
      },
      symbolic: {
        requires: ["math", "qty"],
        vocabularies: ["sym", "symlib", "algebra"],
        kinds: ["sym", "symlib"],
        effects: [],
        load: () => import("../../src/worker.js"),
      },
    },
  });
  return assembleRuntime(await loader.loadBundle("all", ["math", "qty", "symbolic"]));
}

export type Options = Readonly<Record<string, string | number | boolean>>;

/** `kind:text` for an `ext`, `[..]` for a list, `tag:value` otherwise. */
export function textOf(v: Value): string {
  if (v.tag === "ext") return `${v.kind}:${extText(v.kind, v.v)}`;
  if (v.tag === "list") return `[${v.v.map(textOf).join(" ")}]`;
  return `${v.tag}:${String(v.v)}`;
}

export const stackText = (r: RunResult): string =>
  r.ok ? r.stack.map(textOf).join(" ") : `error ${r.error.code}: ${r.error.message}`;

export interface Runner {
  readonly rt: ForgeRuntime;
  /** The final stack as text, or `error CODE: message`. */
  text(src: string, options?: Options, limits?: Partial<Limits>): Promise<string>;
  /** The result of a run (ok or not). */
  run(src: string, options?: Options, limits?: Partial<Limits>): Promise<RunResult>;
  /** The error of a run that must fail. */
  fail(
    src: string,
    options?: Options,
    limits?: Partial<Limits>,
  ): Promise<RunResult & { ok: false }>;
}

export async function makeRunner(): Promise<Runner> {
  const rt = await loadRuntime();
  const run = (src: string, options?: Options, limits?: Partial<Limits>): Promise<RunResult> =>
    rt.run(src, { ...(options ? { options } : {}), ...(limits ? { limits } : {}) });
  return {
    rt,
    run,
    text: async (src, options, limits) => stackText(await run(src, options, limits)),
    fail: async (src, options, limits) => {
      const r = await run(src, options, limits);
      if (r.ok) throw new Error(`expected an error from ${src}, got ${stackText(r)}`);
      return r;
    },
  };
}
