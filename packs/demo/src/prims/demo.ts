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
 * demo primitives: the private words under `vocab/demo.fth`. Loading this module registers the `demo-tally` kind, so a
 * tally can exist wherever the vocabulary is loaded.
 *
 *  - `_count ( data:bytes -- ext{demo-tally} )`: how many times each byte value occurs.
 *  - `_add ( a:ext{demo-tally} b:ext{demo-tally} -- ext{demo-tally} )`: the counts of both, added.
 */
import { ForgeError, definePrimitive, registerExtKind } from "@forge/lang";
import type { PrimitiveDef } from "@forge/lang";
import { demoTallyKind, payloadOf } from "../kinds/demo-tally/kind.js";
import type { TallyPayload } from "../kinds/demo-tally/kind.js";
import { addCounts, countBytes } from "../kinds/demo-tally/parse.js";

registerExtKind(demoTallyKind);

export const primitives: readonly PrimitiveDef[] = [
  definePrimitive(
    "demo",
    "_count",
    "( data:bytes -- ext{demo-tally} )",
    (data: Uint8Array) => payloadOf(countBytes(data)),
    { doc: "Private. How many times each byte value occurs in the data." },
  ),
  definePrimitive(
    "demo",
    "_add",
    "( a:ext{demo-tally} b:ext{demo-tally} -- ext{demo-tally} )",
    (a: TallyPayload, b: TallyPayload) => {
      try {
        return payloadOf(addCounts(a.counts, b.counts));
      } catch (e) {
        if (!(e instanceof RangeError)) throw e;
        throw new ForgeError({
          code: "E_RANGE",
          message: e.message,
          detail: { op: "demo:merge" },
        });
      }
    },
    { doc: "Private. The sum of two tallies: the counts of each byte value are added." },
  ),
];
