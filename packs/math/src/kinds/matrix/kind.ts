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
 * The `matrix` kind of the math pack: a PLACEHOLDER from M2.0 that registers the kind with its name and rank
 * (MATH.md section 5.2) and fails every call with "not implemented in M2.0". Work package M2.3 replaces this file
 * with the real kind (payload as in MATH.md section 5.1, text form, `equals`, `sizeOf`, `fromText`, methods, verbs and
 * the literal tag's parser) and adds its own files next to it; `src/worker.ts` does not change.
 */
import type { ExtKind, LiteralTag, Value } from "@forge/lang";
import { notImplemented } from "../../kernel/stub.js";
import { RANK } from "../../rank.js";

/** The payload (MATH.md section 5.1); M2.3 may refine it. */
export type MatrixPayload = {
  readonly rows: number;
  readonly cols: number;
  readonly vector: boolean;
  readonly cells: readonly Value[];
};

const missing = (): never => {
  throw notImplemented("matrix", "M2.3");
};

export const matrixKind: ExtKind<MatrixPayload> = {
  kind: "matrix",
  rank: RANK.matrix,
  equals: missing,
  sizeOf: missing,
  toText: missing,
  fromText: missing,
};

/** The tagged-literal tag `matrix"..."` (the manifest's `kinds[].tag`). */
export const matrixTag: LiteralTag = {
  tag: "matrix",
  kind: "matrix",
  parse: missing,
};
