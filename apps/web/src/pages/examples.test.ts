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
// The Examples page (UI.md section 8.3), checked against real runs: the example recipe bakes, through the Relix pack's
// worker, to the rows written below; the link on the page opens that recipe with its two tabs; and the parts of the page
// that are made from the sources (the tab samples, the result table and the Relix text that "View as text" prints) are
// exactly what the sources give. To refresh the page after a change to the sources, the catalogue or the engine:
//
//   FORGE_EXAMPLES_WRITE=1 npx vitest run --project web examples
//
// (after `npm run build`, which the pack's worker and the catalogues come from). The test then writes the regions of the
// page and passes; run it again without the variable to check.
import { readFileSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { createPackLoader } from "@forge/packs";
import { generate } from "../../../../packages/packs/dist/gen/generate.js";
import type { PackManifest, WorkerPackEntry } from "@forge/packs";
import type { Catalogue } from "@forge/ops";
import { createNodeProvider } from "@forge/ops/node";
import type { Recipe } from "@forge/recipe";
import { createBakerCore } from "@forge/worker";
import type { Baker } from "@forge/worker";
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import {
  catalogueWithPack,
  exampleFragment,
  fragmentDiffers,
  linkHtml,
  preHtml,
  readRegion,
  tableHtml,
  writeRegion,
} from "./examples.js";
import type { ExampleSources, ExampleTable } from "./examples.js";

const requireFromHere = createRequire(import.meta.url);
const here = (p: string): string => fileURLToPath(new URL(p, import.meta.url));
const read = (file: string): Buffer => readFileSync(file);
const dir = here("../../pages/examples/webhook-bursts/");
const pageFile = here("../../pages/examples/index.html");
const WRITE = process.env["FORGE_EXAMPLES_WRITE"] === "1";

const recipe = JSON.parse(read(`${dir}recipe.json`).toString("utf8")) as Recipe;
const eventsBytes = new Uint8Array(read(`${dir}events.ndjson`));
const customersBytes = new Uint8Array(read(`${dir}customers.csv`));
const sources: ExampleSources = {
  recipe,
  tabs: [
    { name: "events", bytes: eventsBytes },
    { name: "customers", bytes: customersBytes },
  ],
};

const core = JSON.parse(
  readFileSync(requireFromHere.resolve("@forge/ops/catalogue.json"), "utf8"),
) as Catalogue;
// The pack's catalogue fragment is made here, by the generator `npm run packs:gen` runs, so that this test needs no
// `npm run build` (CI runs the tests before it): only the built packages and packs that `npm run typecheck` leaves.
const repoRoot = here("../../../../").replace(/\/$/, "");
const generated = await generate({ repoRoot, corePinsRoot: `${repoRoot}/packages/ops` });
const relixFragment = generated.fragments.find((f) => f.id === "relix");
if (relixFragment === undefined) {
  throw new Error(`no relix fragment: ${JSON.stringify(generated.problems)}`);
}
const fragment = JSON.parse(relixFragment.catalogue) as Catalogue;
const catalogue = catalogueWithPack(core, fragment);

/** What the example is meant to show: the two worst bursts of each region, the customers pseudonymised. */
const EXPECTED_ROWS: readonly (readonly unknown[])[] = [
  ["APAC", "e245111f6151", 1, 2, 2, "2026-12-01T02:00:00Z"],
  ["APAC", "f9dc7ba56872", 1, 1, 1, "2026-12-01T03:00:00Z"],
  ["EU", "b5fc85e55755", 1, 3, 4, "2026-12-01T09:00:00Z"],
  ["EU", "c828d6b93b6a", 1, 2, 3, "2026-12-01T12:00:00Z"],
  ["NA", "c42f5d0033a8", 1, 4, 4, "2026-12-01T10:00:00Z"],
  ["NA", "c42f5d0033a8", 2, 3, 3, "2026-12-01T16:00:00Z"],
];

let baker: Baker;
let result: ExampleTable;
let relixText: string;

beforeAll(async () => {
  const manifest = JSON.parse(
    readFileSync(here("../../../../packs/relix/manifest.json"), "utf8"),
  ) as PackManifest;
  const entry: WorkerPackEntry = {
    requires: [],
    vocabularies: ["relix"],
    kinds: ["relation", "relix-expr"],
    effects: [],
    conversions: manifest.conversions ?? [],
    load: () => import("@forge/pack-relix/worker"),
  };
  const loader = createPackLoader({
    core: createNodeProvider(here("../../../../packages/ops")),
    packs: { relix: entry },
  });
  baker = createBakerCore({ packLoader: loader, hardKill: true });
  await baker.init({ packs: ["relix"] });

  const baked = await baker.bake(recipe, new Uint8Array(), { inputs: sources.tabs.map((t) => t) });
  expect(baked.ok ? null : baked.error).toBeNull();
  const output = (baked as { output: { text: string | null } }).output;
  result = JSON.parse(output.text as string) as ExampleTable;

  // The text of "View as text" > Relix: the request the dialog sends, answered by the pack's viewer in the worker.
  const view = await baker.extView?.({
    kind: "relix",
    payload: JSON.stringify({ recipe, spelling: "keywords", includeData: false, tabs: [] }),
  });
  expect(view?.status).toBe("ok");
  relixText = view?.status === "ok" ? view.text : "";
}, 120_000);

afterAll(async () => {
  await baker.dispose();
});

/** The rows of an NDJSON or CSV tab as table cells, the first `limit` of them. */
function sample(
  text: string,
  format: "ndjson" | "csv",
  limit: number,
): { table: ExampleTable; total: number } {
  const lines = text.trim().split("\n");
  if (format === "csv") {
    const rows = lines.slice(1).map((l) => l.split(","));
    return {
      table: {
        columns: (lines[0] as string).split(",").map((name) => ({ name })),
        rows: rows.slice(0, limit),
      },
      total: rows.length,
    };
  }
  const objects = lines.map((l) => JSON.parse(l) as Record<string, unknown>);
  const names = Object.keys(objects[0] as object);
  return {
    table: {
      columns: names.map((name) => ({ name })),
      rows: objects.slice(0, limit).map((o) => names.map((n) => o[n])),
    },
    total: objects.length,
  };
}

const EVENT_ROWS = 6;
const decoder = new TextDecoder();

/** Each generated region of the page, with the markup that the sources give for it. */
async function regions(): Promise<Record<string, string>> {
  const events = sample(decoder.decode(eventsBytes), "ndjson", EVENT_ROWS);
  const customers = sample(decoder.decode(customersBytes), "csv", 100);
  return {
    link: linkHtml(await exampleFragment(sources, catalogue)),
    events: tableHtml(events.table, `Tab events: the first ${EVENT_ROWS} of ${events.total} rows`),
    customers: tableHtml(customers.table, `Tab customers: all ${customers.total} rows`),
    result: tableHtml(result, "The result: the two worst bursts of each region"),
    relix: preHtml(relixText),
  };
}

describe("the example webhook-bursts", () => {
  test("the recipe bakes, with its fl.* calls, to the expected rows", () => {
    expect(result.columns.map((c) => c.name)).toEqual([
      "region",
      "customer",
      "burst",
      "failures",
      "attempts",
      "started",
    ]);
    expect(result.rows).toEqual(EXPECTED_ROWS);
  });

  test("a customer is a pseudonym: the first 12 hex digits of the SHA-256 of the address", async () => {
    const { createHash } = await import("node:crypto");
    const wanted = createHash("sha256").update("ada@example.com").digest("hex").slice(0, 12);
    expect(result.rows.map((r) => r[1])).toContain(wanted);
    expect(JSON.stringify(result)).not.toContain("example.com");
  });

  test("the Relix text is the printer's: one query, no FL calls lost", () => {
    expect(relixText).toMatch(/^(--.*\n)*query \{/m);
    expect(relixText).toContain("SESSIONIZE");
    expect(relixText).toContain("fl.sha2.digest");
  });

  test("the page holds the link, the samples, the result and the Relix text that the sources give", async () => {
    let html = readFileSync(pageFile, "utf8");
    const made = await regions();
    if (WRITE) {
      for (const [name, markup] of Object.entries(made)) html = writeRegion(html, name, markup);
      writeFileSync(pageFile, html);
    }
    for (const [name, markup] of Object.entries(made)) {
      const onPage = readRegion(html, name);
      expect(onPage, `region ${name} is missing from the page`).not.toBeNull();
      if (name === "link") continue; // checked by what it opens, below
      expect(onPage, `region ${name} is stale: FORGE_EXAMPLES_WRITE=1 refreshes it`).toBe(markup);
    }
  });

  test("the link on the page opens this recipe and these two tabs, and nothing else", async () => {
    const html = readFileSync(pageFile, "utf8");
    const onPage = readRegion(html, "link") ?? "";
    const match = /href="\/#([^"]+)"/.exec(onPage);
    expect(match, "the page has no Open in Forge link").not.toBeNull();
    const committed = (match?.[1] ?? "").replaceAll("&amp;", "&");
    expect(
      await fragmentDiffers(committed, sources, catalogue),
      "the link is stale: FORGE_EXAMPLES_WRITE=1 refreshes it",
    ).toEqual([]);
  });

  test("the page says that the link carries the sample data in the clear", () => {
    expect(readFileSync(pageFile, "utf8")).toMatch(/in the clear/);
  });
});
