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
// Pointer drag and drop shared by the operations pane (source) and the recipe pane (source and
// target), UI.md section 3.3. It works across shadow roots, needs no HTML5 DnD (which has no touch
// support and poor keyboard story), and never moves the real element: a ghost label follows the
// pointer. Keyboard users do not use this module; each pane offers its own keyboard route.
import type { Recipe, SlotName, Step } from "@forge/recipe";
import { canPlace, getStep, isWithin } from "./recipe-ops.js";
import type { ListPath, StepPath } from "./recipe-ops.js";

/**
 * What a drag carries (RELIX-LANES.md section 4.1): an operation from the drawer, a table (the source step an
 * input tab or a saved relation makes), an existing step by its path, or the "data above" chip of a step.
 */
export type DragPayload =
  | { readonly type: "op"; readonly op: string }
  | { readonly type: "table"; readonly step: Step; readonly label: string }
  | { readonly type: "step"; readonly path: StepPath }
  | { readonly type: "pipe"; readonly path: StepPath };

/**
 * Whether a drag payload may be dropped into a list of the recipe. An operation goes anywhere. A step
 * may not go into itself or below itself, and a `return` (or a block holding one) may only go to the
 * root list or an `if` branch reached through `if` branches (RECIPES-1.1.md section 3.2). Pointer drops
 * offer a lane only when this is true; the keyboard route uses the same rule (`canPlace`).
 */
export function canDropOn(recipe: Recipe, payload: DragPayload, listPath: ListPath): boolean {
  if (payload.type === "op" || payload.type === "table") return true;
  if (payload.type === "pipe") return false;
  if (isWithin(listPath, payload.path)) return false;
  const step = getStep(recipe, payload.path);
  return step === undefined ? false : canPlace(step, listPath);
}

/**
 * Whether a slot box (a whole slot, not one gap in its lane) is a target for the payload (section 4.2). An
 * operation, a table or a step is taken there, and the action says why when the drop is refused (the piped slot,
 * a step's own slot). The `pipe` chip is taken only by the other slot of its own step: that is Swap sides.
 */
export function canDropOnSlot(
  recipe: Recipe,
  payload: DragPayload,
  stepPath: StepPath,
  slot: SlotName,
): boolean {
  const owner = getStep(recipe, stepPath);
  if (owner === undefined || owner.kind !== "op") return false;
  if (payload.type === "pipe") return payload.path === stepPath && owner.pipe !== slot;
  return true;
}

export interface PointerPosition {
  readonly x: number;
  readonly y: number;
}

export interface DropTarget {
  /** Hit-testing uses this element's box. Targets deeper in the tree win. */
  readonly element: Element;
  accepts(payload: DragPayload): boolean;
  /** Pointer is over the target (called on every move). Show the drop indicator here. */
  onOver?(payload: DragPayload, at: PointerPosition): void;
  /** Pointer left the target, or the drag ended or was cancelled. Hide the indicator. */
  onLeave?(): void;
  onDrop(payload: DragPayload, at: PointerPosition): void;
}

const targets = new Set<DropTarget>();
let active: { payload: DragPayload } | null = null;
const listeners = new Set<(payload: DragPayload | null) => void>();

export function registerDropTarget(target: DropTarget): () => void {
  targets.add(target);
  return () => {
    targets.delete(target);
  };
}

/** The payload being dragged, or null. */
export function activeDrag(): DragPayload | null {
  return active?.payload ?? null;
}

/** Be told when a drag starts (payload) and ends (null), e.g. to highlight possible drop zones. */
export function onDragChange(listener: (payload: DragPayload | null) => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/** Elements under a point, innermost first, looking through open shadow roots. */
const hoverListeners = new Set<(element: Element | null) => void>();

/**
 * Called with the element of the drop target that the pointer is over, each time it changes, and with null when it
 * leaves every target or the drag ends. Only targets that accept the payload count. The operations pane reads the
 * lane or slot box from the element to judge fit at the insertion point (RELIX-LANES.md section 6, RL5).
 */
export function onDragHover(listener: (element: Element | null) => void): () => void {
  hoverListeners.add(listener);
  return () => {
    hoverListeners.delete(listener);
  };
}

export function deepElementsFromPoint(
  x: number,
  y: number,
  start: Document | ShadowRoot = document,
): Element[] {
  const out: Element[] = [];
  // Chromium's `ShadowRoot.elementsFromPoint` returns the shadow host itself, which would recurse
  // forever: visit each root once and list each element once.
  const seen = new Set<Node>();
  const visit = (root: Document | ShadowRoot): void => {
    if (seen.has(root)) return;
    seen.add(root);
    for (const el of root.elementsFromPoint(x, y)) {
      if (el.shadowRoot !== null) visit(el.shadowRoot);
      if (!out.includes(el)) out.push(el);
    }
  };
  visit(start);
  return out;
}

export interface BeginDragOptions {
  /** Pixels the pointer must travel before a click becomes a drag. Default 5. */
  threshold?: number;
  /** Called once when the drag really starts (after the threshold). */
  onStart?(): void;
  /** Called when it ends, dropped or not. */
  onEnd?(dropped: boolean): void;
}

/**
 * Call from a `pointerdown` handler on the draggable. If the pointer moves past the threshold the
 * drag starts; otherwise the gesture stays an ordinary click. Escape cancels.
 */
export function beginPointerDrag(
  event: PointerEvent,
  payload: DragPayload,
  label: string,
  options: BeginDragOptions = {},
): void {
  if (event.button !== 0 || active !== null) return;
  const threshold = options.threshold ?? 5;
  const startX = event.clientX;
  const startY = event.clientY;
  let started = false;
  let ghost: HTMLElement | null = null;
  let over: DropTarget | null = null;

  const pick = (x: number, y: number): DropTarget | null => {
    const stack = deepElementsFromPoint(x, y);
    for (const el of stack) {
      for (const t of targets) if (t.element === el && t.accepts(payload)) return t;
    }
    return null;
  };

  const move = (e: PointerEvent): void => {
    if (!started) {
      if (Math.hypot(e.clientX - startX, e.clientY - startY) < threshold) return;
      started = true;
      active = { payload };
      ghost = document.createElement("div");
      ghost.className = "forge-drag-ghost";
      ghost.textContent = label;
      ghost.setAttribute("aria-hidden", "true");
      document.body.append(ghost);
      document.body.classList.add("forge-dragging");
      options.onStart?.();
      for (const l of listeners) l(payload);
    }
    ghost?.style.setProperty("transform", `translate(${e.clientX + 12}px, ${e.clientY + 12}px)`);
    const next = pick(e.clientX, e.clientY);
    if (next !== over) {
      over?.onLeave?.();
      over = next;
      for (const l of hoverListeners) l(next?.element ?? null);
    }
    over?.onOver?.(payload, { x: e.clientX, y: e.clientY });
  };

  const finish = (e: PointerEvent | null, cancelled: boolean): void => {
    window.removeEventListener("pointermove", move);
    window.removeEventListener("pointerup", up);
    window.removeEventListener("pointercancel", cancel);
    window.removeEventListener("keydown", key, true);
    let dropped = false;
    if (started) {
      ghost?.remove();
      document.body.classList.remove("forge-dragging");
      const target = over;
      over = null;
      target?.onLeave?.();
      if (!cancelled && target !== null && e !== null) {
        target.onDrop(payload, { x: e.clientX, y: e.clientY });
        dropped = true;
      }
      active = null;
      for (const l of hoverListeners) l(null);
      for (const l of listeners) l(null);
      options.onEnd?.(dropped);
      // The click that follows pointerup must not activate the dragged element.
      window.addEventListener("click", (c) => c.stopPropagation(), { capture: true, once: true });
    }
  };
  const up = (e: PointerEvent): void => finish(e, false);
  const cancel = (): void => finish(null, true);
  const key = (e: KeyboardEvent): void => {
    if (e.key === "Escape") {
      e.preventDefault();
      finish(null, true);
    }
  };

  window.addEventListener("pointermove", move);
  window.addEventListener("pointerup", up);
  window.addEventListener("pointercancel", cancel);
  window.addEventListener("keydown", key, true);
}
