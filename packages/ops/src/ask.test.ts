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
/* The vocabulary `ask` (UI.md section 5.7): programs that ask for values while they run. */
import { DEFAULT_LIMITS, isForgeError, nullValue } from "@forge/lang";
import type { Value } from "@forge/lang";
import { beforeAll, describe, expect, test } from "vitest";
import { acceptAnswer, parseAsk } from "./ask-fields.js";
import { provideAskHost } from "./ask-host.js";
import type { AskHost } from "./ask-host.js";
import { assembleRuntime } from "./bundle.js";
import { buildCatalogue } from "./catalogue.js";
import { loadBundleNode } from "./sources-node.js";
import type { VocabBundle } from "./types.js";

const problem = (f: () => unknown): string => {
  try {
    f();
  } catch (e) {
    if (isForgeError(e)) return `${e.code} ${e.message}`;
  }
  throw new Error("expected a refusal");
};

describe("the text of ask", () => {
  test("a heading, then names with types, constraints and defaults", () => {
    const form = parseAsk(
      'What\'s the loan? "Fixed" only. amount:num[0..] years:int[1..50]=30 kind:choice{a|"b c"}="b c"',
    );
    expect(form.heading).toBe('What\'s the loan? "Fixed" only.');
    expect(form.fields).toMatchObject([
      {
        name: "amount",
        type: "num",
        constraint: { min: 0 },
        required: true,
        index: 1,
        asked: true,
      },
      { name: "years", type: "int", default: 30, required: false, index: 2 },
      { name: "kind", type: "choice", options: ["a", "b c"], default: "b c" },
    ]);
    expect(parseAsk("a:int\n b:str").fields.map((f) => f.name)).toEqual(["a", "b"]);
    expect(parseAsk("a:int").heading).toBe("");
  });

  test("a text default needs no quotes when it is one word", () => {
    const text =
      'a:str=Ann b:str="x c:str=y" d:bytes=00ff e:str[1..9]=a\\b f:key{utf8|hex}=k g:charset=[]';
    expect(parseAsk(text).fields.map((f) => f.default)).toEqual([
      "Ann",
      "x c:str=y",
      "00ff",
      "a\\b",
      { value: "k", enc: "utf8" },
      "[]",
    ]);
  });

  test.each([
    ["", "needs the values"],
    ["How many?", "needs the values"],
    ["a:int b", "name and a type"],
    ["a:any", "name and a type"],
    ["a:list", "cannot ask for a list"],
    ["a:ext{nothing}", "pack may be off"],
    ["a:int=x", "cannot read"],
    ["a:int a:int", "cannot read"],
    ["a?:bool", "cannot be left blank"],
    ["a?:int=1", "has a default"],
    [Array.from({ length: 17 }, (_, i) => `a${i}:int`).join(" "), "16 values"],
    [`${"x".repeat(4001)} a:int`, "too long"],
  ])("%s is refused", (text, why) => {
    expect(problem(() => parseAsk(text))).toContain(why);
  });

  test("a question mark lets a value be left blank", () => {
    const { heading, fields } = parseAsk(
      'Trip, really? km:num litres?:num[0..] note:str="a b?:int"',
    );
    expect(heading).toBe("Trip, really?");
    expect(fields.map((f) => [f.name, f.required, f.optional])).toEqual([
      ["km", true, undefined],
      ["litres", false, true],
      ["note", false, undefined],
    ]);
    const litres = fields[1];
    if (litres === undefined) throw new Error("no field");
    expect(acceptAnswer(litres, { tag: "str", v: " " }, DEFAULT_LIMITS)).toEqual(nullValue());
    expect(problem(() => acceptAnswer(litres, { tag: "num", v: -1 }, DEFAULT_LIMITS))).toContain(
      "[0..]",
    );
  });

  test("an answer is converted and checked as a parameter is", () => {
    const [n, key] = parseAsk("n:num[0..] k:key{hex}").fields;
    if (n === undefined || key === undefined) throw new Error("no fields");
    expect(acceptAnswer(n, { tag: "int", v: 3 }, DEFAULT_LIMITS)).toEqual({ tag: "num", v: 3 });
    expect(problem(() => acceptAnswer(n, { tag: "num", v: -1 }, DEFAULT_LIMITS))).toContain(
      "[0..]",
    );
    const secret = acceptAnswer(key, { tag: "bytes", v: new Uint8Array(1) }, DEFAULT_LIMITS);
    expect(secret).toMatchObject({ secret: true });
  });
});

describe("in a run", () => {
  let bundle: VocabBundle;
  beforeAll(async () => {
    bundle = await loadBundleNode("all");
  });

  const run = async (source: string, host?: AskHost, limits = {}) => {
    const { signal } = new AbortController();
    if (host !== undefined) provideAskHost(signal, host);
    const r = await assembleRuntime(bundle).run(source, { signal, limits });
    return r.ok ? r.stack.map((v) => v.v) : `${r.error.code} ${r.error.message}`;
  };
  const answers = (...values: Value[]): AskHost => ({ ask: () => Promise.resolve(values) });

  test("the answers land in order, the last on top", async () => {
    const asked: string[] = [];
    const host: AskHost = {
      ask: ({ heading, fields }) => {
        asked.push(`${heading}|${fields.map((f) => f.name).join()}`);
        return Promise.resolve([
          { tag: "int", v: 7 },
          { tag: "str", v: "x" },
        ]);
      },
    };
    expect(await run('1 "Two things a:int b:str" ask:ask', host)).toEqual([1, 7, "x"]);
    expect(asked).toEqual(["Two things|a,b"]);
  });

  test("the time a person takes is not charged", async () => {
    const slow: AskHost = {
      ask: () => new Promise((r) => setTimeout(() => r([{ tag: "int", v: 1 }]), 300)),
    };
    expect(await run('"a:int" ask:ask', slow, { maxMillis: 100 })).toEqual([1]);
  });

  test("a value given beforehand is not asked for, and is checked", async () => {
    expect(await run('5 "a" ask:as "a:int b:int" ask:ask', answers({ tag: "int", v: 9 }))).toEqual([
      5, 9,
    ]);
    expect(await run('5 "a" ask:as "a:num" ask:ask "a:int" ask:ask')).toEqual([5, 5]);
    expect(await run('5 "a" ask:as "a:int[..3]" ask:ask')).toContain("violates");
  });

  test("a blank value is null, and a step leaves it out", async () => {
    expect(
      await run('"a:int b?:int" ask:ask null? swap', answers({ tag: "int", v: 1 }, nullValue())),
    ).toEqual([true, 1]);
    expect(await run('5 "a" ask:as "a:int b?:int" ask:ask null?')).toEqual([5, true]);
    expect(await run('6 "b" ask:as "b?:int" ask:ask')).toEqual([6]);
  });

  test("with nobody to ask it says so, and a message is passed over", async () => {
    expect(await run('"a:int b:int" ask:ask')).toContain("asks for a, b, and nobody can answer");
    expect(await run('"hello" ask:message 1')).toEqual([1]);
    expect(await run('"hello" ask:message 1', answers())).toEqual([1]);
  });

  describe("the catalogue", () => {
    const ops = (source: string) => {
      const warnings: string[] = [];
      const runtime = assembleRuntime(bundle, {
        units: [{ name: "user", source: `IN: user\nUSING: ask ;\n${source}` }],
      });
      const { ops: all } = buildCatalogue(runtime, {
        bundleVocabs: bundle.vocabs,
        warn: (m) => warnings.push(m),
      });
      const params = (name: string) =>
        all.find((o) => o.qname === `user:${name}`)?.params.map((p) => [p.name, "asked" in p]);
      return { params, warnings };
    };
    const word = (name: string, body: string, inputs = "any") =>
      `: ${name} ( ${inputs} -- any ) "d" doc "c" category ${body} ;\n`;

    test("a word has the fields that it and the words it uses ask for", () => {
      const { params, warnings } = ops(
        word("rate", '"rate:num=15" ask nip') +
          word("tip", '"Tip bill:num" ask nip rate', "any people:int=1") +
          word("plain", "") +
          word("given", '20.0 "bill" ask:as 1 tip', "any"),
      );
      expect(params("tip")).toEqual([
        ["people", false],
        ["bill", true],
        ["rate", true],
      ]);
      expect(params("plain")).toEqual([]);
      expect(params("given")).toEqual([["rate", true]]);
      expect(warnings).toEqual([]);
    });

    test("a word that cannot be a step is left out with the reason", () => {
      const { params, warnings } = ops(
        word("two", '"a:int" ask drop "a:str" ask drop') +
          word("same", '"n:int" ask drop', "any n:int=1") +
          word("bad", '"a:list" ask drop'),
      );
      for (const name of ["two", "same", "bad"]) expect(params(name)).toBeUndefined();
      expect(warnings.join("\n")).toContain("two different ways");
      expect(warnings.join("\n")).toContain("also one of its settings");
      expect(warnings.join("\n")).toContain("cannot ask for a list");
    });
  });
});
