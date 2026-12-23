import type { Page } from "@playwright/test";
import { expect, openDemo, openProject, test } from "./fixtures";

const column = (page: Page, name: string) => page.getByRole("region", { name: new RegExp(`^${name}`) });
const card = (page: Page, columnName: string, title: string) => column(page, columnName).getByRole("article").filter({ hasText: title });

test.beforeEach(async ({ page }) => {
  await openDemo(page);
  await openProject(page, "Board");
  await expect(card(page, "To do", "Live stock updates")).toBeVisible();
});

test("a card is dragged to another column with the mouse and stays there", async ({ page }) => {
  await card(page, "To do", "Training session").dragTo(card(page, "In review", "Basket and account pages"), { steps: 12 });
  await expect(card(page, "In review", "Training session")).toBeVisible();
  await expect(card(page, "To do", "Training session")).toHaveCount(0);
  await expect.poll(async () => {
    await page.reload();
    return card(page, "In review", "Training session").count();
  }).toBe(1);
});

test("a card moves with the keyboard, and escape puts it back", async ({ page }) => {
  const grip = page.getByRole("button", { name: "Drag Tax on export orders" });
  const pickUp = async () => {
    await grip.focus();
    await page.keyboard.press("Space");
    await expect(page.getByText(/picked up/i)).toBeAttached();
    await page.waitForTimeout(150); // dnd-kit listens for the arrow keys a moment after it announces
  };
  await pickUp();
  await page.keyboard.press("ArrowRight");
  await expect(card(page, "In progress", "Tax on export orders")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(card(page, "To do", "Tax on export orders")).toBeVisible();

  await pickUp();
  await page.keyboard.press("ArrowRight");
  await expect(card(page, "In progress", "Tax on export orders")).toBeVisible();
  await page.keyboard.press("Space");
  await expect(card(page, "In progress", "Tax on export orders")).toBeVisible();
});

test.describe("when the server cannot be reached", () => {
  test.use({ allowedError: /Failed to load resource|ERR_FAILED/ });

  test("only the failed move is undone, and it can be tried again", async ({ page }) => {
    await page.getByLabel("Move Redirects from old links").selectOption("review");
    await expect(card(page, "In review", "Redirects from old links")).toBeVisible();
    await page.waitForLoadState("networkidle");

    await page.route("**/board*", (route) => (route.request().method() === "POST" ? route.abort() : route.continue()));
    await page.getByLabel("Move Training session").selectOption("done");
    await expect(page.getByText(/“Training session” moved back/)).toBeVisible();
    await expect(card(page, "To do", "Training session")).toBeVisible();
    await expect(card(page, "In review", "Redirects from old links")).toBeVisible();

    await page.unroute("**/board*");
    await page.getByRole("button", { name: "Try again" }).click();
    await expect(card(page, "Done", "Training session")).toBeVisible();
  });
});
