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
 * `checkText` of `@forge/packs/kernel` (tier 2 of the check of a parameter) with the positions of this pack's parser.
 */
import type { ExtKind } from "@forge/lang";
import type { ExtCheckAnswer } from "@forge/ops";
import { checkText as checkWith } from "@forge/packs/kernel";
import { positionOf } from "../kinds/qty/shape.js";

/** It never throws: anything but a refusal of the text is `unavailable`. */
export const checkText = (kind: ExtKind<unknown>, text: string): ExtCheckAnswer =>
  checkWith(kind, text, positionOf);
