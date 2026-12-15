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
// The harness of the content tests (UI.md section 8.4): the catalogue and the runner for any set of packs, and the run of one
// pipeline over its inputs the way the app runs it. Node only, and used by examples.test.ts and guides.test.ts (and so by the
// refresh they carry). Pack entries come from the generated worker registry (`WORKER_PACKS`: `requires`, `vocabularies`, `kinds`,
// `effects`, `conversions`, `load`), and the catalogue fragments from `generate`, the generator that `npm run packs:gen` runs, so
// that this needs no `npm run build` (CI runs the tests before it): only the built packages and packs that `npm run typecheck`
// leaves. Nothing here is about one pack; the Relix text of an example with Relix steps is the one place a pack is named.
import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { createPackLoader } from "@forge/packs";
import type { WorkerPackEntry } from "@forge/packs";
import type { Catalogue } from "@forge/ops";
import { createNodeProvider } from "@forge/ops/node";
import { createBakerCore } from "@forge/worker";
import type { Baker, OutputValue } from "@forge/worker";
import { outputText } from "../io/output-model.js";
import { WORKER_PACKS } from "../bake/worker-packs.generated.js";
import { generate } from "../../../../packages/packs/dist/gen/generate.js";
import { catalogueWithPacks } from "./examples.js";
import { flCalls, opNames, recipeUsesVocab } from "./examples-fs.js";
import type { ResultFile } from "./examples-fs.js";
import { packsOfOps } from "./guides.js";
import type { PageEnv } from "./examples-page.js";

const requireFromHere = createRequire(import.meta.url);
const repoRoot = join(dirname(fileURLToPath(import.meta.url)), "..", "..", "..", "..");

/** A stage that runs longer than this is too heavy for a link: the author cuts the sample (UI.md section 8.4). */
export const RUN_DEADLINE_MS = 30_000;

/** What a pipeline gives when it runs. */
export interface Run {
  readonly result: ResultFile;
  /** Whether the final value is a str, int, num or bool: the output pane shows its text and has no hex view for it. */
  readonly scalar: boolean;
  /** The text of View as text > Relix, for a pipeline with Relix steps; null otherwise. */
  readonly relixText: string | null;
}

/** The inputs of a run: the pipeline, its main input and its named tabs. */
export interface RunSources {
  readonly recipe: unknown;
  readonly input: Uint8Array | null;
  readonly tabs: readonly { readonly name: string; readonly bytes: Uint8Array }[];
}

export interface ContentHarness {
  /** The core catalogue. */
  readonly core: Catalogue;
  /** The ids of the packs of the build, from the worker registry. */
  readonly packIds: readonly string[];
  /** The pack of each operation of a pack, by qname. */
  readonly opPack: ReadonlyMap<string, string>;
  /** The effect labels of each operation of the catalogue with every pack. */
  readonly opEffects: ReadonlyMap<string, readonly string[]>;
  /** The packs, closed under `requires`, in dependency order (what a pack requires comes first). */
  closure(packs: readonly string[]): string[];
  /** The packs that the operations of a recipe belong to (steps and `fl.*` calls), in id order, not closed. */
  packsOf(recipe: unknown): string[];
  /** The catalogue the app has with the packs and their closure on: core merged with their fragments. */
  catalogueFor(packs: readonly string[]): Catalogue;
  /** The facts the pages need, for a pipeline that needs `packs`. */
  pageEnv(packs: readonly string[]): PageEnv;
  /** A baker with exactly these packs and their closure loaded. One per distinct set, kept until `dispose`. */
  runnerFor(packs: readonly string[]): Promise<Baker>;
  /** Runs a pipeline over its inputs with the workers of the packs it needs, and gives the result that the pages hold. */
  runPipeline(label: string, sources: RunSources): Promise<Run>;
  dispose(): Promise<void>;
}

const qnames = (c: Catalogue): Set<string> => new Set(c.ops.map((o) => `${o.vocab}:${o.name}`));

/**
 * The file result.json holds for the final value of a run. A table is a table, bytes are bytes, and a str, int, num or bool is
 * the UTF-8 bytes of its text (the output pane shows its text, so the view is `text`). A record or a list, with whatever is
 * nested in it, is the `value` kind: the text that the app itself gives for it (`outputText`, the text of Copy and Download).
 * What the pane has no text for is refused: a quotation or a file, and an extension value that is not a table.
 */
export function toResult(
  label: string,
  output: Record<string, unknown>,
): { result: ResultFile; scalar: boolean } {
  const kind = output["kind"];
  if (kind === "bytes") {
    return {
      result: {
        kind: "bytes",
        hex: Buffer.from(output["bytes"] as Uint8Array).toString("hex"),
        text: output["text"] as string | null,
      },
      scalar: false,
    };
  }
  if (kind === "str" || kind === "int" || kind === "num" || kind === "bool") {
    const text =
      kind === "str" || kind === "int" ? (output["text"] as string) : String(output["value"]);
    return {
      result: { kind: "bytes", hex: Buffer.from(text, "utf8").toString("hex"), text },
      scalar: true,
    };
  }
  if (kind === "list" || kind === "record") {
    const text = outputText(output as unknown as OutputValue);
    return { result: { kind: "value", text: text ?? "" }, scalar: false };
  }
  if (kind === "ext") {
    try {
      const table = JSON.parse(output["text"] as string) as {
        columns: { name: string }[];
        rows: unknown[][];
      };
      if (Array.isArray(table.columns) && Array.isArray(table.rows)) {
        return {
          result: { kind: "table", columns: table.columns, rows: table.rows },
          scalar: false,
        };
      }
    } catch {
      // not a table: refused below
    }
  }
  const what =
    kind === "ext" ? `a value of kind ${String(output["extKind"])}` : `a ${String(kind)}`;
  throw new Error(
    `${label}: the pipeline ends on ${what}, which the page cannot show as the app does (it shows a table, text, bytes, a record or a list): end on one of those`,
  );
}

/** Creates the harness for the packs of this checkout. Call `dispose` when the tests are done. */
export async function createHarness(): Promise<ContentHarness> {
  const core = JSON.parse(
    readFileSync(requireFromHere.resolve("@forge/ops/catalogue.json"), "utf8"),
  ) as Catalogue;
  const generated = await generate({ repoRoot, corePinsRoot: `${repoRoot}/packages/ops` });
  const fragments = new Map<string, Catalogue>();
  for (const f of generated.fragments) fragments.set(f.id, JSON.parse(f.catalogue) as Catalogue);
  const packIds = Object.keys(WORKER_PACKS)
    .filter((id) => fragments.has(id))
    .sort();
  const opPack = new Map<string, string>();
  const opEffects = new Map<string, readonly string[]>();
  for (const c of core.ops) opEffects.set(`${c.vocab}:${c.name}`, c.effects);
  for (const id of packIds) {
    for (const o of (fragments.get(id) as Catalogue).ops) {
      opPack.set(`${o.vocab}:${o.name}`, id);
      opEffects.set(`${o.vocab}:${o.name}`, o.effects);
    }
  }

  const closure = (packs: readonly string[]): string[] => {
    const out: string[] = [];
    const visit = (id: string, via: string[]): void => {
      if (out.includes(id)) return;
      const entry = WORKER_PACKS[id];
      if (entry === undefined || !fragments.has(id)) {
        throw new Error(`content: the pack ${id} is not a stable pack of this build`);
      }
      if (via.includes(id))
        throw new Error(`content: the packs ${[...via, id].join(" > ")} require each other`);
      for (const r of entry.requires) visit(r, [...via, id]);
      out.push(id);
    };
    for (const id of [...packs].sort()) visit(id, []);
    return out;
  };
  const catalogueFor = (packs: readonly string[]): Catalogue =>
    catalogueWithPacks(
      core,
      closure(packs)
        .sort()
        .map((id) => fragments.get(id) as Catalogue),
    );

  const bakers = new Map<string, Promise<Baker>>();
  const runnerFor = (packs: readonly string[]): Promise<Baker> => {
    const ids = closure(packs);
    const key = [...ids].sort().join(",");
    let baker = bakers.get(key);
    if (baker === undefined) {
      const entries: Record<string, WorkerPackEntry> = {};
      for (const id of ids) entries[id] = WORKER_PACKS[id] as WorkerPackEntry;
      const loader = createPackLoader({
        core: createNodeProvider(join(repoRoot, "packages", "ops")),
        packs: entries,
      });
      const made = createBakerCore({ packLoader: loader, hardKill: true });
      baker = made.init({ packs: ids }).then(() => made);
      bakers.set(key, baker);
    }
    return baker;
  };

  const packsOf = (recipe: unknown): string[] =>
    packsOfOps([...opNames(recipe), ...flCalls(recipe)], opPack);

  // The doc keys of each Relix word, for the links of an example to the Relix site; none when the pack has no reference.
  let words: Record<string, string[]> | undefined;
  const relixWords = (): Record<string, string[]> => {
    if (words === undefined) {
      try {
        const file = join(repoRoot, "packs", "relix", "gen", "relix-reference.json");
        words = (JSON.parse(readFileSync(file, "utf8")) as { words: Record<string, string[]> })
          .words;
      } catch {
        words = {};
      }
    }
    return words;
  };

  const runPipeline = async (label: string, sources: RunSources): Promise<Run> => {
    const baker = await runnerFor(packsOf(sources.recipe));
    // The first run of a process loads the engine and the ops it calls lazily, which on a busy machine can use up the
    // time limit of the run itself. That is a slow start and not a fault of the pipeline: a run that ends on the time
    // limit is run again, the second time with everything loaded.
    const once = (): ReturnType<Baker["bake"]> =>
      baker.bake(sources.recipe, sources.input ?? new Uint8Array(), {
        inputs: sources.tabs.map((t) => ({ name: t.name, bytes: t.bytes })),
      });
    const bounded = async (): Promise<Awaited<ReturnType<Baker["bake"]>>> => {
      let timer: ReturnType<typeof setTimeout> | undefined;
      const late = new Promise<never>((_, reject) => {
        timer = setTimeout(
          () =>
            reject(
              new Error(`${label}: the run took over ${RUN_DEADLINE_MS / 1000} s: cut the sample`),
            ),
          RUN_DEADLINE_MS,
        );
      });
      try {
        return await Promise.race([once(), late]);
      } finally {
        clearTimeout(timer);
      }
    };
    let baked = await bounded();
    for (let again = 0; again < 2 && !baked.ok && baked.error.code === "E_LIMIT_TIME"; again++) {
      baked = await bounded();
    }
    if (!baked.ok)
      throw new Error(`${label}: the pipeline does not run: ${JSON.stringify(baked.error)}`);
    const { result, scalar } = toResult(label, baked.output as unknown as Record<string, unknown>);
    let relixText: string | null = null;
    if (recipeUsesVocab(sources.recipe, "relix")) {
      // The text of "View as text" > Relix: the request the dialog sends, answered by the pack's viewer in the worker.
      const view = await baker.extView?.({
        kind: "relix",
        payload: JSON.stringify({
          recipe: sources.recipe,
          spelling: "keywords",
          includeData: false,
          tabs: [],
        }),
      });
      if (view?.status !== "ok")
        throw new Error(`${label}: the Relix view: ${JSON.stringify(view)}`);
      relixText = view.text;
    }
    return { result, scalar, relixText };
  };

  return {
    core,
    packIds,
    opPack,
    opEffects,
    closure,
    packsOf,
    catalogueFor,
    pageEnv: (packs) => ({ knownOps: qnames(catalogueFor(packs)), relixWords: relixWords() }),
    runnerFor,
    runPipeline,
    async dispose() {
      for (const b of bakers.values()) await (await b).dispose();
      bakers.clear();
    },
  };
}

/**
 * Writes one generated file (the refresh). The directories of the packs are the pack authors' and never written to: a file
 * inside any of `packRoots` (`packs/`, or a copy of it under test) is refused, so a refresh cannot change a pack.
 */
export function writeGenerated(file: string, text: string, packRoots: readonly string[]): void {
  const target = resolve(file);
  for (const root of packRoots) {
    const rel = relative(resolve(root), target);
    if (rel !== "" && !rel.startsWith("..") && !rel.startsWith("/")) {
      throw new Error(`the refresh never writes into a pack: ${file}`);
    }
  }
  mkdirSync(dirname(target), { recursive: true });
  writeFileSync(target, text);
}

/** A digest of every file under the directories (names and bytes), to show that a refresh left them as they were. */
export function treeDigest(dirs: readonly string[]): string {
  const hash = createHash("sha256");
  const walk = (dir: string): void => {
    let names: string[];
    try {
      names = readdirSync(dir).sort();
    } catch {
      return;
    }
    for (const name of names) {
      const path = join(dir, name);
      if (statSync(path).isDirectory()) walk(path);
      else hash.update(path).update(readFileSync(path));
    }
  };
  for (const d of dirs) walk(d);
  return hash.digest("hex");
}
