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
 * Shared setup for the tower and hostile-input tests (M2.7): a runtime with the math pack loaded through the real
 * loader, a bare runtime with no pack (the reference for plain-number results), and small result readers. Nothing here
 * changes how the pack or the other helpers behave.
 */
import { fileURLToPath } from "node:url";
import { createPackLoader } from "@forge/packs";
import { assembleRuntime } from "@forge/ops";
import { createNodeProvider } from "@forge/ops/node";
import { createRuntime, extText } from "@forge/lang";
import type { ForgeRuntime, Limits, RunResult, Value } from "@forge/lang";

const coreRoot = fileURLToPath(new URL("../../../../packages/ops", import.meta.url)).replace(
  /\/$/,
  "",
);

/** A runtime with the `rat`, `cplx` and `matrix` kinds registered and the pack's vocabularies loaded. */
export async function loadMathRuntime(): Promise<ForgeRuntime> {
  const loader = createPackLoader({
    core: createNodeProvider(coreRoot),
    packs: {
      math: {
        requires: [],
        vocabularies: ["rat", "cplx", "matrix", "math", "calc"],
        kinds: ["rat", "cplx", "matrix"],
        effects: [],
        load: () => import("../../src/worker.js"),
      },
    },
  });
  return assembleRuntime(await loader.loadBundle("all", ["math"]));
}

/** The core words alone: what a build without the pack gives for plain values. */
export const bareRuntime = (): ForgeRuntime => createRuntime({ primitives: [] });

export type Options = Readonly<Record<string, string | number | boolean>>;

export interface RunOpts {
  readonly options?: Options;
  readonly limits?: Partial<Limits>;
  readonly stack?: readonly Value[];
}

/** `kind:text` for an `ext`, `[..]` for a list, `tag:value` otherwise. */
export function textOf(v: Value): string {
  if (v.tag === "ext") return `${v.kind}:${extText(v.kind, v.v)}`;
  if (v.tag === "list") return `[${v.v.map(textOf).join(" ")}]`;
  return `${v.tag}:${String(v.v)}`;
}

/** The final stack as text, or `error CODE`. */
export const stackText = (r: RunResult): string =>
  r.ok ? r.stack.map(textOf).join(" ") : `error ${r.error.code}`;

/** The kind of a value for a class table: `ext` kind name, or the core tag. */
export const classOf = (v: Value): string => (v.tag === "ext" ? v.kind : v.tag);
