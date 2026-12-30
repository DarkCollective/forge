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
// Mapping of validator issues (`state.issues`, RECIPES.md section 3.7) to form fields. The paths are
// RFC 6901 pointers, the same ones the recipe pane uses for step cards.
import type { RecipeIssue } from "@forge/recipe";

/** `~` -> `~0`, `/` -> `~1` (RFC 6901). */
export function escapePointer(token: string): string {
  return token.replace(/~/g, "~0").replace(/\//g, "~1");
}

/** Issues at `pathPrefix` itself or anywhere below it (`/steps/1` matches `/steps/1/params/x`, not `/steps/10`). */
export function issuesForPath(
  issues: readonly RecipeIssue[],
  pathPrefix: string,
): readonly RecipeIssue[] {
  return issues.filter((i) => i.path === pathPrefix || i.path.startsWith(`${pathPrefix}/`));
}

/**
 * Issues of one parameter of an op-like node: `<nodePath>/params/<name>` and below
 * (`.../value`, `.../enc` for encoded values), including `missing-param` at the same path.
 */
export function paramIssues(
  issues: readonly RecipeIssue[],
  nodePath: string,
  name: string,
): readonly RecipeIssue[] {
  return issuesForPath(issues, `${nodePath}/params/${escapePointer(name)}`);
}

/** "/steps/1/then/0" becomes "2.1" (the display number of a step, as the recipe pane shows it). */
function stepNo(path: unknown): string {
  if (typeof path !== "string") return "?";
  const parts = path
    .split("/")
    .filter((t) => /^[0-9]+$/.test(t))
    .map((t) => String(Number(t) + 1));
  return parts.length === 0 ? "?" : parts.join(".");
}

const KIND_WORDS: Readonly<Record<string, string>> = {
  fork: "Fork",
  subsection: "Subsection",
  repeat: "Repeat",
  register: "Variable",
  if: "If",
};

function str(value: unknown, fallback = ""): string {
  return typeof value === "string" ? value : fallback;
}

/** The plain text of the slot codes (RECIPES-1.2.md section 5.2): what is wrong, and what to do about it. */
function slotText(issue: RecipeIssue): string | undefined {
  const d = issue.detail ?? {};
  const op = str(d["op"], "This operation");
  const slot = str(d["slot"], "lane");
  if (issue.code === "bad-slot") {
    switch (d["reason"]) {
      case "not-slot-op":
        return `${op} has no lanes, so this step cannot have any. Remove its lanes and its pipe.`;
      case "mixed-slots":
        return "This step mixes the lanes of a two-input operation (left and right) with those of a base-and-step operation (base and step). Keep one set.";
      case "wrong-slots":
        return `${op} takes the lanes ${str(d["expected"], "of the other kind").split(",").join(" and ")}, not the ones this step has. Use those lanes.`;
      case "piped-slot-present":
        return `The "${slot}" lane takes the data from the step above, so it must have no steps of its own. Remove the lane, or remove the pipe.`;
      case "slot-in-params":
        return `"${slot}" of ${op} is a lane, not a parameter. Build it as a lane of the step.`;
      default:
        return undefined;
    }
  }
  if (issue.code === "missing-slot") {
    switch (d["reason"]) {
      case "absent":
        return `The "${slot}" lane is missing. Add it with at least one step, or pipe the data from the step above into it.`;
      case "empty":
        return `The "${slot}" lane has no enabled step. Add a step to it or enable one. A comment does not count.`;
      case "no-slots":
        return `${op} needs its lanes (left and right, or base and step). Add them.`;
      default:
        return undefined;
    }
  }
  return undefined;
}

/**
 * The text to show for an issue. The register and return codes of RECIPES-1.1.md section 4.3 and the slot,
 * `unused-pipe`, `pack-not-enabled` and `relix:recur` issues of RECIPES-1.2.md get plain English that says what to
 * do (the validator's own message is the fallback, and the only text for every other code). The result is always
 * rendered as text.
 */
export function describeIssue(issue: RecipeIssue): string {
  const d = issue.detail ?? {};
  const name = typeof d["register"] === "string" ? d["register"] : "";
  switch (issue.code) {
    case "unknown-register":
      switch (d["reason"]) {
        case "not-defined":
          return `There is no variable of this run named "${name}". Add a Variable block above this step, or switch this parameter back to a value.`;
        case "not-yet-defined":
          return `The variable "${name}" is defined later in the pipeline, or is the one being computed here, so it has no value yet. Move its Variable block above this step.`;
        case "out-of-scope":
          return `The variable "${name}" is defined inside a block that this step is not part of. A variable of this run can be used only by the steps after it in its own list, and by the blocks inside those steps.`;
        case "disabled":
          return `The variable "${name}" is defined only by a disabled step. Enable that Variable block, or choose another variable.`;
        default:
          return `This step uses a variable "${name}" that is not available here.`;
      }
    case "duplicate-register":
      return `A variable named "${name}" already exists here (step ${stepNo(d["first"])}). Give this one another name.`;
    case "bad-slot":
    case "missing-slot":
      return slotText(issue) ?? issue.message;
    case "unused-pipe":
      return "This step has its own lane for every input, so the data from the step above is not used. If that is not what you meant, pipe it into one of the lanes.";
    case "pack-not-enabled":
      return `The operation ${str(d["op"], "of this step")} belongs to the ${str(d["pack"], "named")} pack, which is turned off. Turn the pack on in Packs to use it.`;
    case "bad-position": {
      if (d["kind"] === "relix:recur") {
        return "Recur can be used only inside the step lane of Fix or Iterate. Move it into that lane.";
      }
      if (typeof d["slot"] === "string") {
        return `A Return cannot go inside the "${d["slot"]}" lane of a step. Move it to the top of the pipeline or into an If branch.`;
      }
      const kind =
        typeof d["containerKind"] === "string"
          ? (KIND_WORDS[d["containerKind"]] ?? d["containerKind"])
          : "block";
      return `A Return can only go at the top of the pipeline or inside the branches of an If. This one is inside ${kind === "block" ? "a block" : `the ${kind} step ${stepNo(d["container"])}`}, so move it out.`;
    }
    case "unreachable-step":
      return `This step never runs: the Return at step ${stepNo(d["after"])} ends the pipeline first. Move it above the Return, or remove it.`;
    default:
      return issue.message;
  }
}
