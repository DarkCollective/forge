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
 * The `cplx` kind of the math pack: a complex number whose parts are `int`, `rat` or `num` (MATH.md section 5.1). The
 * payload is `{ re, im, bytes }` (`payload.ts`), the methods are in `methods.ts`, the principal-branch functions on
 * doubles in `funcs.ts`, and the shared constructors in `value.ts`. The kind has a text form (`3+4i`, `1/2-3/4i`), so
 * it is a pipeline parameter type and has a tagged literal, `cplx"1+2i"`.
 *
 * Equality is exact on exact parts and numeric on `num` parts (so `0.0` and `-0.0` are equal); an exact payload and a
 * `num` payload are never equal, as `1` and `1.0` are not in core. Literals and `fromText` do not demote
 * (MATH.md section 5.4): `cplx"3+0i"` is a `cplx`, and `cplx:norm` demotes it. Every result of a method does demote.
 */
import type { ExtKind, LiteralTag, Value } from "@forge/lang";
import { RANK } from "@forge/packs/kernel";
import { readOuter } from "../outer.js";
import { cplxMethods } from "./methods.js";
import { cplxVerbs } from "./verbs.js";
import { cplxText, parseCplx } from "./payload.js";
import type { CplxPayload } from "./payload.js";

export type { CplxPayload } from "./payload.js";

/** Two parts are equal: the same exact value, or two `num` that compare equal. Parts are demoted, so tags decide. */
function partEquals(a: Value, b: Value): boolean {
  if (a.tag !== b.tag) return false;
  if (a.tag === "num") return a.v === (b as typeof a).v;
  if (a.tag === "int") return BigInt(a.v) === BigInt((b as typeof a).v);
  const p = a.v as { n: bigint; d: bigint };
  const q = (b as typeof a).v as { n: bigint; d: bigint };
  return p.n === q.n && p.d === q.d;
}

export const cplxKind: ExtKind<CplxPayload> = {
  kind: "cplx",
  rank: RANK.cplx,
  equals: (a, b) => partEquals(a.re, b.re) && partEquals(a.im, b.im),
  sizeOf: (p) => p.bytes,
  toText: cplxText,
  fromText: (text) => readOuter(text, (t) => parseCplx(t)),
  methods: cplxMethods,
  verbs: cplxVerbs,
};

/** The tagged-literal tag `cplx"..."` (the manifest's `kinds[].tag`). */
export const cplxTag: LiteralTag = {
  tag: "cplx",
  kind: "cplx",
  parse: (text) => parseCplx(text),
};
