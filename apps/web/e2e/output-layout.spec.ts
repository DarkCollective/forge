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

// The footer of the Output pane never prints over what is above it: the pane scrolls instead. Each case is checked in a
// short wide window and at 375 px, by the boxes of `.content`, of what is in it and of `.footer`.
import { encodeShare } from "@forge/recipe";
import type { Recipe } from "@forge/recipe";
import type { Page } from "@playwright/test";
import { addOpByKeyboard, cards, expect, openApp, test } from "./fixtures";

const WINDOWS = [
  { name: "a short wide window", width: 1211, height: 520, compact: false },
  { name: "375 px", width: 375, height: 560, compact: true },
] as const;

type Step = Record<string, unknown>;
const op = (name: string, more: Step = {}): Step => ({ kind: "op", op: name, ...more });

const LINES = Array.from({ length: 300 }, (_, i) => `line ${String(i)}`).join("\n");
const TABLE = JSON.stringify({
  columns: [{ name: "id", type: "int" }],
  rows: Array.from({ length: 100 }, (_, i) => [i + 1]),
});

async function open(page: Page, steps: Step[], text: string, count = steps.length): Promise<void> {
  const recipe = { forge: 1, steps } as unknown as Recipe;
  const enc = await encodeShare({ recipe, input: new TextEncoder().encode(text) });
  if (!enc.ok) throw new Error(enc.error.message);
  await openApp(page, `#${enc.fragment}`);
  await expect(cards(page)).toHaveCount(count);
}

const output = (page: Page) => page.locator("forge-output");

/** Waits for the result, then shows the Output pane (a tab in the compact layout). */
async function show(page: Page, compact: boolean, ready: string): Promise<void> {
  if (compact) await page.getByRole("tab", { name: "Output", exact: true }).click();
  await expect(output(page).locator(ready).first()).toBeVisible();
  await expect(output(page).locator(".pill.stale")).toHaveCount(0);
}

interface Layout {
  readonly spill: number;
  readonly gap: number;
  readonly flat: string[];
  readonly paneOverflow: number;
}

function layout(page: Page): Promise<Layout> {
  return output(page).evaluate((host) => {
    const root = host.shadowRoot as ShadowRoot;
    const pane = root.querySelector(".pane-body") as HTMLElement;
    const content = root.querySelector(".content") as HTMLElement;
    const footer = root.querySelector(".footer") as HTMLElement;
    return {
      // what `.content` holds beyond its own box, which would be drawn over the footer
      spill: content.scrollHeight - content.clientHeight,
      gap: footer.getBoundingClientRect().top - content.getBoundingClientRect().bottom,
      flat: [...content.children]
        .filter((c) => c.getBoundingClientRect().height === 0)
        .map((c) => c.tagName),
      paneOverflow: pane.scrollHeight - pane.clientHeight,
    };
  });
}

async function expectClear(page: Page): Promise<void> {
  await expect
    .poll(async () => {
      const l = await layout(page);
      return l.spill <= 1 && l.gap >= 0 && l.flat.length === 0 ? "clear" : JSON.stringify(l);
    })
    .toBe("clear");
}

/** Scrolls the pane to its end and expects the footer and the end of `last` to be inside it. */
async function expectEndReached(page: Page, last: string): Promise<void> {
  const pane = output(page).locator(".pane-body");
  await pane.evaluate((el) => {
    el.scrollTop = el.scrollHeight;
  });
  const box = (await pane.boundingBox())!;
  const end = (await output(page).locator(last).boundingBox())!;
  const footer = (await output(page).locator(".footer").boundingBox())!;
  expect(end.y + end.height).toBeLessThanOrEqual(footer.y + 0.5);
  expect(footer.y + footer.height).toBeLessThanOrEqual(box.y + box.height + 0.5);
}

for (const w of WINDOWS) {
  test.describe(`output layout in ${w.name}`, () => {
    test.use({ viewport: { width: w.width, height: w.height } });

    test("a long error with a long partial output", async ({ page }) => {
      await open(page, [op("hex:decode")], LINES);
      await show(page, w.compact, ".error-panel .partial");
      await expectClear(page);
      await expectEndReached(page, ".error-panel");
    });

    test("an error with a list of pipeline problems", async ({ page }) => {
      await openApp(page);
      for (let i = 0; i < 8; i++) {
        // Each step lacks its required path, so the run lists one problem for each.
        if (w.compact) await page.getByRole("tab", { name: "Operations", exact: true }).click();
        await addOpByKeyboard(page, "value:get");
      }
      await show(page, w.compact, ".error-panel .issues");
      await expectClear(page);
      await expectEndReached(page, ".error-panel");
    });

    test("long text, and its hex view", async ({ page }) => {
      await open(page, [], LINES);
      await show(page, w.compact, "pre.text");
      await expectClear(page);
      const scrolls = (selector: string) =>
        output(page)
          .locator(selector)
          .evaluate((el) => el.scrollHeight > el.clientHeight && el.clientHeight > 0);
      expect(await scrolls("pre.text")).toBe(true);
      await output(page).getByRole("button", { name: "Hex", exact: true }).click();
      await expect(output(page).locator("forge-hex-view .row").first()).toBeVisible();
      await expectClear(page);
      expect(await scrolls("forge-hex-view .scroller")).toBe(true);
    });

    test("a tree", async ({ page }) => {
      await open(
        page,
        [op("value:from-json")],
        JSON.stringify(Array.from({ length: 40 }, (_, i) => i)),
      );
      await show(page, w.compact, "ul.tree");
      await expectClear(page);
      await expectEndReached(page, "ul.tree");
    });

    test("a table", async ({ page }) => {
      await open(page, [op("table:from-text")], TABLE);
      await show(page, w.compact, "[role=grid]");
      await expectClear(page);
      await expectEndReached(page, "[role=grid]");
    });

    test("the registers and the data at a pause", async ({ page }) => {
      await open(
        page,
        [
          { kind: "register", name: "t", steps: [op("table:from-text")] },
          op("table:from-text"),
          op("table:to-csv", { breakpoint: true }),
        ],
        TABLE,
        4,
      );
      await page.getByRole("button", { name: "Debug", exact: true }).click();
      await page.getByRole("button", { name: "Run", exact: true }).click();
      await show(page, w.compact, "section[aria-labelledby=paused-title] [role=grid]");
      await expectClear(page);
      await output(page).locator("section[aria-labelledby=regs-title] summary").click();
      await expectClear(page);
    });

    // A viewer whose host shrinks with the pane and scrolls inside, as the matrix viewer of the math pack does.
    test("a viewer that scrolls inside itself", async ({ page }) => {
      await open(page, [op("table:from-text")], TABLE);
      await show(page, w.compact, "[role=grid]");
      await output(page).evaluate(() => {
        const Output = customElements.get("forge-output") as unknown as {
          registerViewer(viewer: unknown): void;
        };
        Output.registerViewer({
          kind: "table",
          noun: "table",
          render(): HTMLElement {
            const host = document.createElement("div");
            host.className = "shrinks";
            const sheet = new CSSStyleSheet();
            sheet.replaceSync(
              ":host { display: flex; flex-direction: column; min-height: 8rem; }" +
                "div { overflow: auto; min-height: 0; max-height: 28rem; }",
            );
            const root = host.attachShadow({ mode: "open" });
            root.adoptedStyleSheets = [sheet];
            const region = document.createElement("div");
            region.tabIndex = 0;
            for (let i = 0; i < 100; i++) {
              const p = document.createElement("p");
              p.textContent = `row ${String(i)}`;
              region.append(p);
            }
            root.append(region);
            return host;
          },
        });
      });
      const region = output(page).locator(".shrinks > div");
      await expect(region).toBeVisible();
      await expectClear(page);
      expect(await region.evaluate((el) => el.scrollHeight > el.clientHeight)).toBe(true);
      const host = (await output(page).locator(".shrinks").boundingBox())!;
      const inner = (await region.boundingBox())!;
      expect(inner.y + inner.height).toBeLessThanOrEqual(host.y + host.height + 0.5);
    });
  });
}

test.describe("output layout in a tall window", () => {
  test.use({ viewport: { width: 1400, height: 1200 } });

  test("long text and hex scroll inside their own region, not the pane", async ({ page }) => {
    await open(page, [], LINES);
    await show(page, false, "pre.text");
    await expectClear(page);
    expect((await layout(page)).paneOverflow).toBeLessThanOrEqual(0);
    await output(page).getByRole("button", { name: "Hex", exact: true }).click();
    await expect(output(page).locator("forge-hex-view .row").first()).toBeVisible();
    await expectClear(page);
    expect((await layout(page)).paneOverflow).toBeLessThanOrEqual(0);
  });
});
