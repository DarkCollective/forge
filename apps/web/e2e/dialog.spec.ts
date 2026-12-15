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
// D1: a native dialog's `close` event comes as its own task, after the state may have named the dialog again.
import { test, expect, openApp } from "./fixtures";

const flDialog = "forge-fl-dialog dialog";

test("a late close event of a dialog that was closed and reopened does not close the new one", async ({
  page,
}) => {
  await openApp(page);
  await page.getByRole("button", { name: "View FL" }).click();
  await expect(page.locator(`${flDialog}[open]`)).toBeVisible();

  // close and open again inside one task: the close event of the first close is delivered after the reopen
  const stillOpen = await page.evaluate(async () => {
    const host = document.querySelector("forge-app")?.shadowRoot?.querySelector("forge-fl-dialog");
    const dlg = host?.shadowRoot?.querySelector("dialog");
    const close = dlg?.querySelector("header button") as HTMLButtonElement;
    const buttons: HTMLButtonElement[] = [];
    const collect = (root: ParentNode): void => {
      for (const el of root.querySelectorAll("*")) {
        if (el instanceof HTMLButtonElement && el.textContent?.trim() === "View FL")
          buttons.push(el);
        if (el.shadowRoot) collect(el.shadowRoot);
      }
    };
    collect(document);
    close.click();
    await (host as unknown as { updateComplete: Promise<boolean> }).updateComplete;
    buttons[0]?.click();
    await (host as unknown as { updateComplete: Promise<boolean> }).updateComplete;
    const openNow = dlg?.open === true;
    await new Promise((r) => setTimeout(r, 200));
    return { openNow, openAfter: dlg?.open === true };
  });
  expect(stillOpen).toEqual({ openNow: true, openAfter: true });
  await expect(page.locator(`${flDialog}[open]`)).toBeVisible();

  // a genuine close after the reopen still closes, by the button and by Escape
  await page.locator(flDialog).getByRole("button", { name: "Close" }).click();
  await expect(page.locator(`${flDialog}[open]`)).toHaveCount(0);
  await page.getByRole("button", { name: "View FL" }).click();
  await expect(page.locator(`${flDialog}[open]`)).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.locator(`${flDialog}[open]`)).toHaveCount(0);
  // and the state agrees: it can be opened again
  await page.getByRole("button", { name: "View FL" }).click();
  await expect(page.locator(`${flDialog}[open]`)).toBeVisible();
});
