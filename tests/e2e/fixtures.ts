import { expect, test as base, type Page } from "@playwright/test";

/** Every test also fails on a console error or an uncaught exception, unless it expects one. */
export const test = base.extend<{ allowedError: RegExp | null; watchErrors: void }>({
  allowedError: [null, { option: true }],
  watchErrors: [
    async ({ page, allowedError }, use) => {
      const errors: string[] = [];
      page.on("pageerror", (error) => errors.push(error.message));
      page.on("console", (message) => message.type() === "error" && errors.push(message.text()));
      await use();
      expect(errors.filter((error) => !allowedError?.test(error))).toEqual([]);
    },
    { auto: true },
  ],
});
export { expect };

export async function openDemo(page: Page, persona: "Agency owner" | "Team member" | "Client" = "Agency owner"): Promise<void> {
  await page.goto("/");
  await page.getByRole("button", { name: new RegExp(`^${persona}`) }).click();
  await page.waitForURL(persona === "Client" ? /\/portal\// : /\/w\//);
}

export async function openProject(page: Page, tab?: "Board" | "Time" | "Changes"): Promise<void> {
  await page.getByRole("link", { name: "Online store rebuild", exact: true }).click();
  await expect(page.getByRole("heading", { level: 1, name: "Online store rebuild" })).toBeVisible();
  if (tab) await page.getByRole("link", { name: new RegExp(`^${tab}`) }).click();
}
