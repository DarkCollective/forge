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

// What the page calls the type of a value.
import { PACKS } from "../packs/registry.generated.js";

/** The pack of a kind of value, and what it calls the kind. */
export const KINDS = new Map(
  PACKS.flatMap((p) =>
    p.kinds.map((k) => [k.name, { label: k.label, id: p.id, pack: p.name }] as const),
  ),
);

const TYPES: Readonly<Record<string, string>> = {
  int: "Whole number",
  num: "Number",
  str: "Text",
  bool: "True or false",
  bytes: "Bytes",
  list: "List",
  record: "Record",
  null: "Blank",
  label: "Labelled value",
};

export const typeLabel = (type: string): string => KINDS.get(type)?.label ?? TYPES[type] ?? type;
