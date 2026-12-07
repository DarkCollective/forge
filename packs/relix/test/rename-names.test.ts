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
 * Names the engine's `print` cannot write back: the names of a rename clause that need backticks, and a name that holds a
 * dot (a tab called `people-100.csv`). View as Relix hides them from `print` (`src/view/shield.ts`), import quotes the
 * rename names again (`src/import/rename-spec.ts`), and a bake never went through `print`. The owner's recipe is held end to
 * end: the text, the import of the text, the bake, and the message of a column that is not there.
 */
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { createPackLoader } from "@forge/packs";
import type { PackManifest, WorkerPackEntry } from "@forge/packs";
import { assembleRuntime, buildCatalogue } from "@forge/ops";
import { createNodeProvider } from "@forge/ops/node";
import { createBakerCore, runOpVectors } from "@forge/worker";
import type { OpTestVector } from "@forge/worker";
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { loadEngine, resetEngineForTests } from "../src/engine.js";
import { createShield } from "../src/view/shield.js";
import { requoteRenameSpec } from "../src/import/rename-spec.js";
import type { DecomposeFn } from "../src/import/index.js";
import { viewAsRelix } from "../src/view/index.js";
import type { ViewRecipe } from "../src/view/index.js";
import { roundTrip } from "./import-helpers.js";

type Step = Record<string, unknown>;
const op = (name: string, params: Record<string, unknown> = {}): Step => ({
  kind: "op",
  op: name,
  params,
});
const recipe = (...steps: Step[]): ViewRecipe => ({ steps }) as unknown as ViewRecipe;
const input = (tab: string): Step => op("relix:input", { tab, format: "csv", header: true });

/** The recipe of the owner, with the two mistakes corrected: `sex` is `Sex`'s other spelling and works, `First name` too. */
const OWNER: Step[] = [
  input("people-100.csv"),
  op("relix:project", { columns: "`User Id`,`Last Name`,`First Name`,Sex" }),
  op("relix:rename", { spec: "(`User Id` -> user, sex->gender)" }),
  op("relix:sort", { keys: "`Last Name`,`First name`, user" }),
];

const CSV =
  "User Id,First Name,Last Name,Sex,Email\n" +
  "3,Ann,Zed,Female,a@x\n" +
  "1,Bob,Yu,Male,b@x\n" +
  "2,Cy,Yu,Male,c@x\n";

let decompose: DecomposeFn;
beforeAll(async () => {
  const engine = await loadEngine();
  decompose = (t) => engine.decompose(t);
}, 120_000);
afterAll(() => resetEngineForTests());

async function text(steps: Step[], spelling: "keywords" | "glyphs" = "keywords"): Promise<string> {
  const r = await viewAsRelix(recipe(...steps), { spelling });
  if (!r.ok) throw new Error(r.message);
  return r.text;
}

describe("View as Relix: a rename clause with backticked names", () => {
  test("a backticked old name", async () => {
    const t = await text([input("people"), op("relix:rename", { spec: "(`User Id` -> user)" })]);
    expect(t).toBe("query { RENAME (`User Id` -> user) (people) };\n");
  });

  test("a backticked new name", async () => {
    const t = await text([input("people"), op("relix:rename", { spec: "(Sex -> `the sex`)" })]);
    expect(t).toBe("query { RENAME (Sex -> `the sex`) (people) };\n");
  });

  test("backticks on both sides, several pairs, and the glyph spelling", async () => {
    const steps = [input("people"), op("relix:rename", { spec: "(`a b` -> `c d`, e -> f)" })];
    expect(await text(steps)).toBe("query { RENAME (`a b` -> `c d`, e -> f) (people) };\n");
    expect(await text(steps, "glyphs")).toBe("query { ρ (`a b` → `c d`, e → f) (people) };\n");
  });

  test("the list form and a name with a backtick in it", async () => {
    const t = await text([input("people"), op("relix:rename", { spec: "E(`a b`, x, `y``z`)" })]);
    expect(t).toContain("(`a b`, x, `y``z`)");
  });

  test("a rename that names the relation has no spec, and a string with a backtick is text", async () => {
    const t = await text([
      input("people"),
      op("relix:rename", { spec: "(a -> b)" }),
      op("relix:select", { cond: "b = 'x`y.z'" }),
    ]);
    expect(t).toContain('"x`y.z"');
  });

  test("a rename inside a join keeps its names", async () => {
    const v = await viewAsRelix(
      recipe(input("a"), {
        ...op("relix:join"),
        right: { steps: [input("b"), op("relix:rename", { spec: "(`k k` -> k)" })] },
      } as Step),
    );
    expect(v.ok && v.text).toContain("RENAME (`k k` -> k) (b)");
  });
});

describe("View as Relix: a name with a dot", () => {
  test("a tab `people-100.csv` is one name", async () => {
    const t = await text([input("people-100.csv"), op("relix:project", { columns: "Sex" })]);
    expect(t).toBe("query { PROJECT Sex (`people-100.csv`) };\n");
  });

  test("a tab with a dot on the right of a join and in a view", async () => {
    const v = await viewAsRelix(
      recipe(input("a.csv"), {
        ...op("relix:join"),
        right: { steps: [input("b.csv")] },
      } as Step),
    );
    expect(v.ok && v.text).toBe("query { (`a.csv`) JOIN (`b.csv`) };\n");
  });

  test("a column with a dot stays one name", async () => {
    const t = await text([input("t"), op("relix:project", { columns: "`a.b`, c" })]);
    expect(t).toBe("query { PROJECT `a.b`, c (t) };\n");
  });

  test("the data of the tab is written as an inline table under a plain name", async () => {
    const r = await viewAsRelix(recipe(input("people-100.csv")), {
      includeData: true,
      tabs: [{ name: "people-100.csv", bytes: new TextEncoder().encode(CSV) }],
    });
    expect(r.ok).toBe(true);
    if (r.ok) {
      const engine = await loadEngine();
      const a = JSON.parse(engine.decompose(r.text)) as { ok: boolean };
      expect(a.ok).toBe(true);
    }
  });
});

describe("the shield", () => {
  test("hides dotted names and the names of a rename, and gives them back", () => {
    const s = createShield("x");
    const hidden = s.apply("RENAME (`a b` -> `c.d`) (`t.csv`) JOIN `plain name`");
    expect(hidden).not.toContain("`a b`");
    expect(hidden).not.toContain("`t.csv`");
    expect(hidden).toContain("`plain name`");
    expect(s.restore(hidden)).toBe("RENAME (`a b` -> `c.d`) (`t.csv`) JOIN `plain name`");
  });

  test("the word it writes does not clash with the text", () => {
    const s = createShield("__fq0__ and __fqq");
    expect(s.apply("`a.b`")).not.toContain("__fq0__");
  });

  test("comments and strings are not read for names", () => {
    const s = createShield("");
    const t = "-- `a.b`\nSELECT x = '`c.d`' (r)";
    expect(s.apply(t)).toBe(t);
  });
});

describe("import of the printed text", () => {
  test("a rename with backticked names is a step with the quoted spec again", async () => {
    const steps = [
      input("people"),
      op("relix:rename", { spec: "(`User Id` -> user, Sex -> `the sex`)" }),
    ];
    const r = await roundTrip(steps, decompose);
    expect(r.actual).toEqual(r.expected);
    expect(JSON.stringify(r.imported)).toContain("`User Id` -> user");
  });

  test("a tab with a dot is imported as the tab", async () => {
    const steps = [input("people-100.csv"), op("relix:project", { columns: "Sex" })];
    const r = await roundTrip(steps, decompose);
    expect(r.actual).toEqual(r.expected);
    expect(JSON.stringify(r.imported)).toContain("people-100.csv");
  });

  test("the owner's recipe comes back as it went", async () => {
    const r = await roundTrip(OWNER, decompose);
    expect(r.actual).toEqual(r.expected);
    // the second pass is a fixed point
    const again = await roundTrip(r.imported, decompose);
    expect(again.text).toBe(r.text);
  });

  test("the spec is requoted only where the shapes of the engine are there", () => {
    expect(requoteRenameSpec("(User Id -> user)")).toBe("(`User Id` -> user)");
    expect(requoteRenameSpec("(a → b, c d -> e)")).toBe("(a -> b, `c d` -> e)");
    expect(requoteRenameSpec("E (a b, x)")).toBe("E (`a b`, x)");
    expect(requoteRenameSpec("(a -> b -> c)")).toBe("(a -> b -> c)");
    expect(requoteRenameSpec("NAME")).toBe("NAME");
  });
});

describe("the owner's recipe, baked", () => {
  const root = fileURLToPath(new URL("..", import.meta.url)).replace(/\/$/, "");
  const coreRoot = fileURLToPath(new URL("../../../packages/ops", import.meta.url));
  const manifest = JSON.parse(readFileSync(`${root}/manifest.json`, "utf8")) as PackManifest;
  const entry: WorkerPackEntry = {
    requires: [],
    vocabularies: ["relix"],
    kinds: ["relation", "relix-expr"],
    effects: [],
    conversions: manifest.conversions ?? [],
    load: () => import("../src/worker.js"),
  };
  const loader = createPackLoader({ core: createNodeProvider(coreRoot), packs: { relix: entry } });
  let baker: ReturnType<typeof createBakerCore>;
  let catalogue: ReturnType<typeof buildCatalogue>;
  beforeAll(async () => {
    baker = createBakerCore({ packLoader: loader });
    await baker.init({ packs: ["relix"] });
    const bundle = await loader.loadBundle("all", ["relix"]);
    catalogue = buildCatalogue(assembleRuntime(bundle), {
      onlyVocabs: ["relix"],
      warn: () => undefined,
    });
  }, 120_000);
  afterAll(async () => {
    await baker?.dispose();
  });

  const utf8 = (value: string) => ({ value, enc: "utf8" as const });
  const step = (s: Step) => ({
    kind: "op" as const,
    op: s["op"] as string,
    params: s["params"] as Record<string, never>,
  });

  /** The owner's steps as one vector: all but the last as setup, the last as the op, then run and JSON. */
  function vector(steps: Step[], tab: string, expectation: OpTestVector["expect"]): OpTestVector {
    const last = steps[steps.length - 1] as Step;
    return {
      name: "owner recipe",
      ref: "hand-computed",
      op: last["op"] as string,
      params: last["params"] as Record<string, never>,
      setup: steps.slice(0, -1).map(step),
      finish: [step(op("relix:run")), step(op("table:to-json", { indent: 0 }))],
      inputs: [{ name: tab, value: CSV, enc: "utf8" }],
      input: utf8(""),
      expect: expectation,
    } as OpTestVector;
  }

  async function bake(v: OpTestVector) {
    return runOpVectors({ baker, catalogue, files: { "owner.test.json": [v] } });
  }

  test("bakes to the columns and the order the recipe says", async () => {
    // the columns come out in the order of the projection, with the two renamed; the rows by last name, then first name
    const rows = [
      { user: 1, "Last Name": "Yu", "First Name": "Bob", gender: "Male" },
      { user: 2, "Last Name": "Yu", "First Name": "Cy", gender: "Male" },
      { user: 3, "Last Name": "Zed", "First Name": "Ann", gender: "Female" },
    ];
    const report = await bake(
      vector(OWNER, "people-100.csv", { value: JSON.stringify(rows), enc: "utf8" }),
    );
    expect(report.failures.map((f) => f.message)).toEqual([]);
    expect(report.passed).toBe(1);
  }, 60_000);

  // The vector runner reports what it found when it is told the wrong error: that text is what the user is shown.
  async function seen(steps: Step[]): Promise<string> {
    const report = await bake(vector(steps, "people-100.csv", { error: "E_PARAM_INVALID" }));
    return report.failures.map((f) => f.message).join("\n");
  }

  test("a column that is not there is named, with the step and the parameter that write it", async () => {
    const message = await seen([
      input("people-100.csv"),
      op("relix:project", { columns: "`User Id`,`Last Name`,`Frist Name`,Sex" }),
      op("relix:sort", { keys: "`Last Name`" }),
    ]);
    expect(message).toContain("attribute 'Frist Name' not found");
    expect(message).toContain("did you mean 'First Name'");
    expect(message).toContain('in the "columns" parameter of the relix:project step');
    expect(message).toContain('at "/steps/1"');
  }, 60_000);

  test("the owner's `sex` and `First name` are the columns `Sex` and `First Name`; a typo in the sort is found there", async () => {
    const typo = [...OWNER];
    typo[3] = op("relix:sort", { keys: "`Last Name`,`Frist name`, user" });
    const message = await seen(typo);
    expect(message).toContain("Frist name");
    expect(message).toContain('in the "keys" parameter of the relix:sort step');
    expect(message).not.toContain("'sex'");
  }, 60_000);
});
