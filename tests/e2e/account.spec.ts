import { expect, test } from "./fixtures";

test("someone signs up, prices a project, invites the client and reads it through the API", async ({ page, browser, request }) => {
  const stamp = Date.now();
  const password = `correct horse ${stamp}`;
  await page.goto("/sign-up");
  await page.getByLabel("Your name").fill("Robin Lee");
  await page.getByLabel("Email").fill(`robin-${stamp}@example.com`);
  await page.getByLabel("Password").fill(password);
  await page.getByRole("button", { name: "Create account" }).click();
  await page.waitForURL(/\/start/);
  await page.getByLabel("Name of your agency").fill("Lee Studio");
  await page.getByRole("button", { name: "Create workspace" }).click();
  await page.waitForURL(/\/w\//);
  const workspace = new URL(page.url()).pathname;

  // An empty workspace opens on its first step.
  const dialog = page.getByRole("dialog");
  await dialog.getByLabel("Project name").fill("Bakery site");
  await dialog.getByLabel("New client's name").fill("North Bakery");
  await dialog.getByRole("button", { name: /create/i }).click();
  await expect(page.getByRole("heading", { name: "Price the scope" })).toBeVisible();
  await page.getByRole("button", { name: "Add scope item" }).click();
  await dialog.getByLabel("What you will deliver").fill("Order form");
  await dialog.getByLabel("Price (USD)").fill("1200.50");
  await dialog.getByLabel("Hour budget").fill("7h 30m");
  await dialog.getByRole("button", { name: "Add scope item" }).click();
  await expect(page.getByText("$1,200.50").first()).toBeVisible();
  await page.getByRole("button", { name: "Mark scope as agreed" }).click();
  await dialog.getByRole("button", { name: "Mark scope as agreed" }).click();
  await expect(page.getByRole("button", { name: /^Order form/ })).toBeVisible();

  await page.goto(`${workspace}/api-keys`);
  await page.getByLabel("Name").fill("Report");
  await page.getByRole("button", { name: "Create key" }).click();
  const key = await page.getByLabel("API key").inputValue();
  const answer = await request.get("/api/v1/projects", { headers: { authorization: `Bearer ${key}` } });
  expect(answer.status()).toBe(200);
  expect(await answer.text()).toContain("Bakery site");
  expect((await request.get("/api/v1/projects", { headers: { authorization: "Bearer slk_wrong" } })).status()).toBe(401);

  await page.goto(`${workspace}/team`);
  await page.getByRole("button", { name: "Invite someone" }).click();
  await dialog.getByLabel("Email").fill(`client-${stamp}@example.com`);
  await dialog.getByLabel("Access").selectOption({ label: "North Bakery" });
  await dialog.getByRole("button", { name: "Create invite link" }).click();
  const link = await dialog.getByLabel("Invite link").inputValue();

  const other = await browser.newContext();
  const client = await other.newPage();
  await client.goto(new URL(link).pathname);
  await client.getByLabel("Your name").fill("Sam North");
  await client.getByLabel("Password").fill(password);
  await client.getByRole("button", { name: "Create account" }).click();
  await client.getByRole("button", { name: "Accept invite" }).click();
  await client.waitForURL(/\/portal\//);
  await expect(client.getByText("$1,200.50")).toBeVisible();
  await other.close();
});
