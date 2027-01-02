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
import { beforeAll, describe, expect, it } from "vitest";
import type { Catalogue } from "@forge/ops";
import { createNodeProvider } from "@forge/ops/node";
import { createPackLoader } from "@forge/packs";
import type { WorkerPackEntry } from "@forge/packs";
import { createConsoleCore } from "../fl/console-core.js";
import type { ConsoleCore } from "../fl/console-core.js";
import type { WorkerMessage } from "../fl/protocol.js";
import { SUBJECTS, findItems, insertItem, itemOfOp, subjectsOf } from "./functions.js";
import type { MenuItem, Subject } from "./functions.js";

const at = (path: string): string => fileURLToPath(new URL(`../../../../${path}`, import.meta.url));
const IDS = [...new Set(["math", "qty", "symbolic", ...SUBJECTS.flatMap((s) => s.pack?.id ?? [])])];

function entry(id: string): WorkerPackEntry {
  const m = JSON.parse(readFileSync(at(`packs/${id}/manifest.json`), "utf8")) as {
    requires: { packs?: string[] };
    vocabularies: { name: string; internal?: boolean }[];
    kinds?: { name: string }[];
    capabilities: { effects: string[] };
  };
  return {
    requires: m.requires.packs ?? [],
    vocabularies: m.vocabularies.map((v) => v.name),
    internalVocabularies: m.vocabularies.filter((v) => v.internal).map((v) => v.name),
    kinds: (m.kinds ?? []).map((k) => k.name),
    effects: m.capabilities.effects,
    load: () => import(/* @vite-ignore */ at(`packs/${id}/src/worker.ts`)) as Promise<unknown>,
  };
}

let core: ConsoleCore;
let catalogue: Catalogue;
let vocabs: readonly string[];
let subjects: readonly Subject[];
let id = 0;

/** What the console worker answers to one message; a form is answered with its defaults, or 1 without one. */
async function send(message: object): Promise<WorkerMessage[]> {
  const out: WorkerMessage[] = [];
  const post = (m: WorkerMessage): void => {
    out.push(m);
    if (m.type !== "ask") return;
    const answers = Object.fromEntries(
      m.fields.map((f) => [f.name, { text: String(f.default ?? "1") }]),
    );
    void core.handle({ type: "answer", id: m.id, answers } as never, post);
  };
  await core.handle({ ...message, id: ++id } as never, post);
  return out;
}

/** The levels that a line leaves on an empty stack, or what is wrong with it. */
async function run(source: string): Promise<readonly string[] | string> {
  const [result] = (await send({ type: "run", source: `clear ${source}` })).filter(
    (m) => m.type === "result",
  );
  if (result === undefined) return "no result";
  return result.ok ? result.stack : (result.error?.message ?? "failed");
}

beforeAll(async () => {
  core = createConsoleCore({
    packLoader: createPackLoader({
      core: createNodeProvider(at("packages/ops")),
      packs: Object.fromEntries(IDS.map((pack) => [pack, entry(pack)])),
    }),
  });
  const out = await send({ type: "init", units: [], packs: IDS });
  const ready = out.find((m) => m.type === "ready");
  if (ready === undefined) throw new Error(JSON.stringify(out));
  ({ catalogue, vocabs } = ready);
  subjects = subjectsOf(catalogue, vocabs, IDS);
}, 60_000);

const named = (word: string, all = subjects): MenuItem => {
  const item = all.flatMap((s) => s.items).find((i) => i.word === word);
  if (item === undefined) throw new Error(`no ${word}`);
  return item;
};
const text = ({ insert: [before, after] }: MenuItem): string => `${before}|${after}`;

describe("the functions written down", () => {
  const written = SUBJECTS.flatMap((s) => (s.words ?? []).filter((w) => typeof w !== "string"));

  it("has an example that runs for each", { timeout: 60_000 }, async () => {
    const wrong: string[] = [];
    for (const [word, , , example] of written) {
      const got = await run(example);
      if (typeof got === "string") wrong.push(`${word}: ${example}: ${got}`);
    }
    expect(wrong).toEqual([]);
  });

  it("says what each takes", async () => {
    const wrong: string[] = [];
    for (const [word, , needs] of written) {
      if (/["{:]$|^\{/.test(word)) continue; // a literal or a definition
      const [shown] = await send({ type: "inspect", qname: word });
      if (shown?.type !== "inspect-result" || !shown.ok) {
        wrong.push(`${word}: unknown`);
        continue;
      }
      const inputs = /^effect: \( ?(.*?) ?-- /m.exec(shown.meta)?.[1]?.split(" ") ?? [];
      const n = inputs.filter((i) => i !== "" && i !== "..").length;
      if (n !== needs.length) wrong.push(`${word}: ${n} inputs, ${needs.length} needs`);
    }
    expect(wrong).toEqual([]);
  });

  it("names operations that exist", () => {
    const ops = new Set(catalogue.ops.map((o) => o.qname));
    const names = SUBJECTS.flatMap((s) => (s.words ?? []).filter((w) => typeof w === "string"));
    expect(names.filter((n) => !ops.has(n))).toEqual([]);
    const shown = SUBJECTS.flatMap((s) => s.vocabs ?? []);
    expect(shown.filter((v) => !catalogue.vocabs.includes(v))).toEqual([]);
  });
});

describe("operations of the catalogue", () => {
  it("writes out the defaults and leaves the cursor at the first blank", () => {
    expect(text(named("algebra:reveal"))).toBe('"|" "keep" algebra:reveal');
    expect(text(named("algebra:simplify"))).toBe("algebra:simplify|");
    expect(text(named("calculus:derivative"))).toBe('"x" 1 calculus:derivative|');
    expect(text(named("coords:haversine"))).toBe("6371.0 coords:haversine|");
    expect(text(named("finance:payment"))).toBe('"|" "" "0" "end" "" finance:payment');
  });

  it("says what each setting is", () => {
    const { needs, says, more } = named("algebra:reveal");
    expect(says).toBe("Show a letter that is hidden in stored variables.");
    expect(more).not.toBe("");
    expect(needs.map((n) => n.name)).toEqual(["input", "names", "others"]);
    expect(needs[2]?.note).toContain("keep, fill-in; filled in as keep");
  });

  it("writes calls that the operations accept", { timeout: 120_000 }, async () => {
    const wrong: string[] = [];
    for (const op of catalogue.ops) {
      const { insert } = itemOfOp(op);
      if (insert[1] !== "" || !["str", "bytes"].includes(op.input)) continue;
      if (/generate|bcrypt|scrypt|argon|prime|openssl|random/.test(op.qname)) continue; // slow
      const got = await run(`"1" ${insert[0]}`);
      if (
        typeof got === "string" &&
        /E_TYPE|E_UNDERFLOW|E_PARAM|E_SYNTAX|undefined word|expected \w+, got/.test(got)
      )
        wrong.push(`${insert[0]}: ${got}`);
    }
    expect(wrong).toEqual([]);
  });
});

describe("the subjects", () => {
  it("leaves no operation of a maths pack for the other subjects", () => {
    const own = new Set(SUBJECTS.map((s) => s.name));
    const others = subjects.filter((s) => !own.has(s.name)).flatMap((s) => s.items);
    const maths = new Set(IDS.flatMap((i) => entry(i).vocabularies));
    expect(others.map((i) => i.word).filter((w) => maths.has(w.split(":")[0] ?? ""))).toEqual([]);
  });

  it("holds every operation", () => {
    const shown = new Set(subjects.flatMap((s) => s.items).map((i) => i.word));
    expect(catalogue.ops.map((o) => o.qname).filter((q) => !shown.has(q))).toEqual([
      "fl:run",
      "var:recall",
    ]);
  });

  it("says which pack a subject needs, and leaves out the words of a pack that is off", () => {
    const off = subjectsOf({ ...catalogue, ops: [] }, ["core"], []);
    expect(off.find((s) => s.name === "Statistics")).toMatchObject({
      items: [],
      off: { id: "statistics" },
    });
    const powers = off.find((s) => s.name === "Powers and logarithms")?.items.map((i) => i.word);
    expect(powers).toContain("sqrt");
    expect(powers).not.toContain("math:root");
  });

  it("puts the words of the user first", () => {
    const op = {
      ...(catalogue.ops[0] as Catalogue["ops"][number]),
      qname: "user:tip",
      vocab: "user",
    };
    const [first] = subjectsOf({ ...catalogue, ops: [op] }, vocabs, IDS);
    expect(first).toMatchObject({ name: "My words", items: [{ word: "user:tip" }] });
  });
});

describe("finding and inserting", () => {
  it("finds by name first, then by what it does", () => {
    expect(findItems(subjects, "median")[0]?.word).toBe("statistics:median");
    expect(findItems(subjects, "square root").map((i) => i.word)).toContain("sqrt");
    expect(findItems(subjects, "DET")[0]?.word).toBe("matrix:det");
    expect(findItems(subjects, "zzzz")).toEqual([]);
  });

  it("puts an item at the cursor, apart from its neighbours", () => {
    const sin = named("sin");
    expect(insertItem("", 0, 0, sin)).toEqual({ line: "sin", cursor: 3 });
    expect(insertItem("30", 2, 2, sin)).toEqual({ line: "30 sin", cursor: 6 });
    expect(insertItem("30  2 *", 3, 3, sin)).toEqual({ line: "30 sin 2 *", cursor: 6 });
    expect(insertItem("a+b", 1, 2, sin)).toEqual({ line: "a sin b", cursor: 5 });
    expect(insertItem("5", 1, 1, named("sto"))).toEqual({ line: '5 "" sto', cursor: 3 });
  });

  it("does not put an item into a quoted text", () => {
    const sin = named("sin");
    expect(insertItem('"a b" 1', 2, 2, sin).line).toBe('"a b" sin 1');
    expect(insertItem('"a" "b"', 4, 4, sin).line).toBe('"a" sin "b"');
    expect(insertItem('"a\\"b" 2', 5, 5, sin).line).toBe('"a\\"b" sin 2');
    expect(insertItem('"open', 3, 3, sin).line).toBe('"open sin');
    expect(insertItem("{ 4 } [  ] map", 8, 8, sin).line).toBe("{ 4 } [ sin ] map");
  });

  it("puts the cursor in front when there is nothing to work on", () => {
    const at0 = (word: string) => insertItem("", 0, 0, named(word), true);
    expect(at0("sin")).toEqual({ line: " sin", cursor: 0 });
    expect(at0("map")).toEqual({ line: " [  ] map", cursor: 0 });
    expect(at0("statistics:mean")).toEqual({ line: '"" statistics:mean', cursor: 1 });
    // all that it takes has its place already
    expect(at0("rcl")).toEqual({ line: '"" rcl', cursor: 1 });
    expect(at0("while")).toEqual({ line: "[  ] [  ] while", cursor: 2 });
    expect(at0("pi")).toEqual({ line: "pi", cursor: 2 });
    expect(insertItem("30", 2, 2, named("sin"), true).line).toBe("30 sin");
  });
});
