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
// The Tree view's model and layout (RELIX-LANES.md section 5.2, UI-TOOLKIT.md section 4.6): a pure function of the
// recipe, with no DOM and no store. The recipe is drawn as a query plan: sources at the top, the result at the bottom.
// A step is a node. A unary node has one child, the step above it in its lane. A slot step has one child per slot: the
// piped slot continues up its own lane, and every other slot continues up its slot lane, or is a placeholder node when
// it is empty. The root is the last step of the main line.
//
// Placement is a depth-first layout with a fixed column width. A leaf takes the next column; any other node takes the
// column of the child that continues its own lane (the one above it), so the main line runs straight down one column.
// A node's row is its height above the leaves, so every source sits in the top row. No two nodes share a cell, because
// each leaf column belongs to exactly one chain of such nodes.
import { SLOT_FAMILIES } from "@forge/recipe";
import type { Recipe, SlotName, Step } from "@forge/recipe";
import { childLists, childPath } from "../../state/recipe-ops.js";
import type { StepPath } from "../../state/recipe-ops.js";
import { familyOf } from "../../state/slot-normal.js";
import type { SlotFamilyKey, SlotOf } from "../../state/slot-normal.js";

// ---- geometry (CSS pixels; the component sets these through the CSSOM) -----------------------

/** The line under the operator that holds the output columns or why they are not known (UI-TOOLKIT.md section 4.6.1). */
export const LINE_H = 32;
/** The node box: the operator, its sockets and actions, and the columns line. */
export const NODE_W = 200;
export const NODE_H = 144 + LINE_H;
export const COL_W = 224;
/** The distance between rows of nodes: a node, and the 40 px of connector between it and the next. */
export const ROW_H = NODE_H + 40;
export const PAD = 16;

// ---- the model ------------------------------------------------------------------------------

export type NodeKind = "step" | "placeholder";

/** One node of the plan, before placement. */
export interface PlanNode {
  /** The step's path, or `<step path>|<slot>` for a placeholder. Unique in a plan. */
  readonly id: string;
  readonly kind: NodeKind;
  /** The step's path; for a placeholder, the path of the slot step that owns it. */
  readonly path: StepPath;
  /** The step, or undefined for a placeholder. */
  readonly step: Step | undefined;
  /** For a placeholder, the slot that is empty. */
  readonly slot: SlotName | undefined;
  /** The slot family of a slot step. */
  readonly family: SlotFamilyKey | undefined;
  /** The slot that holds the pipe, when the step has one. */
  readonly pipe: SlotName | undefined;
  /** Children in display order. */
  readonly children: readonly PlanChild[];
  /** True for a step of the main line (the root list). */
  readonly main: boolean;
  /** The number of steps inside a container block (fork, condition, repeat, subsection) that the plan does not open. */
  readonly inside: number;
}

/** A child of a node, and the socket (slot) of the parent that it feeds, for a slot step. */
export interface PlanChild {
  readonly id: string;
  readonly slot: SlotName | undefined;
  /** True when this child is the step above in the same lane. */
  readonly above: boolean;
}

export interface Plan {
  /** The last step of the main line, or null for an empty recipe. */
  readonly root: string | null;
  readonly nodes: ReadonlyMap<string, PlanNode>;
}

/** Placeholder id of an empty slot of the step at `path`. */
export const placeholderId = (path: StepPath, slot: SlotName): string => `${path}|${slot}`;

/** The plan of a recipe. `slotOf` is the catalogue's slot parameter of an op, as the tree actions take it. */
export function buildPlan(recipe: Recipe, slotOf?: SlotOf): Plan {
  const nodes = new Map<string, PlanNode>();

  // One lane, from its first step to its last, so that each node knows the one before it. Returns the id of the last
  // step, which is the top of the lane's subtree, or null for an empty lane.
  function buildList(listPath: string, steps: readonly Step[]): string | null {
    let below: string | null = null;
    for (let i = 0; i < steps.length; i += 1) {
      const step = steps[i] as Step;
      const path = childPath(listPath, i);
      const family = step.kind === "op" ? familyOf(step, slotOf) : undefined;
      const children: PlanChild[] = [];
      let pipe: SlotName | undefined;
      if (family !== undefined && step.kind === "op") {
        pipe = step.pipe;
        for (const slot of SLOT_FAMILIES[family].slots) {
          if (pipe === slot) {
            if (below !== null) children.push({ id: below, slot, above: true });
            continue;
          }
          const top = buildList(`${path}/${slot}/steps`, step[slot]?.steps ?? []);
          if (top !== null) {
            children.push({ id: top, slot, above: false });
            continue;
          }
          const id = placeholderId(path, slot);
          nodes.set(id, {
            id,
            kind: "placeholder",
            path,
            step: undefined,
            slot,
            family: undefined,
            pipe: undefined,
            children: [],
            main: false,
            inside: 0,
          });
          children.push({ id, slot, above: false });
        }
      } else if (below !== null) {
        children.push({ id: below, slot: undefined, above: true });
      }
      const inside =
        family === undefined ? childLists(step, path).reduce((n, l) => n + l.steps.length, 0) : 0;
      nodes.set(path, {
        id: path,
        kind: "step",
        path,
        step,
        slot: undefined,
        family,
        pipe,
        children,
        main: listPath === "/steps",
        inside,
      });
      below = path;
    }
    return below;
  }

  return { root: buildList("/steps", recipe.steps), nodes };
}

// ---- layout ---------------------------------------------------------------------------------

/** A node with its place. */
export interface TreeNode {
  readonly node: PlanNode;
  readonly id: string;
  /** 1 for the root, 2 for its children, and so on (`aria-level`). */
  readonly level: number;
  /** Position among its parent's visible children, from 1 (`aria-posinset`), and how many there are (`aria-setsize`). */
  readonly posInSet: number;
  readonly setSize: number;
  /** The parent's id, or null for the root. */
  readonly parent: string | null;
  /** The ids of the visible children, in display order. */
  readonly children: readonly string[];
  /** The number of nodes below this one that are hidden because it is closed. */
  readonly hidden: number;
  /** True when the node has inputs, shown or hidden (`aria-expanded` is set only then). */
  readonly expandable: boolean;
  readonly expanded: boolean;
  readonly col: number;
  readonly row: number;
  /** Top-left corner of the node box. */
  readonly x: number;
  readonly y: number;
}

/** One line between a child and the node it feeds. */
export interface TreeEdge {
  readonly from: string;
  readonly to: string;
  /** The socket of `to` it enters: a slot of a slot step, or undefined for a unary node. */
  readonly slot: SlotName | undefined;
  /** True for the main line: the step above, in the root list. It is drawn thick. */
  readonly main: boolean;
  /** An SVG path, from the bottom of the child to the top of the parent. */
  readonly d: string;
}

export interface TreeLayout {
  /** The visible nodes in tree order: the root first, then each node's children in display order, depth first. */
  readonly nodes: readonly TreeNode[];
  readonly edges: readonly TreeEdge[];
  readonly width: number;
  readonly height: number;
}

export const EMPTY_LAYOUT: TreeLayout = { nodes: [], edges: [], width: 0, height: 0 };

/** The horizontal offset of a socket from the centre of its node: the first slot is on the left, the second on the right. */
export function socketOffset(index: number, sockets: number): number {
  return sockets < 2 ? 0 : index === 0 ? -NODE_W / 4 : NODE_W / 4;
}

/** The number of nodes below `id` in a plan, whatever is open. */
function countBelow(plan: Plan, id: string): number {
  let n = 0;
  const stack = (plan.nodes.get(id) as PlanNode).children.map((c) => c.id);
  while (stack.length > 0) {
    const next = stack.pop() as string;
    n += 1;
    for (const c of (plan.nodes.get(next) as PlanNode).children) stack.push(c.id);
  }
  return n;
}

/**
 * Place a plan. `closed` holds the ids of the nodes whose inputs are hidden; a closed node is a leaf for the layout and
 * says how many nodes it hides. The same plan and the same closed set always give the same layout.
 */
export function layoutPlan(plan: Plan, closed: ReadonlySet<string> = new Set()): TreeLayout {
  if (plan.root === null) return EMPTY_LAYOUT;
  const order: TreeNode[] = [];
  const byId = new Map<string, TreeNode>();
  let nextCol = 0;

  // Placement is post-order (a node needs its children's columns), but the nodes are recorded in pre-order.
  function visit(
    id: string,
    level: number,
    parent: string | null,
    posInSet: number,
    setSize: number,
  ): { col: number; row: number } {
    const node = plan.nodes.get(id) as PlanNode;
    const at = order.length;
    order.push(undefined as unknown as TreeNode);
    const open = !closed.has(id);
    const kids = open ? node.children : [];
    const placed = kids.map((c, i) => visit(c.id, level + 1, id, i + 1, kids.length));
    let col: number;
    let row = 0;
    if (placed.length === 0) {
      col = nextCol;
      nextCol += 1;
    } else {
      // The child that continues the lane, else the first one: the main line stays in one column.
      const spine = Math.max(
        0,
        kids.findIndex((c) => c.above),
      );
      col = (placed[spine] as { col: number }).col;
      row = 1 + Math.max(...placed.map((p) => p.row));
    }
    const placedNode: TreeNode = {
      node,
      id,
      level,
      posInSet,
      setSize,
      parent,
      children: kids.map((c) => c.id),
      hidden: open ? 0 : countBelow(plan, id),
      expandable: node.children.length > 0,
      expanded: open,
      col,
      row,
      x: PAD + col * COL_W,
      y: PAD + row * ROW_H,
    };
    order[at] = placedNode;
    byId.set(id, placedNode);
    return { col, row };
  }
  visit(plan.root, 1, null, 1, 1);

  const edges: TreeEdge[] = [];
  let maxRow = 0;
  for (const parent of order) {
    maxRow = Math.max(maxRow, parent.row);
    const links = parent.node.children;
    for (const childId of parent.children) {
      const child = byId.get(childId) as TreeNode;
      const link = links.find((c) => c.id === childId) as PlanChild;
      const x1 = child.x + NODE_W / 2;
      const y1 = child.y + NODE_H;
      const family = parent.node.family;
      const index =
        family === undefined ? 0 : SLOT_FAMILIES[family].slots.indexOf(link.slot as SlotName);
      const x2 = parent.x + NODE_W / 2 + socketOffset(index, family === undefined ? 1 : 2);
      const y2 = parent.y;
      const bend = y2 - (ROW_H - NODE_H) / 2;
      edges.push({
        from: childId,
        to: parent.id,
        slot: link.slot,
        main: link.above && child.node.main && parent.node.main,
        d: x1 === x2 ? `M ${x1} ${y1} V ${y2}` : `M ${x1} ${y1} V ${bend} H ${x2} V ${y2}`,
      });
    }
  }
  return {
    nodes: order,
    edges,
    width: PAD * 2 + (nextCol - 1) * COL_W + NODE_W,
    height: PAD * 2 + maxRow * ROW_H + NODE_H,
  };
}

/** The plan of a recipe, placed. */
export function layoutRecipe(
  recipe: Recipe,
  slotOf?: SlotOf,
  closed: ReadonlySet<string> = new Set(),
): TreeLayout {
  return layoutPlan(buildPlan(recipe, slotOf), closed);
}
