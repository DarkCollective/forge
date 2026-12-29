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
 * The `matrix` kind of the math pack: a rectangle of scalars of any kind below `matrix` (MATH.md section 5.1), or a
 * vector, a flat sequence flagged `vector` (MD7, proposal C). The payload and the text form are in `payload.ts`, the
 * methods in `methods.ts`, the shared operations in `value.ts`. The kind has a text form (`[[1, 2], [3, 4]]`, vector
 * `[1 2 3]`), so it is a pipeline parameter type and has a tagged literal, `matrix"[[1, 2], [3, 4]]"`.
 *
 * Equality: the same shape and flag, and every cell equal by its kind's `equals` (so `1` and `1.0` differ, `0.0` and
 * `-0.0` do not). A matrix is never demoted: a 1x1 matrix stays a matrix, and `matrix"[[1]]"` is not `1`.
 */
import type { ExtKind, LiteralTag } from "@forge/lang";
import { RANK } from "@forge/packs/kernel";
import { readOuter } from "../outer.js";
import { matrixMethods } from "./methods.js";
import { matrixVerbs } from "./verbs.js";
import { cellEquals, matrixText, parseMatrix } from "./payload.js";
import type { MatrixPayload } from "./payload.js";
import { matrixView } from "./view-data.js";

export type { MatrixPayload } from "./payload.js";

export const matrixKind: ExtKind<MatrixPayload> = {
  kind: "matrix",
  rank: RANK.matrix,
  equals: (a, b) =>
    a === b ||
    (a.rows === b.rows &&
      a.cols === b.cols &&
      a.vector === b.vector &&
      a.cells.every((c, i) => cellEquals(c, b.cells[i] as (typeof a.cells)[number]))),
  sizeOf: (p) => p.bytes,
  toText: matrixText,
  fromText: (text) => readOuter(text, (t) => parseMatrix(t)),
  methods: matrixMethods,
  verbs: matrixVerbs,
  view: matrixView,
};

/** The tagged-literal tag `matrix"..."` (the manifest's `kinds[].tag`). */
export const matrixTag: LiteralTag = {
  tag: "matrix",
  kind: "matrix",
  parse: (text) => parseMatrix(text),
};
