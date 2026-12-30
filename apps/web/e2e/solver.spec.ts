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
import type { Locator, Page } from "@playwright/test";
import { audit } from "./audit";
import { expect, openApp, test } from "./fixtures";

const levels = (page: Page): Locator => page.locator("forge-console .levels li");

/** The solver form, with its packs on. */
async function openSolver(page: Page): Promise<Locator> {
  await openApp(page);
  await page.getByRole("button", { name: "Open the calculator" }).click();
  await expect(page.locator("forge-console [role=log]")).toContainText("Console ready");
  await page.getByRole("button", { name: "Solver", exact: true }).click();
  const form = page.getByRole("region", { name: "Solver" });
  await expect(form.getByLabel("Equation", { exact: true })).toBeFocused();
  return form;
}

const solve = (form: Locator, name: string): Promise<void> =>
  form.getByRole("button", { name: `Solve for ${name}`, exact: true }).click();

test("an equation of the library is solved for one variable, then for another", async ({
  page,
}) => {
  const form = await openSolver(page);
  await form.getByLabel("Equation", { exact: true }).selectOption("kin-velocity");
  await expect(form).toContainText("the acceleration is constant");
  await form.getByLabel(/^v0:/).fill("3");
  await form.getByLabel(/^a:/).fill("2");
  await form.getByLabel(/^t:/).fill("4");
  await solve(form, "v");
  const answers = form.getByRole("group", { name: "Answers" });
  await expect(answers).toContainText("v = 11[m/s]");
  await expect(answers.getByRole("listitem")).toBeInViewport();
  await expect(form.getByLabel(/^v:/)).toHaveValue("11[m/s]");

  await form.getByLabel(/^a:/).fill("4");
  await expect(answers).toBeEmpty();
  await solve(form, "t");
  await expect(answers).toContainText("t = 2[s]");
  await form.getByRole("button", { name: "Put 2[s] on the stack" }).click();
  await expect(levels(page)).toHaveText([/1:\s*2\.0\[s\]/]);
  await audit(page, "the solver with an answer");

  // Take copies the stack into a field, and a unit that does not fit is said.
  await form.getByRole("button", { name: "Take level 1 of the stack for a" }).click();
  await expect(form.getByLabel(/^a:/)).toHaveValue("2.0[s]");
  await solve(form, "v");
  await expect(form.getByRole("alert")).toContainText("dimensions");
});

test("the list of equations is narrowed by words", async ({ page }) => {
  const form = await openSolver(page);
  const list = form.getByLabel("Equation", { exact: true });
  await list.selectOption("kin-velocity");
  await form.getByLabel("Find", { exact: true }).fill("cantilever load END");
  await expect(form.getByRole("status")).toContainText("in the list");
  await expect(list.locator("option[value=bm-cantilever-end]")).toBeAttached();
  await expect(list.locator("option[value=bm-column]")).toHaveCount(0);
  await expect(list).toHaveValue("kin-velocity");
  await list.selectOption("bm-cantilever-end");
  await form.getByLabel(/^P:/).fill("500");
  await form.getByLabel(/^L:/).fill("2");
  await form.getByLabel(/^Ey:/).fill("11[GPa]");
  await form.getByLabel(/^Ia:/).fill("4e-6");
  await solve(form, "dfl");
  const answers = form.getByRole("group", { name: "Answers" });
  await expect(answers).toContainText("dfl = 0.0303");
  await page.getByLabel("Numbers", { exact: true }).selectOption("engineering");
  await expect(answers).toContainText("dfl = 30.30e-3[m]");
  await audit(page, "the solver with a narrowed list");
  await form.getByLabel("Find", { exact: true }).fill("");
  await expect(list.locator("option[value=bm-column]")).toBeAttached();
});

test("a written equation gives exact answers, letters, and a search from the guess", async ({
  page,
}) => {
  const form = await openSolver(page);
  const written = form.getByLabel("Write it");
  const answers = form.getByRole("group", { name: "Answers" });
  await written.fill("x^2 = 2*x + a");
  await written.press("Enter");
  await solve(form, "a");
  await expect(answers).toContainText("x^2");
  await form.getByLabel("a", { exact: true }).fill("1");
  await solve(form, "x");
  await expect(answers.getByRole("listitem")).toHaveText([
    /x =\s+1-sqrt\(2\) ≈ -0\.414/,
    /≈ 2\.414/,
  ]);
  await form.getByRole("button", { name: "Put 1+sqrt(2) on the stack" }).click();
  await expect(levels(page)).toHaveCount(1);

  await written.fill("cos(x) = x");
  await written.press("Enter");
  await expect(form.getByLabel("a", { exact: true })).toHaveCount(0);
  await solve(form, "x");
  await expect(answers).toContainText("x = 0.73908513321516");
  await expect(answers).toContainText("Approximate");

  await written.fill("a = b = c");
  await written.press("Enter");
  await expect(form.getByRole("alert")).toContainText("write one equation");
});

test("a field takes a variable, and an answer is stored as one that a formula fills in", async ({
  page,
}) => {
  const form = await openSolver(page);
  const prompt = page.locator("forge-console input#cmd");
  await prompt.fill('{ 1 2 } "list" sto "2[m/s^2]" "acc" sto 3 "v0" sto');
  await prompt.press("Enter");
  await form.getByLabel("Equation", { exact: true }).selectOption("kin-velocity");
  const pick = form.getByLabel("Fill a from a variable");
  await expect(pick.locator("option")).toHaveText(["Variable", /^\s*acc = /, /^\s*v0 = 3/]);
  await pick.selectOption("acc");
  await expect(form.getByLabel(/^a:/)).toHaveValue(/^2/);
  await form.getByLabel("Fill v0 from a variable").selectOption("v0");
  await form.getByLabel(/^t:/).fill("4");
  await solve(form, "v");
  await expect(form.getByRole("group", { name: "Answers" })).toContainText("v = 11");

  await form.getByRole("button", { name: "Store v as a variable" }).click();
  const name = form.getByLabel("Store as");
  await expect(name).toHaveValue("v");
  await expect(name).toBeInViewport({ ratio: 1 });
  await name.fill("2x");
  await name.press("Enter");
  await expect(form.getByRole("alert")).toContainText("cannot name a variable");
  await audit(page, "storing an answer");
  await name.fill("speed");
  await name.press("Enter");
  await expect(form).toContainText("Stored as speed.");
  await expect(form.getByRole("button", { name: "Store v as a variable" })).toBeFocused();

  await prompt.fill('"speed*T" algebra:fill-in');
  await prompt.press("Enter");
  await expect(levels(page).last()).toContainText("[m/s]*T");
});

test("without its pack the form offers to turn it on", async ({ page }) => {
  await openApp(page);
  await page.keyboard.press("Alt+5");
  await page.getByRole("button", { name: "Solver", exact: true }).click();
  const form = page.getByRole("region", { name: "Solver" });
  await form.getByRole("button", { name: "Turn on the equation library" }).click();
  await expect(form.getByLabel("Equation", { exact: true })).toBeVisible();
});

test("on a phone the head of the console fits, and the answer is in view", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const form = await openSolver(page);
  await form.getByLabel("Equation", { exact: true }).selectOption("kin-velocity");
  for (const name of ["v0", "a", "t"]) await form.getByLabel(new RegExp(`^${name}:`)).fill("2");
  await solve(form, "v");
  await expect(form.getByRole("button", { name: /on the stack/ })).toBeInViewport({ ratio: 1 });
  const clear = page.locator("forge-console").getByRole("button", { name: "Clear", exact: true });
  await expect(clear).toBeInViewport({ ratio: 1 });
});

const solutions = (form: Locator): Locator =>
  form.getByRole("group", { name: "Answers" }).getByRole("region");

test("a ready set of linked equations is solved for all that is not given", async ({ page }) => {
  const form = await openSolver(page);
  await form.getByLabel("Equation", { exact: true }).selectOption("set:straight-line");
  await expect(form).toContainText("s=v0*t+a*t^2/2");
  await form.getByLabel(/^v0:/).fill("3");
  await form.getByLabel(/^a:/).fill("2");
  const solveAll = form.getByRole("button", { name: "Solve for the rest" });
  await solveAll.click();
  await expect(form.getByRole("alert")).toContainText("give one more of v, t, s");

  // Two solutions: the user chooses one, and it fills the fields.
  await form.getByLabel(/^s:/).fill("40");
  await solveAll.click();
  await expect(solutions(form)).toHaveCount(2);
  await expect(solutions(form).nth(1)).toContainText("t = 5[s]");
  await form.getByRole("button", { name: "Use solution 2" }).click();
  await expect(form.getByLabel(/^t:/)).toHaveValue("5[s]");
  await expect(form.getByLabel(/^v:.*found/)).toHaveValue("13[m/s]");
  await audit(page, "the solver with linked equations");
  await form.getByRole("button", { name: "Put t = 5[s] on the stack" }).click();
  await expect(levels(page)).toHaveText([/1:\s*5\.0\[s\]/]);

  // A new value clears what was found from the old ones.
  await form.getByLabel(/^s:/).fill("");
  await expect(form.getByLabel(/^t:/)).toHaveValue("");
  await form.getByLabel(/^t:/).fill("4");
  await solveAll.click();
  await expect(solutions(form)).toHaveCount(1);
  await expect(form.getByLabel(/^v:/)).toHaveValue("11[m/s]");
  await expect(form.getByLabel(/^s:/)).toHaveValue("28[m]");
});

test("written equations are solved together", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const form = await openSolver(page);
  await form.getByLabel("Equation", { exact: true }).selectOption("set:");
  const written = form.getByLabel("Write them");
  await written.fill("x + y = 10\nx*y = 21");
  await written.blur();
  await form.getByRole("button", { name: "Solve for the rest" }).click();
  await expect(solutions(form)).toHaveCount(2);
  await expect(solutions(form).first()).toContainText(/x = 7/);
  await expect(solutions(form).first()).toContainText("x, y from x + y = 10 and x*y = 21");
  await audit(page, "written linked equations on a phone");

  await written.fill("V = I*R\nP = V*I");
  await written.blur();
  await form.getByLabel("R", { exact: true }).fill("24[ohm]");
  await form.getByLabel("P", { exact: true }).fill("6[W]");
  await form.getByRole("button", { name: "Solve for the rest" }).click();
  await expect(solutions(form).nth(1)).toContainText("V = 12[V]");
});
