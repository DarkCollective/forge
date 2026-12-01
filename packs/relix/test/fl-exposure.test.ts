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
 * Work package R9a: the exposure rules (RELIX.md section 6.3), the names (section 6.2) and the report of what is excluded.
 *
 *  - The rules are tested on synthetic catalogue ops, one rule at a time.
 *  - The real catalogue (core and the relix pack) gives `gen/fl-exposure.json`, the report, and
 *    `src/fl-bridge/names.generated.ts`, the names completion offers. Both are generated here: this test regenerates them
 *    and fails when a committed file differs. To write them: `RELIX_UPDATE_FL=1 npx vitest run test/fl-exposure.test.ts`
 *    from `packs/relix`.
 */
import { readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { createPackLoader } from "@forge/packs";
import type { PackManifest, WorkerPackEntry } from "@forge/packs";
import { assembleRuntime, buildCatalogue } from "@forge/ops";
import type { Catalogue, CatalogueOp } from "@forge/ops";
import { createNodeProvider } from "@forge/ops/node";
import prettier from "prettier";
import { beforeAll, describe, expect, test } from "vitest";
import {
  computeExposure,
  exposedNames,
  flName,
  opOfName,
  reportJson,
  shimSpec,
} from "../src/fl-bridge/exposure.js";
import { FL_FUNCTION_NAMES } from "../src/fl-bridge/names.generated.js";
import type { ExposureReport } from "../src/fl-bridge/exposure.js";
import { createExprHelper } from "../src/page.js";

const root = fileURLToPath(new URL("..", import.meta.url)).replace(/\/$/, "");
const coreRoot = fileURLToPath(new URL("../../../packages/ops", import.meta.url));
const manifest = JSON.parse(readFileSync(`${root}/manifest.json`, "utf8")) as PackManifest;
const REPORT = `${root}/gen/fl-exposure.json`;
const NAMES = `${root}/src/fl-bridge/names.generated.ts`;

function op(over: Partial<CatalogueOp> & { qname: string }): CatalogueOp {
  const [vocab = "v", name = "w"] = over.qname.split(":");
  return {
    name,
    vocab,
    category: null,
    doc: null,
    aliases: [],
    seeAlso: [],
    input: "bytes",
    output: "bytes",
    effect: "( bytes -- bytes )",
    params: [],
    effects: [],
    version: "1",
    hash: "0".repeat(64),
    needsHardKill: false,
    ...over,
  } as CatalogueOp;
}

const param = (name: string, type: string, required = true, extra: object = {}) => ({
  name,
  index: 1,
  type,
  required,
  ...extra,
});

describe("section 6.2: the names", () => {
  test("fl.<vocab>.<word>, lower case, hyphens as underscores", () => {
    expect(flName("base64", "decode")).toBe("fl.base64.decode");
    expect(flName("hex", "encode")).toBe("fl.hex.encode");
    expect(flName("url", "decode")).toBe("fl.url.decode");
    expect(flName("asn1-dump", "to-text")).toBe("fl.asn1_dump.to_text");
    expect(flName("user", "tidy")).toBe("fl.user.tidy");
    expect(flName("Base64", "Decode")).toBe("fl.base64.decode");
  });

  test("a character outside [A-Za-z0-9_-] is not a name", () => {
    expect(flName("v", "to>num")).toBeNull();
    expect(flName("v", "ok?")).toBeNull();
    expect(flName("v w", "x")).toBeNull();
    expect(flName("v", "")).toBeNull();
  });

  test("two ops with one name make the generating build fail", () => {
    const a = op({ qname: "a-b:c" });
    const b = op({ qname: "a_b:c" });
    expect(() => computeExposure([a, b], "t")).toThrow(/both called fl\.a_b\.c/);
    const c = op({ qname: "a:b-c" });
    const d = op({ qname: "a:B_c" });
    expect(() => computeExposure([c, d], "t")).toThrow(/both called fl\.a\.b_c/);
  });

  test("a colliding op that is excluded anyway does not fail the build", () => {
    const a = op({ qname: "a-b:c" });
    const b = op({ qname: "a_b:c", effects: ["+random"] });
    expect(computeExposure([a, b], "t").counts).toMatchObject({ exposed: 1, excluded: 1 });
  });
});

describe("section 6.3: the rules", () => {
  const reasons = (o: CatalogueOp, symbolic = false) =>
    computeExposure([o], "t", { symbolic }).excluded[0]?.reasons.map((r) => r.code) ?? [];
  const exposed = (o: CatalogueOp, symbolic = false) =>
    computeExposure([o], "t", { symbolic }).exposed[0];

  test("rule 2: the data input is bytes, str, int, num or bool", () => {
    for (const input of ["bytes", "str", "int", "num", "bool"] as const)
      expect(exposed(op({ qname: "v:w", input }))?.name).toBe("fl.v.w");
    for (const input of ["any", "list", "record", "quot", "file", "number", "key"] as const)
      expect(reasons(op({ qname: "v:w", input }))).toEqual(["input-type"]);
    expect(reasons(op({ qname: "v:w", input: "ext", inputKind: "table" }))).toEqual(["input-type"]);
    expect(reasons(op({ qname: "v:w", input: "ext", inputKind: "relation" }))).toEqual([
      "input-type",
    ]);
  });

  test("rule 2: ext{rat} only with the symbolic pack", () => {
    const o = op({ qname: "v:w", input: "ext", inputKind: "rat", output: "str" });
    expect(reasons(o)).toEqual(["input-needs-symbolic"]);
    const f = exposed(o, true);
    expect(f?.params[0]).toMatchObject({ fl: "ext", kind: "rat", engine: "NUMBER" });
  });

  test("rule 3: str int num number bool choice toggle regex charset are parameters", () => {
    for (const type of [
      "str",
      "int",
      "num",
      "number",
      "bool",
      "choice",
      "toggle",
      "regex",
      "charset",
    ])
      expect(exposed(op({ qname: "v:w", params: [param("p", type)] as never }))).toBeDefined();
  });

  test("rule 3: a key parameter is never exposed, and says why", () => {
    const o = op({ qname: "aes:encrypt", params: [param("key", "key")] as never });
    const r = computeExposure([o], "t");
    expect(r.excluded[0]?.reasons[0]?.code).toBe("param-key");
    expect(r.excluded[0]?.reasons[0]?.detail).toContain("share links");
  });

  test("rule 3: any other parameter type is excluded", () => {
    for (const type of ["bytes", "list", "record", "quot", "any", "file", "ext"])
      expect(reasons(op({ qname: "v:w", params: [param("p", type)] as never }))).toEqual([
        "param-type",
      ]);
  });

  test("rule 4: the output is bytes str int num bool list record or ext{table}", () => {
    for (const output of ["bytes", "str", "int", "num", "bool", "list", "record"] as const)
      expect(exposed(op({ qname: "v:w", output }))).toBeDefined();
    const t = exposed(op({ qname: "v:w", output: "ext", outputKind: "table" }));
    expect(t).toMatchObject({ tableValued: true, returns: "ANY" });
    for (const output of ["any", "quot", "file", "number", "key"] as const)
      expect(reasons(op({ qname: "v:w", output }))).toEqual(["output-type"]);
    expect(reasons(op({ qname: "v:w", output: "ext", outputKind: "relation" }))).toEqual([
      "output-type",
    ]);
    expect(reasons(op({ qname: "v:w", output: "ext", outputKind: "rat" }))).toEqual([
      "output-type",
    ]);
    expect(exposed(op({ qname: "v:w", output: "ext", outputKind: "rat" }), true)?.returns).toBe(
      "NUMBER",
    );
  });

  test("rule 5: +random and +time exclude, +async does not", () => {
    expect(reasons(op({ qname: "v:w", effects: ["+random"] }))).toEqual(["effect-random"]);
    expect(reasons(op({ qname: "v:w", effects: ["+time"] }))).toEqual(["effect-time"]);
    expect(reasons(op({ qname: "v:w", effects: ["+random", "+time"] }))).toEqual([
      "effect-random",
      "effect-time",
    ]);
    expect(exposed(op({ qname: "v:w", effects: ["+async"] }))).toBeDefined();
  });

  test("every reason that applies is listed, in a stable order", () => {
    const o = op({
      qname: "v:to>x",
      input: "list",
      output: "quot",
      effects: ["+time"],
      params: [param("k", "key")] as never,
    });
    expect(reasons(o)).toEqual(["name", "input-type", "param-key", "output-type", "effect-time"]);
  });

  test("the function: parameters in order, arity, types, shim spec and doc key", () => {
    const o = op({
      qname: "hex:encode",
      input: "bytes",
      output: "str",
      params: [
        param("delimiter", "choice", false, { options: ["none", "colon"] }),
        param("case", "choice", false, { options: ["lower", "upper"] }),
        param("width", "int", true),
        param("blob", "toggle", false, {
          options: ["hex", "utf8"],
          default: { value: "", enc: "utf8" },
        }),
      ] as never,
      needsHardKill: true,
    });
    const f = exposed(o);
    expect(f).toMatchObject({
      name: "fl.hex.encode",
      qname: "hex:encode",
      total: 5,
      required: 4, // the last required parameter is the third: arguments up to it must be given
      returns: "STRING",
      tableValued: false,
      category: "fl",
      properties: ["PURE", "DETERMINISTIC"],
      docKey: "fl/hex/encode",
      needsHardKill: true,
    });
    expect(f?.params.map((p) => [p.name, p.engine])).toEqual([
      ["data", "ANY"],
      ["delimiter", "STRING"],
      ["case", "STRING"],
      ["width", "NUMBER"],
      ["blob", "STRING"],
    ]);
    expect(f?.params[1]?.options).toEqual(["none", "colon"]);
    expect(f?.params[4]?.enc).toBe("utf8");
    expect(shimSpec(f as never)).toEqual({
      name: "fl.hex.encode",
      args: ["ANY", "STRING", "STRING", "NUMBER", "STRING"],
      returns: "STRING",
    });
  });

  test("result types: str STRING, int num NUMBER, bool BOOLEAN, the rest ANY", () => {
    const r = (output: CatalogueOp["output"]) => exposed(op({ qname: "v:w", output }))?.returns;
    expect([r("str"), r("int"), r("num"), r("bool"), r("bytes"), r("list"), r("record")]).toEqual([
      "STRING",
      "NUMBER",
      "NUMBER",
      "BOOLEAN",
      "ANY",
      "ANY",
      "ANY",
    ]);
  });
});

describe("the real catalogue", () => {
  let catalogue: Catalogue;
  let report: ExposureReport;
  beforeAll(async () => {
    const entry: WorkerPackEntry = {
      requires: [],
      vocabularies: ["relix"],
      kinds: ["relation", "relix-expr"],
      effects: [],
      conversions: manifest.conversions ?? [],
      load: () => import("../src/worker.js"),
    };
    const loader = createPackLoader({
      core: createNodeProvider(coreRoot),
      packs: { relix: entry },
    });
    const bundle = await loader.loadBundle("all", ["relix"]);
    catalogue = buildCatalogue(assembleRuntime(bundle), { warn: () => undefined });
    report = computeExposure(catalogue.ops, catalogue.version);
  }, 120_000);

  const prettierText = async (file: string, text: string, parser: string) => {
    const config = (await prettier.resolveConfig(file)) ?? {};
    return prettier.format(text, { ...config, parser });
  };

  test("the committed report is what the generator writes now", async () => {
    const text = await prettierText(
      REPORT,
      `${JSON.stringify(reportJson(report), null, 2)}\n`,
      "json",
    );
    if (process.env["RELIX_UPDATE_FL"] === "1") writeFileSync(REPORT, text);
    expect(readFileSync(REPORT, "utf8") === text, "gen/fl-exposure.json is stale").toBe(true);
  });

  test("the committed name list is what the generator writes now", async () => {
    const head = readFileSync(`${root}/src/fl-bridge/exposure.ts`, "utf8").split("*/")[0] + "*/";
    const source = `${head}

/*
 * The names of the \`fl\` functions the core catalogue and the relix pack expose, for completion until a page supplies the
 * list of its own runtime (\`HelperContext.flFunctions\`). GENERATED by test/fl-exposure.test.ts from the exposure report
 * (gen/fl-exposure.json). Do not edit.
 */
export const FL_FUNCTION_NAMES: readonly string[] = ${JSON.stringify(exposedNames(report))};
`;
    const text = await prettierText(NAMES, source, "typescript");
    if (process.env["RELIX_UPDATE_FL"] === "1") writeFileSync(NAMES, text);
    expect(readFileSync(NAMES, "utf8") === text, "names.generated.ts is stale").toBe(true);
    expect(FL_FUNCTION_NAMES).toEqual(exposedNames(report));
  });

  test("every op is exposed or excluded with a reason, exactly once", () => {
    const seen = new Set<string>();
    for (const f of report.exposed) seen.add(f.qname);
    for (const e of report.excluded) {
      expect(e.reasons.length, e.qname).toBeGreaterThan(0);
      for (const r of e.reasons) expect(r.detail.length, e.qname).toBeGreaterThan(0);
      expect(seen.has(e.qname), e.qname).toBe(false);
      seen.add(e.qname);
    }
    expect(seen.size).toBe(catalogue.ops.length);
    expect(report.counts.exposed + report.counts.excluded).toBe(catalogue.ops.length);
    expect(report.catalogueVersion).toBe(catalogue.version);
  });

  test("the counts add up by reason", () => {
    const by: Record<string, number> = {};
    for (const e of report.excluded) for (const r of e.reasons) by[r.code] = (by[r.code] ?? 0) + 1;
    expect(report.counts.byReason).toEqual(by);
  });

  test("rule by rule, against the catalogue itself", () => {
    const byName = new Map(catalogue.ops.map((o) => [o.qname, o]));
    for (const f of report.exposed) {
      const o = byName.get(f.qname) as CatalogueOp;
      expect(
        o.effects.filter((e) => e !== "+async"),
        f.qname,
      ).toEqual([]);
      expect(
        o.params.some((p) => p.type === "key"),
        f.qname,
      ).toBe(false);
      expect(["bytes", "str", "int", "num", "bool"]).toContain(o.input);
      expect(f.name).toBe(flName(o.vocab, o.name));
      expect(f.name).toMatch(/^fl\.[a-z0-9_]+\.[a-z0-9_]+$/);
    }
    for (const e of report.excluded) {
      const o = byName.get(e.qname) as CatalogueOp;
      const hasKey = o.params.some((p) => p.type === "key");
      expect(
        e.reasons.some((r) => r.code === "param-key"),
        e.qname,
      ).toBe(hasKey);
      const random = o.effects.includes("+random");
      expect(
        e.reasons.some((r) => r.code === "effect-random"),
        e.qname,
      ).toBe(random);
    }
  });

  test("a relix: operator is not exposed: its input is a relation or a source", () => {
    const e = report.excluded.find((x) => x.qname === "relix:select");
    expect(e?.reasons.map((r) => r.code)).toContain("input-type");
    expect(report.exposed.some((f) => f.vocab === "relix")).toBe(false);
  });

  test("names are unique and reversible by the catalogue", () => {
    expect(new Set(exposedNames(report)).size).toBe(report.exposed.length);
    for (const f of report.exposed) {
      expect(opOfName(report, f.name)?.qname).toBe(f.qname);
      expect(opOfName(report, f.name.toUpperCase())?.qname).toBe(f.qname);
    }
    expect(opOfName(report, "fl.nope.nope")).toBeNull();
  });

  test("the examples of section 6.2", () => {
    const names = new Set(exposedNames(report));
    for (const n of ["fl.base64.decode", "fl.hex.encode", "fl.url.decode"])
      expect(names.has(n), n).toBe(true);
    // aes-kw:unwrap has a key parameter.
    expect(report.excluded.find((e) => e.qname === "aes-kw:unwrap")?.reasons[0]?.code).toBe(
      "param-key",
    );
    const hex = report.exposed.find((f) => f.name === "fl.hex.encode");
    expect(hex?.params.map((p) => p.name)).toEqual(expect.arrayContaining(["delimiter", "case"]));
  });

  test("completion offers the names when the page supplies none, and the page's own when it does", () => {
    const helper = createExprHelper();
    const ctx = { op: "relix:select", param: "cond" };
    const labels = (items: readonly { label: string }[] | null | undefined) =>
      (items ?? []).map((i) => i.label);
    expect(labels(helper.complete?.("fl.base64.d", 11, ctx))).toContain("fl.base64.decode()");
    const own = helper.complete?.("fl.base64.d", 11, { ...ctx, flFunctions: ["fl.base64.dummy"] });
    expect(labels(own)).toEqual(["fl.base64.dummy()"]);
  });
});
