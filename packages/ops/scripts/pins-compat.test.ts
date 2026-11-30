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
 * `pins-compat.ts` on two fixture catalogues (the previous release and the current one) with their vector files:
 * one op for each way the rule of RECIPES-1.2.md section 9.2 can go.
 */
import { describe, expect, it } from "vitest";
import type { CatalogueOp, VectorFile } from "../dist/types.js";
import {
  canonicalJson,
  computePinsCompat,
  renderPinsCompat,
  summarise,
  type PinsCompatInput,
} from "./pins-compat.js";

const h = (c: string): string => c.repeat(64);

function op(
  qname: string,
  hash: string,
  extra: { effect?: string; previousHashes?: string[]; aliases?: string[] } = {},
): CatalogueOp {
  const [vocab = "", name = ""] = qname.split(":");
  return {
    qname,
    name,
    vocab,
    category: "test",
    doc: "",
    aliases: extra.aliases ?? [],
    seeAlso: [],
    input: "bytes",
    output: "bytes",
    effect: extra.effect ?? "( in:bytes -- out:bytes )",
    params: [],
    effects: [],
    version: "1",
    hash,
    ...(extra.previousHashes === undefined ? {} : { previousHashes: extra.previousHashes }),
    needsHardKill: false,
  } as unknown as CatalogueOp;
}

const vec = (opName: string, input: string, expect_: string, order = false): unknown =>
  order
    ? { expect: { value: expect_ }, input: { value: input }, op: opName, name: input }
    : { name: input, op: opName, input: { value: input }, expect: { value: expect_ } };

// the previous release
const previous: PinsCompatInput["previous"] = {
  ops: [
    op("a:same", h("1")), // hash unchanged
    op("a:spelled", h("2")), // hash changed, vectors identical
    op("a:reordered", h("3")), // vectors identical but the keys are written in another order
    op("a:aliased", h("4"), { aliases: ["a:old-name"] }), // vectors name the alias
    op("a:vectors", h("5")), // a vector changed
    op("a:added", h("6")), // a vector was added
    op("a:header", h("7")), // the effect text changed
    op("a:bare", h("8")), // no vectors at all
    op("a:fails", h("9")), // vectors identical but one fails now
    op("a:chain", h("a"), { previousHashes: [h("b"), h("c")] }), // already has previous hashes
    op("a:full", h("d"), { previousHashes: [h("e"), h("f"), h("1"), h("2")] }), // at the cap
    op("a:kept", h("3"), { previousHashes: [h("4")] }), // hash unchanged, keeps its list
    op("a:changed-kept", h("5"), { previousHashes: [h("6")] }), // vectors changed: loses its list
    op("a:gone", h("7")), // not in the current release
  ],
};

const current: PinsCompatInput["current"] = {
  ops: [
    op("a:same", h("1")),
    op("a:spelled", h("a1")),
    op("a:reordered", h("a2")),
    op("a:aliased", h("a3"), { aliases: ["a:old-name"] }),
    op("a:vectors", h("a4")),
    op("a:added", h("a5")),
    op("a:header", h("a6"), { effect: "( in:bytes n:int -- out:bytes )" }),
    op("a:bare", h("a7")),
    op("a:fails", h("a8")),
    op("a:chain", h("a9")),
    op("a:full", h("b1")),
    op("a:kept", h("3"), { previousHashes: [h("4")] }),
    op("a:changed-kept", h("b2")),
    op("a:new", h("b3")), // not in the previous release
  ],
};

const previousVectors: VectorFile[] = [
  {
    vocab: "a",
    vectors: [
      vec("a:same", "x", "x"),
      vec("a:spelled", "x", "y"),
      vec("a:spelled", "p", "q"),
      vec("a:reordered", "x", "y"),
      vec("a:old-name", "x", "y"),
      vec("a:vectors", "x", "y"),
      vec("a:added", "x", "y"),
      vec("a:header", "x", "y"),
      vec("a:fails", "x", "y"),
      vec("a:chain", "x", "y"),
      vec("a:full", "x", "y"),
      vec("a:kept", "x", "y"),
      vec("a:changed-kept", "x", "y"),
      vec("a:gone", "x", "y"),
    ],
  },
];

const currentVectors: VectorFile[] = [
  {
    vocab: "a",
    vectors: [
      vec("a:same", "x", "x"),
      vec("a:spelled", "x", "y"),
      vec("a:spelled", "p", "q"),
      vec("a:reordered", "x", "y", true),
      vec("a:old-name", "x", "y"), // the vector names the alias in both trees
      vec("a:vectors", "x", "CHANGED"),
      vec("a:added", "x", "y"),
      vec("a:added", "extra", "y"),
      vec("a:header", "x", "y"),
      vec("a:fails", "x", "y"),
      vec("a:chain", "x", "y"),
      vec("a:full", "x", "y"),
      vec("a:kept", "x", "y"),
      vec("a:changed-kept", "x", "CHANGED"),
      vec("a:new", "x", "y"),
    ],
  },
];

const input: PinsCompatInput = {
  previous,
  current,
  previousVectors,
  currentVectors,
  vectorsPass: (qname) => qname !== "a:fails",
};

describe("pins:compat on two fixture catalogues", () => {
  const result = computePinsCompat(input);

  it("records the old hash of an op whose vectors and effect are unchanged", () => {
    expect(result.compat["a:spelled"]).toEqual([h("2")]);
    // the same vectors with their keys in another order are the same JSON entries
    expect(result.compat["a:reordered"]).toEqual([h("3")]);
    // a vector written under an alias of the op counts for the op
    expect(result.compat["a:aliased"]).toEqual([h("4")]);
  });

  it("puts the old hash first and keeps the op's own earlier previous hashes", () => {
    expect(result.compat["a:chain"]).toEqual([h("a"), h("b"), h("c")]);
  });

  it("caps the list at four, newest first, dropping the oldest", () => {
    expect(result.compat["a:full"]).toEqual([h("d"), h("e"), h("f"), h("1")]);
  });

  it("carries an unchanged op's list over as it is", () => {
    expect(result.compat["a:kept"]).toEqual([h("4")]);
    expect(result.compat["a:same"]).toBeUndefined();
  });

  it("gives nothing to an op whose vectors, effect or vector results changed, or that has no vectors", () => {
    for (const q of ["a:vectors", "a:added", "a:header", "a:bare", "a:fails", "a:changed-kept"]) {
      expect(result.compat[q]).toBeUndefined();
    }
    expect([...result.withheld]).toEqual([
      ["a:vectors", "vectors-changed"],
      ["a:added", "vectors-changed"],
      ["a:header", "effect-changed"],
      ["a:bare", "no-vectors"],
      ["a:fails", "vectors-fail"],
      ["a:changed-kept", "vectors-changed"],
    ]);
  });

  it("ignores an op that is new and an op that is gone", () => {
    expect(result.compat["a:new"]).toBeUndefined();
    expect(result.compat["a:gone"]).toBeUndefined();
  });

  it("counts the ops that changed their hash", () => {
    // spelled, reordered, aliased, vectors, added, header, bare, fails, chain, full, changed-kept
    expect(result.changed).toBe(11);
  });

  it("never lists the current hash", () => {
    const same: PinsCompatInput = {
      ...input,
      previous: { ops: [op("a:spelled", h("2"), { previousHashes: [h("a1")] })] },
      current: { ops: [op("a:spelled", h("a1"))] },
    };
    expect(computePinsCompat(same).compat["a:spelled"]).toEqual([h("2")]);
  });

  it("renders the file: keys sorted, two-space indent, trailing newline", () => {
    expect(renderPinsCompat(result.compat)).toBe(
      `${JSON.stringify(
        {
          "a:aliased": [h("4")],
          "a:chain": [h("a"), h("b"), h("c")],
          "a:full": [h("d"), h("e"), h("f"), h("1")],
          "a:kept": [h("4")],
          "a:reordered": [h("3")],
          "a:spelled": [h("2")],
        },
        null,
        2,
      )}\n`,
    );
    expect(renderPinsCompat({})).toBe("{}\n");
  });

  it("is deterministic: the same input gives the same text", () => {
    expect(renderPinsCompat(computePinsCompat(input).compat)).toBe(renderPinsCompat(result.compat));
  });

  it("summarises on one line", () => {
    expect(summarise(result)).toBe(
      "pins:compat: 11 ops changed their hash; 6 ops list previous hashes; withheld: effect-changed 1, no-vectors 1, vectors-changed 3, vectors-fail 1\n",
    );
    expect(summarise(computePinsCompat({ ...input, current: previous }))).toBe(
      "pins:compat: 0 ops changed their hash; 4 ops list previous hashes\n",
    );
  });

  it("canonicalJson sorts keys at every depth", () => {
    expect(canonicalJson({ b: [{ d: 1, c: null }], a: "x" })).toBe(
      '{"a":"x","b":[{"c":null,"d":1}]}',
    );
  });
});
