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
// "Suggested next" (UI-TOOLKIT.md section 2.6, T58): the operations that fit the data at the end of the
// recipe. No new mechanism: the type fit (fit.ts) and the content checks (content.ts) rank the catalogue.
// Pure, so that the component only renders the result.
import type { CatalogueOp } from "@forge/ops";
import { NAMED_INPUT_OPS } from "@forge/recipe";
import { contentLevel } from "./content.js";
import type { ContentView, RowNote } from "./content.js";
import { fitLevel, needOf } from "./fit.js";
import type { DataFacts, KindConversion } from "./fit.js";
import { SUGGESTED_CAP, groupByCategory } from "./group.js";

/**
 * 0 when the op's check passed and its sentence names what the data was identified as ("Expects gzip data" on
 * gzip data: the "Data here" line and the row agree), 1 when it passed, 2 for the rest.
 */
function checkRank(note: RowNote | undefined, named: string | undefined): number {
  if (note?.result !== "pass") return 2;
  return named !== undefined && note.text.toLowerCase().includes(named) ? 0 : 1;
}

/**
 * Every operation that can take the data, best first: green before amber (a failed content check makes a row
 * amber), then those whose input checks passed (first the ones that name what the data was identified as), then the
 * drawer's own order (categories in order, the catalogue's order inside one). An operation that fits only through a
 * conversion the catalogue declares (`conversions`: a table lifts into a relation) is green but comes after the ones
 * that take the data as it is, and before the amber ones. A generic operation (data input `any`, such as value:get,
 * which reads any value) comes after every specific one, lifted or amber included, so that it never crowds the
 * specific operations out of the capped list; it still fits every value, so after a record or a list, where few
 * specific operations fit, it is listed. A source (a named-input operation such as input:tab) is not generic here and
 * keeps its ordinary rank. Ties keep the drawer's order. Red operations are never listed, and nothing is listed when
 * the data type is unknown. The caller applies the cap, after any filter of its own.
 */
export function rankSuggestions(
  ops: readonly CatalogueOp[],
  facts: DataFacts,
  content: ContentView | null,
  conversions: readonly KindConversion[] = [],
): CatalogueOp[] {
  if (facts.type === "unknown") return [];
  const named = content?.identification?.name.toLowerCase();
  const scored: { op: CatalogueOp; tier: number; rank: number; order: number }[] = [];
  let order = 0;
  for (const group of groupByCategory(ops)) {
    for (const op of group.ops) {
      const need = needOf(op);
      const fit = fitLevel(need, facts.type, facts.utf8, conversions);
      order += 1;
      if (fit === "no") continue;
      // An operation that takes the data only through a lift (a table into a relation, RELIX-LANES.md section 6)
      // comes after the ones that take it as it is, and before the amber ones.
      const lifted = fit === "fits" && fitLevel(need, facts.type, facts.utf8) === "no" ? 3 : 0;
      const note = content?.rows.get(op.qname);
      const level = contentLevel(fit, note);
      const rank = (level === "fits" ? 0 : 6) + lifted + checkRank(note, named);
      const generic = op.input === "any" && !NAMED_INPUT_OPS.includes(op.qname) ? 1 : 0;
      scored.push({ op, tier: generic, rank, order });
    }
  }
  scored.sort((a, b) => a.tier - b.tier || a.rank - b.rank || a.order - b.order);
  return scored.map((s) => s.op);
}

/** The first `SUGGESTED_CAP` suggestions. */
export function suggestNext(
  ops: readonly CatalogueOp[],
  facts: DataFacts,
  content: ContentView | null,
  conversions: readonly KindConversion[] = [],
): CatalogueOp[] {
  return rankSuggestions(ops, facts, content, conversions).slice(0, SUGGESTED_CAP);
}
