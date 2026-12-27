import type { Page } from "@playwright/test";
import { expect, openDemo, openProject, test } from "./fixtures";

const viewAs = (page: Page, who: RegExp) => page.getByRole("group", { name: "View the demo as" }).getByRole("button", { name: who }).click();

test("an owner pauses, everyone can only read, a tab from before is refused, and the owner comes back early", async ({ page, context }) => {
  await openDemo(page);
  await openProject(page, "Board");
  const before = await context.newPage();
  await before.goto(page.url());
  await expect(before.getByRole("button", { name: /New task/ })).toBeVisible();

  await page.getByRole("link", { name: "Billing" }).click();
  if (await page.getByRole("button", { name: "Pause plan" }).isHidden()) await page.getByRole("button", { name: "Switch to Studio" }).click();
  await page.getByLabel("Pause for").selectOption("2");
  await page.getByRole("button", { name: "Pause plan" }).click();
  await expect(page.getByRole("heading", { name: /is paused until/ })).toBeVisible();

  // The other tab does not know yet, and the server does.
  await before.getByRole("combobox", { name: /^Move / }).first().selectOption({ index: 3 });
  await expect(before.getByText(/This workspace is paused/).first()).toBeVisible();

  await page.getByRole("link", { name: "Projects", exact: true }).click();
  await expect(page.getByText(/You can read everything/)).toBeVisible();
  await expect(page.getByRole("button", { name: /New project/ })).toHaveCount(0);
  await openProject(page, "Board");
  await expect(page.getByRole("heading", { level: 3 }).first()).toBeVisible();
  await expect(page.getByRole("button", { name: /New task|Log time|Drag/ })).toHaveCount(0);
  await page.getByRole("link", { name: "API", exact: true }).click();
  await expect(page.getByRole("button", { name: "Create key" })).toBeDisabled();

  await viewAs(page, /Client|Ellen/);
  await page.waitForURL(/\/portal\//);
  await page.getByRole("link", { name: "Read and decide" }).first().click();
  await expect(page.getByRole("button", { name: /^Approve/ })).toBeDisabled();
  await expect(page.getByRole("link", { name: "Come back early" })).toHaveCount(0);

  await viewAs(page, /Owner|Mara/);
  await page.waitForURL(/\/w\//);
  await page.getByRole("link", { name: "Come back early" }).click();
  await page.getByRole("button", { name: "Come back now" }).click();
  await expect(page.getByRole("button", { name: "Pause plan" })).toBeVisible();
  await expect(page.getByText(/You can read everything/)).toHaveCount(0);
});
