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
 * R7a: View as Relix (RELIX.md section 9.1). The golden texts are files under `test/view/`, one for each example recipe and
 * spelling, printed by the real engine; a change to the printer, the walk or the engine shows as a diff of a file. The
 * lost-content rules and include-data are tested on the results.
 */
import { describe, expect, test } from "vitest";
import { hasRelixSteps, MAX_DATA_ROWS, viewAsRelix } from "../src/view/index.js";
import type { ViewOk, ViewRecipe } from "../src/view/index.js";
import { loadEngine } from "../src/engine.js";

const op = (
  name: string,
  params: Record<string, unknown> = {},
  extra: Record<string, unknown> = {},
) => ({
  kind: "op" as const,
  op: name,
  params,
  ...extra,
});
const lane = (...steps: unknown[]) => ({ steps });

/** The recipe of RELIX-LANES section 11: a tab with Base64 CSV, a filter, a join with a second tab, a group and a sort. */
const gateT4: ViewRecipe = {
  steps: [
    op("input:tab", { tab: "orders" }),
    op("base64:decode"),
    op("csv:parse"),
    op("relix:select", { cond: "status = 'paid'" }),
    op(
      "relix:theta-join",
      { on: "customer = id" },
      {
        right: lane(
          op("relix:input", { tab: "customers" }),
          op("relix:select", { cond: "country = 'NZ'" }),
        ),
      },
    ),
    op("relix:group", { spec: "region, SUM(total) → revenue" }),
    op("relix:sort", { keys: "revenue DESC" }),
  ],
} as unknown as ViewRecipe;

/** A plain CSV tab, a chain of unary steps and a limit. */
const chain: ViewRecipe = {
  steps: [
    op("relix:input", { tab: "orders" }),
    op("relix:select", { cond: "total > 5" }),
    op("relix:project", { columns: "id, total" }),
    op("relix:sort", { keys: "total DESC" }),
    op("relix:limit", { count: 10, offset: 0 }),
  ],
} as unknown as ViewRecipe;

/** The data above feeds the right side of a join, and a recursion with a base and a step lane. */
const mirrored: ViewRecipe = {
  steps: [
    op("relix:input", { tab: "edges" }),
    op(
      "relix:fix",
      { name: "R" },
      {
        pipe: "base",
        step: lane(
          op("relix:recur", { name: "R" }),
          op("relix:join", {}, { pipe: "right", left: lane(op("relix:input", { tab: "edges" })) }),
          op("relix:project", { columns: "src, dst" }),
        ),
      },
    ),
  ],
} as unknown as ViewRecipe;

/** Everything the text loses, in one recipe: a register that holds a relation, comments, notes, FL calls, a terminal. */
const lossy: ViewRecipe = {
  steps: [
    { kind: "comment", text: "the orders" },
    op("input:tab", { tab: "orders" }),
    op("csv:parse"),
    {
      kind: "register",
      name: "paid",
      steps: [op("relix:select", { cond: "status = 'paid'" })],
    },
    op("relix:select", { cond: "fl.slug(name) = 'a'" }, { note: "slugs" }),
    op("relix:project", { columns: "id" }, { breakpoint: true }),
    op("relix:limit", { count: 3 }, { disabled: true }),
    op("relix:run"),
    op("table:sort"),
  ],
} as unknown as ViewRecipe;

async function ok(recipe: ViewRecipe, o: Parameters<typeof viewAsRelix>[1] = {}): Promise<ViewOk> {
  const r = await viewAsRelix(recipe, o);
  if (!r.ok) throw new Error(r.message);
  return r;
}

const GOLDEN: readonly (readonly [string, ViewRecipe])[] = [
  ["tab-join-group", gateT4],
  ["chain", chain],
  ["fix-mirrored", mirrored],
  ["lossy", lossy],
];

describe("golden texts", () => {
  test.each(
    GOLDEN.flatMap(([name, r]) =>
      (["keywords", "glyphs"] as const).map((s) => [name, r, s] as const),
    ),
  )(
    "%s in %s",
    async (name, recipe, spelling) => {
      const r = await ok(recipe, { spelling });
      await expect(r.text).toMatchFileSnapshot(`./view/${name}.${spelling}.relix`);
    },
    60_000,
  );

  test("the text reads back to the same text in the other spelling", async () => {
    const engine = await loadEngine();
    for (const [, recipe] of GOLDEN) {
      const k = await ok(recipe, { spelling: "keywords" });
      const g = await ok(recipe, { spelling: "glyphs" });
      const again = JSON.parse(engine.print(g.text, { mode: "script", spelling: "keywords" })) as {
        text: string;
      };
      expect(again.text).toBe(k.text);
    }
  });
});

describe("what the text loses", () => {
  test("the byte steps before the first Relix step are named, with the leaf they lead to", async () => {
    const r = await ok(gateT4);
    expect(r.lost.map((l) => l.message)).toContain("3 steps before `orders` are not Relix.");
    expect(r.text).toContain("orders");
  });

  test("a lone byte step before the Relix part is singular", async () => {
    const r = await ok(
      { steps: [op("csv:parse"), op("relix:distinct")] } as unknown as ViewRecipe,
      {
        defaultName: "sales",
      },
    );
    expect(r.lost.map((l) => l.message)).toContain("1 step before `sales` is not Relix.");
    expect(r.text).toContain("DISTINCT (sales)");
  });

  test("a recipe that is only Relix steps loses nothing", async () => {
    expect((await ok(chain)).lost).toEqual([]);
  });

  test("comments, notes, breakpoints, disabled steps, terminals and later steps are listed with their paths", async () => {
    const r = await ok(lossy);
    const by = new Map(r.lost.map((l) => [l.code, l]));
    expect(by.get("comment")?.paths).toEqual(["/steps/0"]);
    expect(by.get("disabled")?.paths).toEqual(["/steps/6"]);
    expect(by.get("terminal")?.paths).toEqual(["/steps/7"]);
    expect(by.get("not-relix-after")?.paths).toEqual(["/steps/8"]);
    expect(r.lost.filter((l) => l.code === "annotation").flatMap((l) => l.paths)).toEqual([
      "/steps/4",
      "/steps/5",
    ]);
    expect(r.text).not.toContain("LIMIT");
  });

  test("fl calls stay in the text, and a header comment names them", async () => {
    const r = await ok(lossy);
    expect(r.flFunctions).toEqual(["fl.slug"]);
    expect(
      r.text.startsWith(
        "-- Calls fl.slug: this script runs in JVM Relix only with relix-fl installed.\n",
      ),
    ).toBe(true);
    expect(r.text).toContain("fl.slug(name)");
  });

  test("a register that holds a relation prints as a view", async () => {
    const r = await ok(lossy);
    expect(r.text).toMatch(/paid := \{ SELECT status = "paid" \(/);
  });

  test("a recipe with no Relix step has nothing to show", async () => {
    const r = await viewAsRelix({ steps: [op("csv:parse")] } as unknown as ViewRecipe);
    expect(r).toMatchObject({ ok: false, reason: "no-relix" });
    expect(hasRelixSteps({ steps: [op("csv:parse")] } as unknown as ViewRecipe)).toBe(false);
    expect(hasRelixSteps(chain)).toBe(true);
    expect(
      hasRelixSteps({
        steps: [op("relix:select", {}, { disabled: true })],
      } as unknown as ViewRecipe),
    ).toBe(false);
  });
});

describe("include data", () => {
  const enc = (s: string) => new TextEncoder().encode(s);

  test("is off by default: leaves are names", async () => {
    const r = await ok(chain, { tabs: [{ name: "orders", bytes: enc("id,total\n1,10\n") }] });
    expect(r.data).toEqual([]);
    expect(r.text).not.toContain("csv[");
  });

  test("writes a relix:input tab as an inline table, and the engine reads the text back", async () => {
    const r = await ok(chain, {
      includeData: true,
      tabs: [{ name: "orders", bytes: enc('id,total\n1,10\n2,"5,5"\n3,7\n') }],
    });
    expect(r.data).toEqual([{ name: "orders", rows: 3, total: 3 }]);
    expect(r.text.startsWith("orders := csv[")).toBe(true);
    await expect(r.text).toMatchFileSnapshot("./view/chain.data.relix");
  });

  test("keeps at most 200 rows and says so", async () => {
    const rows = Array.from({ length: 250 }, (_v, i) => `${i},${i * 2}`).join("\n");
    const r = await ok(chain, {
      includeData: true,
      tabs: [{ name: "orders", bytes: enc(`id,total\n${rows}\n`) }],
    });
    expect(MAX_DATA_ROWS).toBe(200);
    expect(r.data).toEqual([{ name: "orders", rows: 200, total: 250 }]);
    expect(r.lost.map((l) => l.message)).toContain(
      "Table `orders` has 250 rows; the first 200 are included.",
    );
    expect(r.text.split("\n").filter((l) => /^\s+\d+, \d+$/.test(l))).toHaveLength(200);
  });

  test("a tab name that is not an identifier is renamed, and the renaming is listed", async () => {
    const r = await ok(
      {
        steps: [op("relix:input", { tab: "my orders.csv" }), op("relix:distinct")],
      } as unknown as ViewRecipe,
      { includeData: true, tabs: [{ name: "my orders.csv", bytes: enc("a\n1\n") }] },
    );
    expect(r.text).toContain("my_orders_csv := csv[");
    expect(r.lost.some((l) => l.code === "renamed")).toBe(true);
  });

  test("a table that byte steps produce, or a tab that is not there, is listed as not included", async () => {
    const r = await ok(gateT4, { includeData: true, tabs: [] });
    const text = r.lost.map((l) => l.message).join("\n");
    expect(text).toContain("Table `orders` comes from byte steps");
    expect(text).toContain("Table `customers` was not sent or could not be read as csv");
    expect(r.data).toEqual([]);
  });

  test("json and tsv tabs are read with the formats of relix:input", async () => {
    const r = await ok(
      {
        steps: [op("relix:input", { tab: "t", format: "json" }), op("relix:distinct")],
      } as unknown as ViewRecipe,
      { includeData: true, tabs: [{ name: "t", bytes: enc('[{"a":1,"b":"x"},{"a":2,"b":"y"}]') }] },
    );
    expect(r.data).toEqual([{ name: "t", rows: 2, total: 2 }]);
    const s = await ok(
      {
        steps: [op("relix:input", { tab: "t", format: "tsv" }), op("relix:distinct")],
      } as unknown as ViewRecipe,
      { includeData: true, tabs: [{ name: "t", bytes: enc("a\tb\n1\tx\n") }] },
    );
    expect(s.data).toEqual([{ name: "t", rows: 1, total: 1 }]);
  });
});

describe("the Worker's viewer and the page's text view", () => {
  test("the page's request reaches the Worker's viewer and comes back as the dialog's result", async () => {
    const { createRelixTextView, VIEW_KIND } = await import("../src/view/text-view.js");
    const { answerView } = await import("../src/view/worker-view.js");
    const view = createRelixTextView();
    expect(view.applies(chain)).toBe(true);
    expect(view.applies({ steps: [op("csv:parse")] })).toBe(false);
    let kind = "";
    const r = await view.render(
      {
        recipe: chain,
        tabs: [{ name: "orders", bytes: new TextEncoder().encode("id,total\n1,10\n") }],
        options: { spelling: "glyphs", data: true },
        extView: async (k, payload) => {
          kind = k;
          return answerView({ kind: k, payload });
        },
      },
      new AbortController().signal,
    );
    expect(kind).toBe(VIEW_KIND);
    expect(r.ok && r.text).toContain("orders := csv[");
    expect(r.ok && r.text).toContain("σ total > 5");
  });

  test("a busy Worker, a missing channel and a bad payload are answered, not thrown", async () => {
    const { createRelixTextView } = await import("../src/view/text-view.js");
    const { answerView } = await import("../src/view/worker-view.js");
    const view = createRelixTextView();
    const req = { recipe: chain, tabs: [], options: {} };
    const signal = new AbortController().signal;
    expect(await view.render(req, signal)).toMatchObject({ ok: false });
    const busy = await view.render(
      { ...req, extView: async () => ({ status: "unavailable" as const, reason: "busy" }) },
      signal,
    );
    expect(busy).toMatchObject({ ok: false, message: expect.stringContaining("running") });
    expect(await answerView({ kind: "relix", payload: "not json" })).toMatchObject({
      status: "failed",
    });
    expect(await answerView({ kind: "relix", payload: '{"recipe":3}' })).toMatchObject({
      status: "failed",
    });
  });
});
