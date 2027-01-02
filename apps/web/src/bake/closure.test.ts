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
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import type { Catalogue } from "@forge/ops";
import type { Recipe } from "@forge/recipe";
import { describe, expect, it } from "vitest";
import {
  conversionVocabs,
  flCallVocabs,
  grownRequest,
  isCovered,
  neededVocabs,
  tagVocabs,
} from "./closure.js";

const catalogue = JSON.parse(
  readFileSync(fileURLToPath(import.meta.resolve("@forge/ops/catalogue.json")), "utf8"),
) as Catalogue;

const recipe = (...ops: string[]): Recipe => ({
  forge: 1,
  steps: ops.map((op) => ({ kind: "op", op })),
});

describe("neededVocabs", () => {
  it("is the vocabularies of the pipeline, sorted, with the user unit's", () => {
    const r = recipe("text:upper", "hex:encode");
    expect(neededVocabs({ recipe: r, userSource: "", catalogue })).toEqual(["hex", "text"]);
    const source = "IN: user\n: f ( x:str -- str ) x 13 classical:rot ;\n";
    expect(neededVocabs({ recipe: r, userSource: source, catalogue })).toEqual([
      "classical",
      "hex",
      "text",
    ]);
    expect(neededVocabs({ recipe: r, userSource: source, catalogue, withoutSource: true })).toEqual(
      ["hex", "text"],
    );
  });

  it("never asks the loader for `user`, the vocabulary of the user unit", () => {
    const withUser = { ...catalogue, vocabs: [...catalogue.vocabs, "user"] };
    expect(
      neededVocabs({ recipe: recipe("user:tohex"), userSource: "", catalogue: withUser }),
    ).toEqual([]);
  });

  it("leaves out a vocabulary the catalogue does not know, once it is ready", () => {
    const r = recipe("nosuch:thing", "text:upper");
    expect(neededVocabs({ recipe: r, userSource: "", catalogue })).toEqual(["text"]);
    expect(neededVocabs({ recipe: r, userSource: "", catalogue: null })).toEqual([
      "nosuch",
      "text",
    ]);
  });

  it("is `all` for a catalogue-wide vocabulary with no packs, else every core vocabulary", () => {
    const r = recipe("magic:identify");
    expect(neededVocabs({ recipe: r, userSource: "", catalogue })).toBe("all");
    const packs = { vocabs: new Map([["relix", "relix"]]), enabled: ["relix"] };
    const wide = neededVocabs({ recipe: r, userSource: "", catalogue, packs });
    expect(wide).not.toBe("all");
    expect(wide).toEqual([...catalogue.vocabs]);
  });
});

describe("conversionVocabs", () => {
  const cat = {
    ...catalogue,
    conversions: [{ from: "table", to: "str", op: "relix:from" }],
  } as unknown as Catalogue;
  const packs = {
    vocabs: new Map([
      ["relix", "relix"],
      ["relixcsv", "relix"],
      ["media", "media"],
    ]),
    enabled: ["relix", "media"],
  };

  it("adds the conversion's vocabulary when the pipeline touches its pack", () => {
    expect([...conversionVocabs(cat, new Set(["relixcsv"]), packs)]).toEqual(["relix"]);
    expect([...conversionVocabs(cat, new Set(["media"]), packs)]).toEqual([]);
    expect([...conversionVocabs(cat, new Set(["text"]), packs)]).toEqual([]);
    expect([...conversionVocabs(cat, new Set(["relix"]), undefined)]).toEqual([]);
    expect([...conversionVocabs(null, new Set(["relix"]), packs)]).toEqual([]);
  });
});

describe("grow-only", () => {
  const loaded = { all: false, vocabs: new Set(["hex", "base64", "recipe"]) };

  it("covers what is loaded and grows by union", () => {
    expect(isCovered(["hex"], loaded)).toBe(true);
    expect(isCovered(["hex", "text"], loaded)).toBe(false);
    expect(isCovered("all", loaded)).toBe(false);
    expect(isCovered("all", { all: true, vocabs: new Set() })).toBe(true);
    expect(grownRequest(["text"], loaded)).toEqual(["base64", "hex", "recipe", "text"]);
    expect(grownRequest(["text"], null)).toEqual(["text"]);
    expect(grownRequest("all", loaded)).toBe("all");
  });
});

describe("fl calls in Relix parameters (RELIX.md section 7)", () => {
  const exprOp = (name: string, params: string[]) =>
    ({
      qname: `relix:${name}`,
      name,
      vocab: "relix",
      aliases: [],
      params: params.map((p) => ({ name: p, type: "ext", kind: "relix-expr" })),
    }) as unknown as Catalogue["ops"][number];
  const cat = {
    ...catalogue,
    vocabs: [...catalogue.vocabs, "relix", "my-vocab"],
    ops: [
      ...catalogue.ops,
      exprOp("project", ["columns"]),
      exprOp("select", ["cond"]),
      { ...exprOp("join", []), params: [{ name: "label", type: "str" }] } as never,
    ],
  } as Catalogue;
  const step = (op: string, params: Record<string, unknown>, extra: object = {}) => ({
    kind: "op",
    op,
    params,
    ...extra,
  });
  const rec = (...steps: unknown[]) => ({ forge: 1, steps }) as unknown as Recipe;

  it("adds the vocabularies the calls name, and nothing for text outside a relix-expr parameter", () => {
    const r = rec(
      step("relix:project", {
        columns: "fl.charset.decode(fl.base64.decode(payload, 'standard'), 'utf-8', TRUE) → status",
      }),
      step("relix:join", { label: "fl.hex.encode(x)" }),
    );
    expect([...flCallVocabs(r, cat)].sort()).toEqual(["base64", "charset"]);
    expect(neededVocabs({ recipe: r, userSource: "", catalogue: cat })).toEqual([
      "base64",
      "charset",
      "relix",
    ]);
  });
  it("finds calls in slot lanes, nested, and maps _ back to - through the catalogue", () => {
    const r = rec(
      step(
        "relix:join",
        {},
        { right: { steps: [step("relix:select", { cond: "fl.my_vocab.word(a) = 1" })] } },
      ),
    );
    expect([...flCallVocabs(r, cat)]).toEqual(["my-vocab"]);
  });
  it("leaves out a vocabulary the catalogue does not know, and does nothing without a catalogue", () => {
    const r = rec(step("relix:select", { cond: "fl.nosuch.word(a) = 1" }));
    expect(flCallVocabs(r, cat).size).toBe(0);
    expect(flCallVocabs(r, null).size).toBe(0);
  });
});

describe("tagged literals (PACKS.md section 4.4)", () => {
  // `sym` is the tag of a kind of the pack `symbolic`; the unit names no vocabulary, so only the tag finds the pack.
  const packs = {
    vocabs: new Map([
      ["symkit", "symbolic"],
      ["symalg", "symbolic"],
      ["relix", "relix"],
    ]),
    enabled: ["relix", "symbolic"],
    tags: new Map([["sym", "symbolic"]]),
  };
  const source = 'IN: user\n: f ( -- any ) sym"x^2" ;\n';

  it("adds the first vocabulary of the pack that owns a tag the source uses", () => {
    expect([...tagVocabs(source, packs)]).toEqual(["symalg"]);
    expect(
      neededVocabs({ recipe: recipe("text:upper"), userSource: source, catalogue, packs }),
    ).toEqual(["symalg", "text"]);
  });

  it("without the tag map the pack is not found, as before", () => {
    const { tags: _tags, ...plain } = packs;
    void _tags;
    expect(
      neededVocabs({ recipe: recipe("text:upper"), userSource: source, catalogue, packs: plain }),
    ).toEqual(["text"]);
  });

  it("adds nothing for a pack that is off, an unknown tag, or a unit that is dropped", () => {
    expect([...tagVocabs(source, { ...packs, enabled: ["relix"] })]).toEqual([]);
    expect([...tagVocabs('IN: user\n: f ( -- any ) zzz"1" ;\n', packs)]).toEqual([]);
    expect([...tagVocabs("", packs)]).toEqual([]);
    expect(
      neededVocabs({
        recipe: recipe("text:upper"),
        userSource: source,
        catalogue,
        packs,
        withoutSource: true,
      }),
    ).toEqual(["text"]);
  });

  it("does not need a vocabulary named: qualified words and the tag give both", () => {
    const both = 'IN: user\n: f ( -- any ) sym"x" 13 classical:rot ;\n';
    expect(
      neededVocabs({ recipe: recipe("hex:encode"), userSource: both, catalogue, packs }),
    ).toEqual(["classical", "hex", "symalg"]);
  });
});

describe("code in a step", () => {
  const recipe = (code: unknown) =>
    ({ forge: 1, steps: [{ kind: "op", op: "fl:run", params: { code } }] }) as never;
  const catalogue = { vocabs: ["case", "fl", "hex"], ops: [] } as never;
  const packs = { vocabs: new Map([["calc", "math"]]), enabled: [] };
  const needed = (code: unknown) =>
    neededVocabs({ recipe: recipe(code), userSource: "", catalogue, packs });

  it("loads the vocabularies that the code names, and those of the prompt", () => {
    expect(needed("upper")).toEqual(["ask", "fl", "label", "var"]);
    expect(needed('case:swap-case "hex:no" ask:ask')).toEqual([
      "ask",
      "case",
      "fl",
      "label",
      "var",
    ]);
  });

  it("leaves out a pack that is off, and loads everything for a name or a code it does not know", () => {
    expect(needed("calc:det")).toEqual(["ask", "fl", "label", "var"]);
    expect(needed("matrix:det")).toBe("all");
    expect(needed({ $reg: "x" })).toBe("all");
  });
});
