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
 * The manifest checks for pipeline options and kind tags (WP M1.4, MATH.md sections 4.4 and 4.5):
 *
 * - `option-key`: an option key must start with the pack's id and a dot.
 * - `option-clash`: a key is declared twice, in this manifest or by another pack.
 * - `option-default`: the default of a `choice` is not one of its `choices`.
 * - `tag-clash`: a kind tag is used twice, or by a kind of another pack, or is the name of another kind (tags and kind
 *   names are one namespace, like the kind names themselves).
 *
 * The shape (types, patterns, `choices` only for a choice) is the schema's job; these checks need the pack id or the other packs.
 */
import { CORE_KIND_NAMES } from "../names.js";
import type { ManifestCheckCode, ManifestContext, PackManifest } from "../types.js";

type Add = (code: ManifestCheckCode, path: string, message: string) => void;

export function checkOptions(m: PackManifest, ctx: ManifestContext, add: Add): void {
  const seen = new Set<string>();
  (m.options ?? []).forEach((o, i) => {
    const path = `/options/${i}`;
    if (!o.key.startsWith(`${m.id}.`)) {
      add("option-key", `${path}/key`, `option '${o.key}' must start with '${m.id}.'`);
    }
    if (seen.has(o.key)) add("option-clash", `${path}/key`, `option '${o.key}' is listed twice`);
    seen.add(o.key);
    const owner = ctx.packs?.find((p) => p.options?.includes(o.key));
    if (owner)
      add("option-clash", `${path}/key`, `option '${o.key}' is declared by the pack '${owner.id}'`);
    if (o.type === "choice" && !(o.choices ?? []).includes(o.default as string)) {
      add(
        "option-default",
        `${path}/default`,
        `the default '${String(o.default)}' is not one of the choices`,
      );
    }
  });

  const tags = new Set<string>();
  const names = new Set((m.kinds ?? []).map((k) => k.name));
  (m.kinds ?? []).forEach((k, i) => {
    if (k.tag === undefined) return;
    const path = `/kinds/${i}/tag`;
    if (tags.has(k.tag)) add("tag-clash", path, `tag '${k.tag}' is used twice`);
    tags.add(k.tag);
    if (names.has(k.tag) && k.tag !== k.name) {
      add("tag-clash", path, `tag '${k.tag}' is the name of another kind of this pack`);
    }
    const owner = ctx.packs?.find(
      (p) => p.tags?.includes(k.tag as string) || p.kinds.includes(k.tag as string),
    );
    if (owner) add("tag-clash", path, `tag '${k.tag}' belongs to the pack '${owner.id}'`);
    if (CORE_KIND_NAMES.includes(k.tag)) {
      add("tag-clash", path, `tag '${k.tag}' is the name of a core kind`);
    }
  });
}
