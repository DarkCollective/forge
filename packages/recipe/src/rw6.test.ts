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
// Share links with named tabs, pack ops and the pack helpers (RECIPES-1.2.md sections 8 and 11): the cases
// CR226 to CR228 and CR239 to CR241.
import { describe, expect, test } from "vitest";
import { combined, seed, slotCatalogue } from "../test/helpers.js";
import { validateRecipe as validateV11 } from "../test/validate-v11.js";
import { deflateRaw, inflateRaw } from "./deflate.js";
import { base64UrlDecode, base64UrlEncode, utf8Encode } from "./encoding.js";
import {
  SHARE_LIMITS,
  decodeShare,
  encodeShare,
  inputNames,
  opVocabs,
  packsUsed,
  validateRecipe,
} from "./index.js";
import type { PackIndex, Recipe } from "./index.js";

const RELIX_OFF: PackIndex = { vocabs: new Map([["relix", "relix"]]), enabled: new Set() };
const RELIX_ON: PackIndex = { vocabs: new Map([["relix", "relix"]]), enabled: new Set(["relix"]) };

const PACK_RECIPE = {
  forge: 1,
  steps: [
    { kind: "op", op: "relix:select", params: { cond: "a = 1" } },
    { kind: "op", op: "nosuch:thing" },
  ],
} as unknown as Recipe;

const JOIN_RECIPE = {
  forge: 1,
  steps: [
    { kind: "op", op: "relix:input", params: { tab: "orders.csv" } },
    { kind: "op", op: "relix:input", params: { tab: "customers.csv" } },
    { kind: "op", op: "relix:input", params: { tab: "orders.csv" } },
  ],
} as unknown as Recipe;

const GATE = {
  forge: 1,
  steps: [{ kind: "op", op: "classical:rot", params: { amount: 13 } }],
} as unknown as Recipe;

const text = (s: string) => new TextEncoder().encode(s);
const stored = (bytes: Uint8Array) => `0${base64UrlEncode(bytes)}`;
const packedBytes = async (bytes: Uint8Array) => `1${base64UrlEncode(await deflateRaw(bytes))}`;

/** A tab bundle of RECIPES-1.2.md section 11.2, written by hand so that the tests do not trust the encoder. */
function bundle(entries: readonly (readonly [string | Uint8Array, Uint8Array])[]): Uint8Array {
  const parts: number[] = [];
  for (const [name, data] of entries) {
    const n = typeof name === "string" ? utf8Encode(name) : name;
    parts.push((n.length >> 8) & 255, n.length & 255, ...n);
    parts.push(
      (data.length >>> 24) & 255,
      (data.length >>> 16) & 255,
      (data.length >>> 8) & 255,
      data.length & 255,
      ...data,
    );
  }
  return Uint8Array.from(parts);
}

const recipeKey = (r: Recipe) => `r=${stored(utf8Encode(JSON.stringify(r)))}`;
const link = (extra: string, r: Recipe = GATE) =>
  `v=1&${recipeKey(r)}&i=${stored(text("x"))}${extra}`;

function pairsOf(fragment: string): Map<string, string> {
  return new Map(fragment.split("&").map((p) => p.split("=") as [string, string]));
}

describe("CR226: pack-not-enabled", () => {
  test("a pack op with its pack off, with and without packs", () => {
    const withIndex = validateRecipe(PACK_RECIPE, seed, { packs: RELIX_OFF });
    expect(withIndex.ok).toBe(false);
    expect(withIndex.issues.map((i) => [i.code, i.severity, i.path])).toEqual([
      ["pack-not-enabled", "error", "/steps/0/op"],
      ["unknown-op", "error", "/steps/1/op"],
    ]);
    expect(withIndex.issues[0]?.detail).toEqual({
      op: "relix:select",
      vocab: "relix",
      pack: "relix",
    });
    const without = validateRecipe(PACK_RECIPE, seed);
    expect(without.issues.map((i) => [i.code, i.path])).toEqual([
      ["unknown-op", "/steps/0/op"],
      ["unknown-op", "/steps/1/op"],
    ]);
  });

  test("no parameter checks run on the step, and an op in the catalogue is checked as usual", () => {
    const bad = {
      forge: 1,
      steps: [{ kind: "op", op: "relix:select", params: { nonsense: 1 } }],
    } as unknown as Recipe;
    expect(validateRecipe(bad, seed, { packs: RELIX_OFF }).issues.map((i) => i.code)).toEqual([
      "pack-not-enabled",
    ]);
    // the pack is on and the op is in the catalogue: the ordinary checks run
    expect(
      validateRecipe(bad, slotCatalogue, { packs: RELIX_ON }).issues.map((i) => i.code),
    ).toEqual(["unknown-param", "missing-param"]);
    // a pack that is on but whose op is not in the catalogue stays unknown-op
    expect(validateRecipe(bad, seed, { packs: RELIX_ON }).issues.map((i) => i.code)).toEqual([
      "unknown-op",
    ]);
    // an unknown vocabulary is unknown-op
    const typo = { forge: 1, steps: [{ kind: "op", op: "relx:select" }] } as unknown as Recipe;
    expect(validateRecipe(typo, seed, { packs: RELIX_OFF }).issues[0]?.code).toBe("unknown-op");
  });

  test("the test of an if is checked too", () => {
    const r = {
      forge: 1,
      steps: [{ kind: "if", test: { kind: "op", op: "relix:ok" }, then: [] }],
    } as unknown as Recipe;
    const issue = validateRecipe(r, seed, { packs: RELIX_OFF }).issues[0];
    expect([issue?.code, issue?.path]).toEqual(["pack-not-enabled", "/steps/0/test/op"]);
  });
});

describe("CR227: a pack op with its pack on", () => {
  const pinned = (hash: string) =>
    ({
      forge: 1,
      steps: [{ kind: "op", op: "relix:select", params: { cond: "a = 1" }, hash }],
    }) as unknown as Recipe;
  const entry = slotCatalogue.ops.find((o) => o.qname === "relix:select");

  test("a pin equal to the hash is valid, any other pin warns", () => {
    const hash = entry?.hash as string;
    expect(validateRecipe(pinned(hash), slotCatalogue, { packs: RELIX_ON }).issues).toEqual([]);
    const other = validateRecipe(pinned("ab".repeat(32)), slotCatalogue, { packs: RELIX_ON });
    expect(other.issues.map((i) => [i.code, i.severity])).toEqual([["hash-mismatch", "warning"]]);
  });
});

describe("catalogue-mismatch and pack ops (section 8.5)", () => {
  const stamped = (steps: unknown[]) =>
    ({ forge: 1, catalogue: "0123456789abcdef", steps }) as unknown as Recipe;
  test("a recipe with a pack op does not raise catalogue-mismatch, one without does", () => {
    const withPack = stamped([{ kind: "op", op: "relix:select", params: { cond: "a" } }]);
    const codes = (r: Recipe, packs?: PackIndex) =>
      validateRecipe(r, slotCatalogue, { packs: packs ?? RELIX_ON }).issues.map((i) => i.code);
    expect(codes(withPack)).toEqual([]);
    expect(codes(withPack, RELIX_OFF)).toEqual([]);
    // without an index the validator cannot tell, as before
    expect(validateRecipe(withPack, slotCatalogue).issues.map((i) => i.code)).toEqual([
      "catalogue-mismatch",
    ]);
    const plain = stamped([{ kind: "op", op: "classical:rot", params: { amount: 13 } }]);
    expect(codes(plain)).toEqual(["catalogue-mismatch"]);
  });
});

describe("opVocabs and packsUsed (section 8.2)", () => {
  const nested = {
    forge: 1,
    steps: [
      { kind: "op", op: "hex:encode" },
      { kind: "op", op: "relix:select", disabled: true },
      {
        kind: "if",
        test: { kind: "op", op: "media:is-png" },
        then: [
          {
            kind: "op",
            op: "relix:theta-join",
            pipe: "left",
            left: { steps: [{ kind: "op", op: "relix:input" }] },
            right: { steps: [{ kind: "op", op: "demo:tally" }] },
          },
        ],
      },
      { kind: "comment", text: "x:y" },
    ],
  } as unknown as Recipe;
  const index: PackIndex = {
    vocabs: new Map([
      ["relix", "relix"],
      ["media", "media"],
      ["demo", "demo"],
      ["unused", "other"],
    ]),
    enabled: new Set(["relix"]),
  };

  test("opVocabs lists every vocabulary, disabled steps, tests and lanes included", () => {
    expect([...opVocabs(nested)].sort()).toEqual(["demo", "hex", "media", "relix"]);
    expect(opVocabs({ forge: 1, steps: [] }).size).toBe(0);
    const noColon = { forge: 1, steps: [{ kind: "op", op: "plain" }] } as unknown as Recipe;
    expect(opVocabs(noColon).size).toBe(0);
  });

  test("packsUsed groups by pack in order of first use", () => {
    expect(packsUsed(nested, index)).toEqual([
      {
        pack: "relix",
        vocabs: ["relix"],
        paths: ["/steps/1", "/steps/2/then/0", "/steps/2/then/0/left/steps/0"],
        enabled: true,
      },
      { pack: "media", vocabs: ["media"], paths: ["/steps/2/test"], enabled: false },
      {
        pack: "demo",
        vocabs: ["demo"],
        paths: ["/steps/2/then/0/right/steps/0"],
        enabled: false,
      },
    ]);
  });

  test("a pack with two vocabularies is one use", () => {
    const two: PackIndex = {
      vocabs: new Map([
        ["a", "p"],
        ["b", "p"],
      ]),
      enabled: new Set(),
    };
    const r = {
      forge: 1,
      steps: [
        { kind: "op", op: "b:x" },
        { kind: "op", op: "a:x" },
        { kind: "op", op: "b:y" },
      ],
    } as unknown as Recipe;
    expect(packsUsed(r, two)).toEqual([
      {
        pack: "p",
        vocabs: ["b", "a"],
        paths: ["/steps/0", "/steps/1", "/steps/2"],
        enabled: false,
      },
    ]);
    expect(packsUsed(GATE, two)).toEqual([]);
  });
});

describe("CR228: packs-needed", () => {
  test("a link whose only errors are pack-not-enabled", async () => {
    const r = {
      forge: 1,
      steps: [
        { kind: "op", op: "relix:select", params: { cond: "a = 1" } },
        { kind: "op", op: "relix:group", params: { spec: "n" } },
      ],
    } as unknown as Recipe;
    const enc = await encodeShare({ recipe: r, input: text("a,b"), inputName: "x" });
    expect(enc.ok).toBe(true);
    if (!enc.ok) return;
    const opts = { catalogue: seed, packs: RELIX_OFF };
    const res = await decodeShare(enc.fragment, opts);
    expect(res.ok).toBe(false);
    if (res.ok) return;
    expect(res.error.code).toBe("packs-needed");
    expect(res.error.packs).toEqual(["relix"]);
    expect(res.error.recipe).toEqual(r);
    expect(res.error.input).toEqual(text("a,b"));
    expect(res.error.inputEncoding).toBe("utf8");
    expect(res.error.issues).toBeUndefined();
    // with the pack on the same link decodes (the ops are in the catalogue)
    const on = await decodeShare(enc.fragment, { catalogue: slotCatalogue, packs: RELIX_ON });
    expect(on.ok).toBe(true);
    // without packs, as today
    const plain = await decodeShare(enc.fragment, { catalogue: seed });
    expect(plain.ok === false && plain.error.code).toBe("invalid-recipe");
  });

  test("a second, unrelated error gives invalid-recipe with all the issues", async () => {
    const enc = await encodeShare({ recipe: PACK_RECIPE });
    expect(enc.ok).toBe(true);
    if (!enc.ok) return;
    const res = await decodeShare(enc.fragment, { catalogue: seed, packs: RELIX_OFF });
    expect(res.ok).toBe(false);
    if (res.ok) return;
    expect(res.error.code).toBe("invalid-recipe");
    expect(res.error.issues?.map((i) => i.code)).toEqual(["pack-not-enabled", "unknown-op"]);
    expect(res.error.recipe).toBeUndefined();
  });

  test("it carries the packs in order, the tabs and the main tab name", async () => {
    const r = {
      forge: 1,
      steps: [
        { kind: "op", op: "relix:input", params: { tab: "o.csv" } },
        { kind: "op", op: "media:thing" },
        { kind: "op", op: "relix:input", params: { tab: "c.csv" } },
      ],
    } as unknown as Recipe;
    const enc = await encodeShare({
      recipe: r,
      input: text("main"),
      inputName: "o.csv",
      tabs: [{ name: "c.csv", bytes: text("cc") }],
    });
    expect(enc.ok).toBe(true);
    if (!enc.ok) return;
    const index: PackIndex = {
      vocabs: new Map([
        ["media", "media"],
        ["relix", "relix"],
      ]),
      enabled: new Set(),
    };
    const res = await decodeShare(enc.fragment, { catalogue: seed, packs: index });
    expect(res.ok).toBe(false);
    if (res.ok) return;
    expect(res.error.code).toBe("packs-needed");
    expect(res.error.packs).toEqual(["relix", "media"]);
    expect(res.error.inputName).toBe("o.csv");
    expect(res.error.tabs).toEqual([{ name: "c.csv", bytes: text("cc") }]);
  });

  test("a bad tab bundle is reported even when the packs are needed", async () => {
    const f = `v=1&${recipeKey({ forge: 1, steps: [{ kind: "op", op: "relix:x" }] } as unknown as Recipe)}&t=${stored(Uint8Array.of(1))}`;
    const res = await decodeShare(f, { catalogue: seed, packs: RELIX_OFF });
    expect(res.ok === false && res.error.code).toBe("malformed");
  });
});

describe("CR239: a link round trip with n and t", () => {
  test("the main tab, another tab, and the order of inputNames", async () => {
    const orders = text("id,total\n1,5");
    const customers = text("id,name\n1,Ann");
    const enc = await encodeShare({
      recipe: JOIN_RECIPE,
      input: orders,
      inputName: "orders.csv",
      // the tabs of the state are in another order, and one is not named by any step
      tabs: [
        { name: "unrelated.csv", bytes: text("secret") },
        { name: "customers.csv", bytes: customers },
        { name: "orders.csv", bytes: text("not the main tab") },
      ],
    });
    expect(enc.ok).toBe(true);
    if (!enc.ok) return;
    const pairs = pairsOf(enc.fragment);
    expect([...pairs.keys()]).toEqual(["v", "r", "i", "ie", "n", "t"]);
    expect(enc.fragment).not.toContain("unrelated");
    expect(pairs.size).toBeLessThanOrEqual(SHARE_LIMITS.maxPairs);
    const inflated = base64UrlDecode((pairs.get("t") as string).slice(1));
    expect(inputNames(JOIN_RECIPE).map((n) => n.name)).toEqual([
      "orders.csv",
      "customers.csv",
      "orders.csv",
    ]);
    expect(inflated).not.toBeNull();

    const res = await decodeShare(enc.fragment, { catalogue: slotCatalogue });
    expect(res.ok).toBe(true);
    if (!res.ok) return;
    expect(res.recipe).toEqual(JOIN_RECIPE);
    expect(res.input).toEqual(orders);
    expect(res.inputName).toBe("orders.csv");
    expect(res.tabs).toEqual([{ name: "customers.csv", bytes: customers }]);
  });

  test("tabs come in the order of first use, the main tab is never repeated", async () => {
    const r = {
      forge: 1,
      steps: ["b", "main", "a", "b"].map((tab) => ({
        kind: "op",
        op: "input:tab",
        params: { tab },
      })),
    } as unknown as Recipe;
    const enc = await encodeShare({
      recipe: r,
      input: text("m"),
      inputName: "main",
      tabs: [
        { name: "a", bytes: text("A") },
        { name: "main", bytes: text("M") },
        { name: "b", bytes: text("B") },
      ],
    });
    expect(enc.ok).toBe(true);
    if (!enc.ok) return;
    const res = await decodeShare(enc.fragment);
    expect(res.ok && res.tabs?.map((t) => t.name)).toEqual(["b", "a"]);
  });

  test("n is written only when a step reads the main tab, t only for named tabs", async () => {
    const enc = await encodeShare({
      recipe: JOIN_RECIPE,
      input: text("x"),
      inputName: "elsewhere.csv",
      tabs: [{ name: "nobody-reads-this", bytes: text("y") }],
    });
    expect(enc.ok && [...pairsOf(enc.fragment).keys()]).toEqual(["v", "r", "i", "ie"]);
    // a missing tab is not an error (section 11.3 rule 2)
    const missing = await encodeShare({
      recipe: JOIN_RECIPE,
      input: text("x"),
      inputName: "orders.csv",
    });
    expect(missing.ok && [...pairsOf(missing.fragment).keys()]).toEqual(["v", "r", "i", "ie", "n"]);
    // n needs i: with no input, no n
    const noInput = await encodeShare({ recipe: JOIN_RECIPE, inputName: "orders.csv" });
    expect(noInput.ok && [...pairsOf(noInput.fragment).keys()]).toEqual(["v", "r"]);
  });

  test("a recipe with no named input encodes exactly as before", async () => {
    const plain = await encodeShare({ recipe: GATE, input: text("x") });
    const ignored = await encodeShare({
      recipe: GATE,
      input: text("x"),
      inputName: "a",
      tabs: [{ name: "a", bytes: text("b") }],
    });
    expect(plain.ok && ignored.ok && ignored.fragment).toBe(plain.ok && plain.fragment);
    expect(plain.ok && plain.fragment.startsWith("v=1&r=")).toBe(true);
  });

  test("an empty tab and a non-ASCII name round trip", async () => {
    const r = {
      forge: 1,
      steps: [{ kind: "op", op: "input:tab", params: { tab: "données 🙂.csv" } }],
    } as unknown as Recipe;
    const enc = await encodeShare({
      recipe: r,
      tabs: [{ name: "données 🙂.csv", bytes: new Uint8Array(0) }],
    });
    expect(enc.ok).toBe(true);
    if (!enc.ok) return;
    const res = await decodeShare(enc.fragment);
    expect(res.ok && res.tabs).toEqual([{ name: "données 🙂.csv", bytes: new Uint8Array(0) }]);
  });

  test("large tabs compress", async () => {
    const big = new Uint8Array(200_000).fill(65);
    const r = {
      forge: 1,
      steps: [{ kind: "op", op: "input:tab", params: { tab: "big" } }],
    } as unknown as Recipe;
    const enc = await encodeShare({ recipe: r, tabs: [{ name: "big", bytes: big }] });
    expect(enc.ok).toBe(true);
    if (!enc.ok) return;
    expect(pairsOf(enc.fragment).get("t")?.startsWith("1")).toBe(true);
    const res = await decodeShare(enc.fragment);
    expect(res.ok && res.tabs?.[0]?.bytes.length).toBe(200_000);
  });

  test("the encoder's limits", async () => {
    const names = Array.from({ length: 17 }, (_, k) => `t${k}`);
    const many = {
      forge: 1,
      steps: names.map((tab) => ({ kind: "op", op: "input:tab", params: { tab } })),
    } as unknown as Recipe;
    const tooMany = await encodeShare({
      recipe: many,
      tabs: names.map((name) => ({ name, bytes: text("x") })),
    });
    expect(tooMany.ok === false && tooMany.error.code).toBe("too-large");
    const one = {
      forge: 1,
      steps: [{ kind: "op", op: "input:tab", params: { tab: "t" } }],
    } as unknown as Recipe;
    const huge = await encodeShare({
      recipe: one,
      tabs: [{ name: "t", bytes: new Uint8Array(SHARE_LIMITS.maxTabsBytes) }],
    });
    expect(huge.ok === false && huge.error.code).toBe("input-too-large");
    const bad = {
      forge: 1,
      steps: [{ kind: "op", op: "input:tab", params: { tab: "a\u0001b" } }],
    } as unknown as Recipe;
    const control = await encodeShare({
      recipe: bad,
      tabs: [{ name: "a\u0001b", bytes: text("x") }],
    });
    expect(control.ok === false && control.error.code).toBe("malformed");
    const mainBad = await encodeShare({
      recipe: bad,
      input: text("x"),
      inputName: "a\u0001b",
    });
    expect(mainBad.ok === false && mainBad.error.code).toBe("malformed");
  });
});

describe("CR240: tab bundle errors", () => {
  const code = async (fragment: string) => {
    const res = await decodeShare(fragment);
    return res.ok ? "ok" : res.error.code;
  };
  const T = (b: Uint8Array) => `&t=${stored(b)}`;
  const entry = (name: string) => [name, text("d")] as const;

  test("n without i is malformed", async () => {
    expect(await code(`v=1&${recipeKey(GATE)}&n=${stored(text("a"))}`)).toBe("malformed");
  });

  test("bundle structure", async () => {
    // sanity: a good bundle decodes
    expect(await code(link(T(bundle([entry("a")]))))).toBe("ok");
    const good = bundle([entry("a")]);
    // a length past the end: name, data, and a header cut short
    expect(await code(link(T(good.subarray(0, good.length - 1))))).toBe("malformed");
    expect(await code(link(T(good.subarray(0, 4))))).toBe("malformed");
    expect(await code(link(T(good.subarray(0, 1))))).toBe("malformed");
    expect(await code(link(T(Uint8Array.of(0, 0, 0, 0, 0, 0, 0))))).toBe("malformed");
    expect(await code(link(T(Uint8Array.of(0, 9, 97))))).toBe("malformed");
    const hugeData = bundle([["a", new Uint8Array(0)]]);
    new DataView(hugeData.buffer).setUint32(3, 0xffffffff);
    expect(await code(link(T(hugeData)))).toBe("malformed");
    // no entries
    expect(await code(`${link("")}&t=0`)).toBe("malformed");
    // two equal names; a name equal to n
    expect(await code(link(T(bundle([entry("a"), entry("a")]))))).toBe("malformed");
    expect(await code(link(`&n=${stored(text("a"))}${T(bundle([entry("a")]))}`, JOIN_RECIPE))).toBe(
      "malformed",
    );
    // a control character in a name (C0 and C1)
    expect(await code(link(T(bundle([entry("a\u0007")]))))).toBe("malformed");
    expect(await code(link(T(bundle([entry("a\u0085")]))))).toBe("malformed");
    // an empty name, and a name longer than 120 code points
    expect(await code(link(T(bundle([entry("")]))))).toBe("malformed");
    expect(await code(link(T(bundle([entry("x".repeat(121))]))))).toBe("malformed");
    expect(await code(link(T(bundle([entry("x".repeat(120))]))))).toBe("ok");
    expect(await code(link(T(bundle([entry("🙂".repeat(120))]))))).toBe("ok");
    expect(await code(link(T(bundle([entry("🙂".repeat(121))]))))).toBe("malformed");
    // 16 entries are fine, 17 are not
    const many = (k: number) => bundle(Array.from({ length: k }, (_, j) => entry(`t${j}`)));
    expect(await code(link(T(many(16))))).toBe("ok");
    expect(await code(link(T(many(17))))).toBe("malformed");
  });

  test("a name that is not UTF-8 is malformed", async () => {
    expect(await code(link(T(bundle([[Uint8Array.of(0xff, 0xfe), text("d")]]))))).toBe("malformed");
    expect(await code(link(T(bundle([[Uint8Array.of(0xed, 0xa0, 0x80), text("d")]]))))).toBe(
      "malformed",
    );
    // and so is an n that is not
    expect(await code(link(`&n=${stored(Uint8Array.of(0xff))}`))).toBe("malformed");
    expect(await code(link(`&n=${stored(text("a\u0001"))}`))).toBe("malformed");
    expect(await code(link(`&n=${stored(new Uint8Array(0))}`))).toBe("malformed");
  });

  test("a bundle that inflates past maxTabsBytes is too-large, and a payload error keeps its code", async () => {
    const over = new Uint8Array(SHARE_LIMITS.maxTabsBytes + 1);
    expect(await code(link(`&t=${await packedBytes(over)}`))).toBe("too-large");
    expect(await code(link(`&t=1${base64UrlEncode(Uint8Array.of(1, 2, 3))}`))).toBe(
      "bad-compression",
    );
    expect(await code(link("&t=0A"))).toBe("bad-base64");
    expect(await code(link("&t=2AAAA"))).toBe("malformed");
    expect(await code(link(`&n=${stored(new Uint8Array(481))}`))).toBe("too-large");
    expect(await code(link("&n=0A"))).toBe("bad-base64");
  });

  test("a repeated n or t is malformed, and a bad recipe is reported before the tabs", async () => {
    const t = T(bundle([entry("a")]));
    expect(await code(link(t + t))).toBe("malformed");
    const n = `&n=${stored(text("a"))}`;
    expect(await code(link(n + n))).toBe("malformed");
    const bad = `${link(T(Uint8Array.of(1)), { forge: 1, steps: [{ kind: "op", op: "x:y" }] } as unknown as Recipe)}`;
    const res = await decodeShare(bad, { catalogue: seed });
    expect(res.ok === false && res.error.code).toBe("invalid-recipe");
  });

  test("a packed bundle decodes", async () => {
    const data = new Uint8Array(5000).fill(66);
    const fragment = link(`&t=${await packedBytes(bundle([["a", data]]))}`);
    const res = await decodeShare(fragment);
    expect(res.ok && res.tabs?.[0]?.bytes).toEqual(data);
  });
});

describe("CR241: an old reader", () => {
  /** What a v1.1 reader does with a fragment: only v, r, i and ie are read (RECIPES.md section 7.1). */
  async function oldReader(fragment: string) {
    const pairs = pairsOf(fragment);
    const open = async (value: string) => {
      const bytes = base64UrlDecode(value.slice(1)) as Uint8Array;
      if (value[0] === "0") return bytes;
      const inflated = await inflateRaw(bytes, 1 << 20);
      if (!inflated.ok) throw new Error("bad deflate");
      return inflated.bytes;
    };
    const raw = await open(pairs.get("r") as string);
    const input = pairs.has("i") ? await open(pairs.get("i") as string) : undefined;
    const result = validateV11(JSON.parse(new TextDecoder().decode(raw)), seed, { pins: "warn" });
    return { result, input };
  }

  test("the link of CR239 is invalid-recipe for the old reader, not another recipe", async () => {
    const enc = await encodeShare({
      recipe: JOIN_RECIPE,
      input: text("o"),
      inputName: "orders.csv",
      tabs: [{ name: "customers.csv", bytes: text("c") }],
    });
    expect(enc.ok).toBe(true);
    if (!enc.ok) return;
    // the pair rules of the old reader accept n and t as other keys, and ignore them
    for (const key of ["n", "t"]) expect(/^[a-z][a-z0-9]{0,7}$/.test(key)).toBe(true);
    const { result, input } = await oldReader(enc.fragment);
    expect(result.ok).toBe(false);
    expect(result.issues.map((i) => i.code)).toEqual(["unknown-op", "unknown-op", "unknown-op"]);
    expect(input).toEqual(text("o"));
    // a recipe with a slot lane is refused by the v1.1 validator whatever the catalogue
    const slot = {
      forge: 1,
      steps: [{ kind: "op", op: "classical:rot", right: { steps: [] } }],
    } as unknown as Recipe;
    expect((await oldReader(link("", slot))).result.ok).toBe(false);
  });

  test("a recipe that v1.1 can open opens as before with n and t added", async () => {
    const plain = await encodeShare({ recipe: GATE, input: text("hello") });
    expect(plain.ok).toBe(true);
    if (!plain.ok) return;
    const extra = `${plain.fragment}&n=${stored(text("a"))}&t=${stored(bundle([["b", text("c")]]))}`;
    const before = await decodeShare(plain.fragment);
    const after = await decodeShare(extra);
    expect(before.ok && after.ok).toBe(true);
    if (!before.ok || !after.ok) return;
    expect(after.recipe).toEqual(before.recipe);
    expect(after.input).toEqual(before.input);
    expect(after.inputName).toBe("a");
    expect(after.tabs).toEqual([{ name: "b", bytes: text("c") }]);
    // the old reader sees the same recipe and input
    const old = await oldReader(extra);
    expect(old.result.ok).toBe(true);
    expect(old.input).toEqual(text("hello"));
  });
});

describe("existing links decode as before", () => {
  test("a v1 link without n and t has no inputName and no tabs", async () => {
    const enc = await encodeShare({ recipe: GATE, input: text("abc") });
    expect(enc.ok).toBe(true);
    if (!enc.ok) return;
    const res = await decodeShare(enc.fragment);
    expect(res.ok).toBe(true);
    if (!res.ok) return;
    expect("inputName" in res).toBe(false);
    expect("tabs" in res).toBe(false);
    expect(Object.keys(res).sort()).toEqual(
      ["inputEncoding", "input", "ok", "recipe", "warnings"].sort(),
    );
  });

  test("combined catalogue still validates (fixture sanity)", () => {
    expect(validateRecipe(GATE, combined).ok).toBe(true);
  });
});
