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
 * The `sym` kind of the symbolic pack: an algebraic expression with unknowns (MATH.md sections 5.1 and 6.3). The payload is
 * a canonical tree (`kernel/types.ts`); the text form is the grammar of `kernel/parse.ts`, printed by `kernel/print.ts`.
 * `=` is syntactic equality of canonical forms (`equals`): `x+x` and `2*x` differ until `collect` or `simplify`.
 *
 * Literals and `fromText` read the text with the default limits and no run behind them (`MAX_NODES`, `MAX_TEXT`); a
 * top-level number keeps its kind (`sym"2"` holds the int 2, MATH.md section 5.4), while the operators inside a larger
 * expression fold and demote what they build. The arithmetic methods and the pack verbs (`>num`,
 * `exact?`, `re`, `im`, `conj`, `arg`) are in `methods.ts` and `verbs.ts` (M4.2).
 */
import type { ExtKind, LiteralTag } from "@forge/lang";
import { RANK } from "@forge/packs/kernel";
import type { SymPayload } from "../../kernel/types.js";
import { symMethods } from "./methods.js";
import { parsePayload, symEquals, symText } from "./payload.js";
import { spaceEnds } from "./shape.js";
import { symView } from "./view-data.js";
import { symVerbs } from "./verbs.js";

export type { SymPayload } from "../../kernel/types.js";

export const symKind: ExtKind<SymPayload> = {
  kind: "sym",
  rank: RANK.sym,
  equals: symEquals,
  sizeOf: (p) => p.bytes,
  toText: (p, max) => symText(p, max),
  fromText: (text) => parsePayload(spaceEnds(text)),
  methods: symMethods,
  verbs: symVerbs,
  view: symView,
};

/** The tagged-literal tag `sym"..."` (the manifest's `kinds[].tag`). */
export const symTag: LiteralTag = {
  tag: "sym",
  kind: "sym",
  parse: (text) => parsePayload(text),
};
