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
/**
 * Recipe to FL compilation (RECIPES.md section 5). The output is the canonical text form (section 6): it is
 * the unit the baker loads and the text a person reads and pastes. Pure and deterministic.
 */
import { isReservedWord, isVocabName, isWordName } from "@forge/lang";
import { planConversions } from "./conversions.js";
import { encodedLiteral, jsonStringLiteral, paramLiteral, stringLiteral } from "./literals.js";
import { canonicalRecipe } from "./normalise.js";
import { opIndex } from "./opindex.js";
import type { OpIndex } from "./opindex.js";
import { validateRecipe } from "./validate.js";
import {
  ANSWER_WORD,
  DEFAULT_RECIPE_VOCAB,
  DEFAULT_RECIPE_WORD,
  SLOT_FAMILIES,
  STORE_WORD,
} from "./types.js";
import type {
  CatalogueView,
  CompileOptions,
  CompileOutcome,
  Conversion,
  ImplicitLine,
  OpStep,
  OpTest,
  ParamValue,
  Recipe,
  RecipeIssue,
  Step,
  StepLine,
} from "./types.js";

/** The first line of every compiled text and of every text the parser accepts. */
export const HEADER_LINE = "\\ forge-recipe 1";

/** The prefix of a disabled line, repeated once per disabled level. */
export const DISABLED_PREFIX = "\\ ~ ";

/** The annotation of a line that the compiler inserted (RECIPES-1.2.md section 6.5). */
export const IMPLICIT_ANNOTATION = "  \\ @implicit";

interface Emitter {
  readonly index: OpIndex;
  readonly out: string[];
  readonly lines: StepLine[];
  /** The conversions to insert before a step, by the step's path. */
  readonly before: ReadonlyMap<string, Conversion>;
  /** The conversions at the end of a lane, by `<path of the slot step>|<slot>`. */
  readonly laneEnd: ReadonlyMap<string, Conversion>;
  /** The conversion at the end of the recipe, written after the main-line step at `end.path`. */
  readonly end: Conversion | undefined;
}

function annotations(
  hash: string | undefined,
  breakpoint: boolean | undefined,
  note: string | undefined,
): string {
  const parts: string[] = [];
  if (hash !== undefined) parts.push(`@pin=${hash}`);
  if (breakpoint === true) parts.push("@break");
  if (note !== undefined && note !== "") parts.push(`@note=${jsonStringLiteral(note)}`);
  return parts.length === 0 ? "" : `  \\ ${parts.join(" ")}`;
}

/**
 * `lits qname`: the literal groups in `ParamSpec` order, then the name. The slot parameter of a slot op has no group:
 * its value is a lane, written before the literals (RECIPES-1.2.md section 6.1).
 */
function opText(em: Emitter, op: OpStep | OpTest): string {
  const entry = em.index.find(op.op);
  const groups: string[] = [];
  if (entry !== undefined) {
    for (const spec of entry.op.params) {
      if (spec.name === entry.op.slot) continue;
      const value = (op.params as Record<string, ParamValue> | undefined)?.[spec.name];
      if (value === undefined) continue;
      groups.push(paramLiteral(spec, value));
      // What the word asks for while it runs is not on the stack: it is answered beforehand, by name.
      if ("asked" in spec) groups.push(`${stringLiteral(spec.name)} ${ANSWER_WORD}`);
    }
  }
  groups.push(op.op);
  return groups.join(" ");
}

/**
 * True iff the `if` step has an enabled `return` in its subtree, through `then`, `else` and nested `if`s. Such an
 * `if` is compiled to the lowered form (RECIPES-1.1.md section 3.4). Disabled steps are ignored.
 */
function hasEnabledReturn(step: Extract<Step, { kind: "if" }>): boolean {
  const stack: Step[] = [...step.then, ...(step.else ?? [])];
  while (stack.length > 0) {
    const s = stack.pop() as Step;
    if (s.kind === "comment" || s.disabled === true) continue;
    if (s.kind === "return") return true;
    if (s.kind === "if") stack.push(...s.then, ...(s.else ?? []));
  }
  return false;
}

function emitSteps(
  em: Emitter,
  steps: readonly Step[],
  basePath: string,
  nesting: number,
  parentLevel: number,
): void {
  steps.forEach((step, i) => {
    const path = `${basePath}/${i}`;
    const level = parentLevel + (step.kind !== "comment" && step.disabled === true ? 1 : 0);
    const indent = "  ".repeat(nesting + 1);
    const prefix = indent + DISABLED_PREFIX.repeat(level);
    const startLine = em.out.length + 1;
    const slot = em.lines.length;
    // The conversions of a step are written on lines of its own, never disabled, and lie inside its range.
    const implicit: ImplicitLine[] = [];
    const insert = (conv: Conversion | undefined, at: string): void => {
      if (conv === undefined) return;
      em.out.push(`${at}${implicitText(em, conv.op)}`);
      implicit.push({ line: em.out.length, op: conv.op });
    };
    insert(em.before.get(path), indent);
    em.lines.push({
      path,
      kind: step.kind,
      startLine,
      endLine: startLine,
      disabled: level > 0,
      breakpoint: step.kind !== "comment" && step.breakpoint === true,
    });
    const child = (list: readonly Step[], key: string): void => {
      emitSteps(em, list, `${path}/${key}`, nesting + 1, level);
    };
    switch (step.kind) {
      case "op": {
        const entry = em.index.find(step.op);
        const family =
          entry?.op.slot === undefined
            ? undefined
            : SLOT_FAMILIES[entry.op.slot as keyof typeof SLOT_FAMILIES];
        if (family !== undefined && slotKeys(step)) {
          // The lanes first, then the literals and the op (RECIPES-1.2.md section 6.1). Which lanes there are, and what
          // closes each, is decided by `pipe`.
          const lanes =
            step.pipe === undefined
              ? [
                  { slot: family.slots[0], closer: "] recipe:peek swap" },
                  { slot: family.slots[1], closer: "] recipe:peek nip" },
                ]
              : step.pipe === "right"
                ? [{ slot: "left" as const, closer: "] recipe:peek swap" }]
                : [
                    {
                      slot: family.slots[family.slots[0] === step.pipe ? 1 : 0],
                      closer: "] recipe:peek",
                    },
                  ];
          for (const lane of lanes) {
            em.out.push(`${prefix}[`);
            emitSteps(
              em,
              (step[lane.slot] as { steps: readonly Step[] }).steps,
              `${path}/${lane.slot}/steps`,
              nesting + 1,
              level,
            );
            insert(em.laneEnd.get(`${path}|${lane.slot}`), "  ".repeat(nesting + 2));
            em.out.push(`${prefix}${lane.closer}`);
          }
        }
        em.out.push(prefix + opText(em, step) + annotations(step.hash, step.breakpoint, step.note));
        break;
      }
      case "comment":
        em.out.push(`${prefix}\\ # ${jsonStringLiteral(step.text)}`);
        break;
      case "fork":
        em.out.push(
          `${prefix}recipe:as-bytes ${encodedLiteral(step.split)} ${encodedLiteral(step.join)} [` +
            annotations(undefined, step.breakpoint, step.note),
        );
        child(step.steps, "steps");
        em.out.push(`${prefix}] fork`);
        break;
      case "subsection":
        em.out.push(
          `${prefix}recipe:as-bytes ${stringLiteral(step.pattern)} ${stringLiteral(step.flags ?? "")} ` +
            `${stringLiteral(step.encoding ?? "utf8")} [` +
            annotations(undefined, step.breakpoint, step.note),
        );
        child(step.steps, "steps");
        em.out.push(`${prefix}] recipe:section`);
        break;
      case "if": {
        const test = step.test;
        const [testText, pin] =
          test.kind === "regex"
            ? [
                `${stringLiteral(test.pattern)} ${stringLiteral(test.flags ?? "")} ` +
                  `${stringLiteral(test.encoding ?? "utf8")} recipe:matches`,
                undefined,
              ]
            : [opText(em, test), test.hash];
        // A disabled `if` (level > 0) has nothing enabled inside it, so it keeps recipe:branch.
        const lowered = level === 0 && hasEnabledReturn(step);
        em.out.push(
          (lowered
            ? `${prefix}recipe:as-bytes dup ${testText} [`
            : `${prefix}recipe:as-bytes [ ${testText} ] [`) +
            annotations(pin, step.breakpoint, step.note),
        );
        child(step.then, "then");
        em.out.push(`${prefix}] [`);
        child(step.else ?? [], "else");
        em.out.push(`${prefix}] ${lowered ? "if" : "recipe:branch"}`);
        break;
      }
      case "register":
        em.out.push(`${prefix}[` + annotations(undefined, step.breakpoint, step.note));
        child(step.steps, "steps");
        em.out.push(
          step.keep === true
            ? `${prefix}] recipe:peek ${stringLiteral(step.name)} ${STORE_WORD}`
            : `${prefix}] recipe:peek :> $${step.name}`,
        );
        break;
      case "return":
        em.out.push(`${prefix}core:exit` + annotations(undefined, step.breakpoint, step.note));
        break;
      case "repeat": {
        const settle = step.until !== undefined;
        const count = settle ? (step.max ?? 100) : (step.times ?? 1);
        em.out.push(
          `${prefix}recipe:as-bytes ${count} [` +
            annotations(undefined, step.breakpoint, step.note),
        );
        child(step.steps, "steps");
        em.out.push(`${prefix}] ${settle ? "recipe:settle" : "recipe:repeat"}`);
        break;
      }
    }
    if (em.end !== undefined && nesting === 0 && em.end.path === path) insert(em.end, indent);
    em.lines[slot] = {
      ...(em.lines[slot] as StepLine),
      endLine: em.out.length,
      ...(implicit.length === 0 ? {} : { implicit }),
    };
  });
}

/** `lits qname  \ @implicit`: the conversion word with the defaults of its parameters, in `ParamSpec` order. */
function implicitText(em: Emitter, op: string): string {
  const spec = em.index.find(op)?.op.params ?? [];
  const groups = spec.flatMap((p) =>
    p.default === undefined ? [] : [paramLiteral(p, p.default as ParamValue)],
  );
  return `${[...groups, op].join(" ")}${IMPLICIT_ANNOTATION}`;
}

/** True iff the op step has a slot key, that is a lane or a `pipe` (RECIPES-1.2.md section 4.1). */
function slotKeys(step: OpStep): boolean {
  return (
    step.pipe !== undefined ||
    step.left !== undefined ||
    step.right !== undefined ||
    step.base !== undefined ||
    step.step !== undefined
  );
}

/** The text of an already canonical recipe, and the lines of its steps. */
export function emitRecipe(
  recipe: Recipe,
  catalogue: CatalogueView,
  word: string,
): { text: string; lines: StepLine[] } {
  const plan = planConversions(recipe, catalogue);
  const before = new Map<string, Conversion>();
  const laneEnd = new Map<string, Conversion>();
  let end: Conversion | undefined;
  for (const c of plan) {
    if (c.at === "before") before.set(c.path, c);
    else if (c.at === "lane-end") laneEnd.set(`${c.path}|${c.slot as string}`, c);
    else end = c;
  }
  const em: Emitter = {
    index: opIndex(catalogue),
    out: [HEADER_LINE],
    lines: [],
    before,
    laneEnd,
    end,
  };
  if (recipe.name !== undefined) em.out.push(`\\ name ${jsonStringLiteral(recipe.name)}`);
  if (recipe.description !== undefined) {
    em.out.push(`\\ description ${jsonStringLiteral(recipe.description)}`);
  }
  if (recipe.catalogue !== undefined) {
    em.out.push(`\\ catalogue ${jsonStringLiteral(recipe.catalogue)}`);
  }
  for (const key of Object.keys(recipe.options ?? {}).sort()) {
    em.out.push(
      `\\ option ${jsonStringLiteral(key)} ${JSON.stringify((recipe.options ?? {})[key])}`,
    );
  }
  em.out.push(`: ${word} ( bytes -- any )`);
  emitSteps(em, recipe.steps, "/steps", 0, 0);
  // With no enabled step the conversion at the end belongs to no step: it still runs, on the input.
  if (end !== undefined && end.path === "") em.out.push(`  ${implicitText(em, end.op)}`);
  em.out.push(";");
  return { text: `${em.out.join("\n")}\n`, lines: em.lines };
}

function optionIssue(message: string, constraint: string): CompileOutcome {
  const issue: RecipeIssue = {
    code: "bad-value",
    severity: "error",
    path: "",
    message,
    detail: { constraint },
  };
  return { ok: false, issues: [issue] };
}

/**
 * Validates (pins per `options.pins`, default `"warn"`), then emits the canonical text of the canonical
 * recipe. Never throws.
 */
export function compileRecipe(
  recipe: unknown,
  catalogue: CatalogueView,
  options?: CompileOptions,
): CompileOutcome {
  try {
    const word = options?.word ?? DEFAULT_RECIPE_WORD;
    const vocab = options?.vocab ?? DEFAULT_RECIPE_VOCAB;
    if (!isWordName(word) || isReservedWord(word)) {
      return optionIssue("the word option is not a usable word name", "word name");
    }
    if (!isVocabName(vocab))
      return optionIssue("the vocab option is not a vocabulary name", "vocab name");
    const checked = validateRecipe(recipe, catalogue, { pins: options?.pins ?? "warn" });
    if (!checked.ok) return { ok: false, issues: checked.issues };
    const { text, lines } = emitRecipe(canonicalRecipe(checked.recipe, catalogue), catalogue, word);
    return { ok: true, text, word: `${vocab}:${word}`, lines, issues: checked.issues };
  } catch {
    // Only a broken catalogue can get here: the recipe itself is validated first.
    return optionIssue("the pipeline could not be compiled", "compiler");
  }
}
