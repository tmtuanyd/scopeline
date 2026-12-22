import { expect, openDemo, openProject, test } from "./fixtures";

test("an overrun becomes a change order, the client approves it, and the agreed line moves", async ({ page }) => {
  await openDemo(page);
  await page.getByRole("link", { name: /^Content migration/ }).click();
  await expect(page.getByRole("heading", { name: "Heading for 325h, 45h past the 280h agreed" })).toBeVisible();
  await page.getByRole("button", { name: "Draft a change order for this" }).filter({ visible: true }).click();

  await expect(page.getByLabel("What changes?")).toHaveValue("Extra work on content migration");
  await page.getByLabel(/Why it is outside/).fill("The old shop has 640 products with copy that needs editing by hand.");
  await page.getByLabel("Internal note").fill("We quoted this too low.");
  await page.getByRole("button", { name: "Send to Harbour & Pine" }).click();
  await expect(page.getByText("Harbour & Pine can approve or decline this in their portal.")).toBeVisible();

  await page.getByRole("button", { name: /client$/i }).first().click();
  await page.waitForURL(/\/portal\//);
  await page.getByRole("article").filter({ hasText: "Extra work on content migration" }).getByRole("link", { name: "Read and decide" }).click();
  await expect(page.getByText("The old shop has 640 products")).toBeVisible();
  await expect(page.getByText("We quoted this too low.")).toHaveCount(0);
  await page.getByRole("button", { name: "Approve $3,750" }).click();
  await page.getByRole("button", { name: "Approve change order" }).click();
  await expect(page.getByText("Approved", { exact: false }).first()).toBeVisible();
  await expect(page.getByRole("button", { name: /^Approve/ })).toHaveCount(0);

  await page.getByRole("button", { name: /owner$/i }).first().click();
  await page.waitForURL(/\/w\//);
  await openProject(page);
  await expect(page.getByRole("heading", { name: "Heading for 325h, 20h past the 305h agreed" })).toBeVisible();
  await expect(page.getByText("$45,750")).toBeVisible();
});

test("each visitor gets a separate workspace, and the client sees no internal figures", async ({ page, browser }) => {
  await openDemo(page);
  const other = await browser.newContext();
  const visitor = await other.newPage();
  await openDemo(visitor, "Client");
  expect(new URL(visitor.url()).pathname.split("/")[2]).not.toBe(new URL(page.url()).pathname.split("/")[2]);
  const response = await visitor.goto(page.url());
  expect(response?.status()).toBe(404);

  await visitor.goto("/");
  await openDemo(visitor, "Client");
  await openProject(visitor);
  const html = (await (await visitor.request.get(visitor.url())).text()).toLowerCase();
  expect(html).toContain("product catalogue and search");
  for (const secret of ["margin", "budgetminutes", "hourlyminor", "internalnote", "an hour"]) expect(html).not.toContain(secret);
  await other.close();
});

test("the main screens fit a phone", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const fits = async () => expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
  await openDemo(page);
  await fits();
  await openProject(page);
  await fits();
  await page.getByRole("link", { name: "Board", exact: true }).click();
  await expect(page.getByRole("heading", { name: /^To do/ })).toBeVisible();
  await fits();
});
