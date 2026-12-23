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
 * The fixed wording of the enable offer and of the notices (UI-TOOLKIT.md sections 6.5 and 6.6, PACKS.md section 7.4).
 * Every sentence is written here. The only values that go into one are a pack's name and option labels (from the
 * build's registry), a count, and the failure text of the page's own load. Nothing from a link or a recipe is a parameter of any function.
 */
import type { OfferItem } from "./plan.js";

export const FIRST_PARTY_NOTICE =
  "Packs are first-party code from this site, running in your browser; nothing is sent. A pack loads from this site and cannot reach any other site.";

export const NOT_NOW_LABEL = "Open without the pack";
export const CANCEL_LABEL = "Cancel";

function join(names: readonly string[]): string {
  if (names.length <= 1) return names.join("");
  return `${names.slice(0, -1).join(", ")} and ${names[names.length - 1] as string}`;
}

export function steps(n: number): string {
  return `${n} ${n === 1 ? "step" : "steps"}`;
}

/** "This recipe needs the Relix pack" or "This recipe needs the Relix and Media packs". */
export function offerHeading(items: readonly OfferItem[]): string {
  const names = items.map((i) => i.name);
  return `This pipeline needs the ${join(names)} ${names.length === 1 ? "pack" : "packs"}`;
}

/** `the option "Angle unit"`, or `the options "A" and "B"`. */
function optionNames(item: OfferItem): string {
  const names = item.options.map((o) => `"${o.label}"`);
  return `the ${names.length === 1 ? "option" : "options"} ${join(names)}`;
}

/** What of the recipe needs the pack: "2 steps", `the option "Angle unit"`, or both. */
function usedBy(item: OfferItem): string {
  if (item.options.length === 0) return steps(item.steps);
  if (item.steps === 0) return optionNames(item);
  return `${steps(item.steps)} and ${optionNames(item)}`;
}

/** The start of a banner line: "2 steps need", `The option "Angle unit" needs`. */
function needing(item: OfferItem): string {
  const who = usedBy(item);
  const one = item.steps + item.options.length === 1;
  return `${who.charAt(0).toUpperCase()}${who.slice(1)} ${one ? "needs" : "need"}`;
}

/** "It uses 7 steps from the Relix pack." */
export function usesLine(item: OfferItem): string {
  return `It uses ${usedBy(item)} from the ${item.name} pack.`;
}

/** The banner's other way out: take the options of a pack that is off out of the pipeline. */
export function removeOptionsButton(item: OfferItem): string {
  return `Remove ${optionNames(item)}`;
}

/** The primary button: "Turn on and open", or with several packs "Turn on Relix and Media and open". */
export function primaryLabel(items: readonly OfferItem[], open: boolean): string {
  const actionable = items.filter((i) => i.kind !== "unavailable");
  const tail = open ? " and open" : "";
  if (actionable.length === 0) return `Turn on${tail}`;
  if (actionable.every((i) => i.kind === "retry")) return "Try again";
  if (actionable.length === 1) return `Turn on${tail}`;
  return `Turn on ${join(actionable.map((i) => i.name))}${tail}`;
}

export function reviewLine(item: OfferItem): string {
  return `This version of the ${item.name} pack asks for more than you allowed before. Read what it does below, then turn it on.`;
}

export function alsoLine(item: OfferItem): string {
  return `Turning it on also turns on ${join(item.also)}, which it needs.`;
}

export function blockedLine(item: OfferItem): string {
  return `The ${item.name} pack needs the ${join(item.needs)} ${item.needs.length === 1 ? "pack" : "packs"}, which ${item.needs.length === 1 ? "is" : "are"} not on.`;
}

export function failureLine(item: OfferItem, text: string | undefined): string {
  const why = text === undefined || text === "" ? "" : `: ${text}`;
  return `The ${item.name} pack did not load${why}.`;
}

export function unavailableLine(item: OfferItem): string {
  return `The ${item.name} pack is not part of this version of Forge.`;
}

/** The inline banner above the recipe, one line per pack. */
export function bannerLine(item: OfferItem): string {
  switch (item.kind) {
    case "turn-on":
      return `${needing(item)} the ${item.name} pack, which is off.`;
    case "review":
      return `${needing(item)} the ${item.name} pack. This version asks for more than you allowed before.`;
    case "retry":
      return `${needing(item)} the ${item.name} pack, which did not load${item.failure === undefined || item.failure === "" ? "" : `: ${item.failure}`}.`;
    case "blocked":
      return `${needing(item)} the ${item.name} pack, which needs the ${join(item.needs)} ${item.needs.length === 1 ? "pack" : "packs"}, and ${item.needs.length === 1 ? "that is" : "those are"} not on.`;
    case "loading":
      return `Turning on the ${item.name} pack...`;
    case "unavailable":
      return `${needing(item)} the ${item.name} pack, which is not part of this version of Forge.`;
  }
}

/** The button of a banner line. */
export function bannerButton(item: OfferItem): string | null {
  switch (item.kind) {
    case "turn-on":
      return `Turn on the ${item.name} pack`;
    case "review":
      return `Review and turn on the ${item.name} pack`;
    case "retry":
      return `Try the ${item.name} pack again`;
    case "blocked":
      return `Turn on ${join(item.needs)}`;
    case "loading":
    case "unavailable":
      return null;
  }
}

export function lostPackLine(n: number): string {
  return `${steps(n)} ${n === 1 ? "uses" : "use"} an operation that this version of Forge does not have. A pack that was on in this browser is not part of this version.`;
}

/** The share dialog's pack note (UI-TOOLKIT.md section 5.6, item 2). */
export function shareNote(names: readonly string[]): string {
  const one = names.length === 1;
  return `This pipeline uses the ${join(names)} ${one ? "pack" : "packs"}. Anyone who opens the link is asked to turn ${one ? "it" : "them"} on.`;
}

/** Fallback when the offer cannot be shown (UI-TOOLKIT.md section 6.6). */
export function fallbackLine(names: readonly string[]): string {
  const one = names.length === 1;
  return `This link uses the ${join(names)} ${one ? "pack" : "packs"}, which ${one ? "is" : "are"} turned off.`;
}
