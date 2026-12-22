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
 * The place of `qty` in the kind tower (MATH.md section 5.2), the same table as `packs/math/src/rank.ts` (a test keeps
 * the two in agreement). A pack cannot import another pack's source, so the table is repeated here. `unitlib` has no
 * rank: it is a library, not a number, so every math method declines it.
 */
export const RANK = Object.freeze({
  dec: 5,
  rat: 10,
  cplx: 20,
  qty: 30,
  sym: 40,
  matrix: 50,
} as const);
