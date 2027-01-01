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
 * The primitives of the vocabulary `label` (vocab/label.fth): a name on a value, for the reader of the stack.
 */
import { ForgeError, definePrimitive } from "@forge/lang";
import type { PrimitiveDef, Value } from "@forge/lang";
import { labelProblem, labelled, registerLabelKind, unlabelled } from "../label.js";

registerLabelKind();

export const primitives: readonly PrimitiveDef[] = [
  definePrimitive(
    "label",
    "label",
    "( value:any name:str -- any )",
    (value: Value, name: string): Value => {
      const problem = labelProblem(name);
      if (problem !== null) throw new ForgeError({ code: "E_RANGE", message: problem });
      return labelled(value, name.trim());
    },
    {
      doc: 'Put a name on a value, to show on the stack what it is: 12.5 "speed" label shows speed: 12.5. Arithmetic uses the value and drops the name, and so does a word that takes a number or a text. A second label takes the place of the first.',
      category: "Programs",
    },
  ),
  definePrimitive(
    "label",
    "unlabel",
    "( value:any -- any )",
    (value: Value): Value => unlabelled(value),
    {
      doc: "The value without its label. A value that has none stays as it is.",
      category: "Programs",
    },
  ),
];
