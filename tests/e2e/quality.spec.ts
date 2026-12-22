import AxeBuilder from "@axe-core/playwright";
import type { Page } from "@playwright/test";
import { expect, openDemo, openProject, test } from "./fixtures";

const violations = async (page: Page) => {
  await page.evaluate(() => Promise.all(document.getAnimations().map((animation) => animation.finished.catch(() => undefined))));
  const { violations: found } = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"]).analyze();
  return found.flatMap(({ id, nodes }) => nodes.map((node) => `${new URL(page.url()).pathname} ${id}: ${node.target.join(" ")} ${node.failureSummary ?? ""}`));
};

for (const colorScheme of ["light", "dark"] as const) {
  test(`no WCAG A or AA violations found by axe, ${colorScheme}`, async ({ page }) => {
    test.slow();
    await page.emulateMedia({ colorScheme, reducedMotion: "reduce" });
    const found: string[] = [];
    const check = async () => void found.push(...(await violations(page)));
    for (const path of ["/", "/sign-in", "/sign-up", "/docs/api"]) {
      await page.goto(path);
      await check();
    }
    await openDemo(page);
    await expect(page.getByRole("heading", { name: "Needs a decision" })).toBeVisible();
    await check();
    const workspace = new URL(page.url()).pathname;
    await page.keyboard.press("ControlOrMeta+k");
    await expect(page.getByRole("combobox")).toBeVisible();
    await check();
    await page.keyboard.press("Escape");
    await openProject(page);
    await page.getByRole("button", { name: /^Product catalogue/ }).click();
    await check();
    const project = new URL(page.url()).pathname;
    for (const path of [`${project}/board`, `${project}/time`, `${project}/changes`, `${workspace}/team`, `${workspace}/billing`, `${workspace}/api-keys`]) {
      await page.goto(path);
      await check();
    }
    await page.goto(`${project}/board`);
    await page.getByRole("button", { name: /^Log time/ }).click();
    await expect(page.getByRole("dialog")).toBeVisible();
    await check();
    await page.keyboard.press("Escape");
    await page.getByRole("button", { name: /client$/i }).first().click();
    await page.waitForURL(/\/portal\//);
    await check();
    await page.getByRole("link", { name: "Read and decide" }).click();
    await expect(page.getByRole("button", { name: /^Approve/ })).toBeVisible();
    await check();
    expect(found).toEqual([]);
  });
}

/** Compressed JavaScript of a first visit, in KB. Set just above the measured size, so growth is a decision. */
const SCRIPT_BUDGET_KB = { landing: 165, overview: 175, board: 190 };
const MAX_LAYOUT_SHIFT = 0.1;

test("first visits stay within the JavaScript budget and do not shift", async ({ page, context }) => {
  await openDemo(page);
  await openProject(page);
  const project = new URL(page.url()).pathname;
  const paths = { landing: "/", overview: project, board: `${project}/board` };
  const cookies = await context.cookies();
  for (const name of ["landing", "overview", "board"] as const) {
    const visit = await context.browser()?.newContext({ viewport: { width: 1440, height: 900 } });
    if (!visit) throw new Error("No browser");
    await visit.addCookies(cookies);
    const fresh = await visit.newPage();
    await fresh.goto(paths[name], { waitUntil: "networkidle" });
    const { scriptKb, layoutShift, paintMs } = await fresh.evaluate(measure);
    console.log(`${name}: ${scriptKb.toFixed(0)} KB of JavaScript, layout shift ${layoutShift.toFixed(3)}, largest paint ${paintMs.toFixed(0)} ms`);
    expect.soft(scriptKb, `${name} JavaScript, KB`).toBeLessThanOrEqual(SCRIPT_BUDGET_KB[name]);
    expect.soft(layoutShift, `${name} layout shift`).toBeLessThan(MAX_LAYOUT_SHIFT);
    await visit.close();
  }
});

/** Runs in the page. */
async function measure() {
  const buffered = (type: string) =>
    new Promise<PerformanceEntry[]>((resolve) => {
      const seen: PerformanceEntry[] = [];
      new PerformanceObserver((list) => seen.push(...list.getEntries())).observe({ type, buffered: true });
      setTimeout(() => resolve(seen), 200);
    });
  const scripts = (performance.getEntriesByType("resource") as PerformanceResourceTiming[]).filter((entry) => entry.name.includes(".js"));
  const shifts = (await buffered("layout-shift")) as (PerformanceEntry & { value: number; hadRecentInput: boolean })[];
  const paints = await buffered("largest-contentful-paint");
  return {
    scriptKb: scripts.reduce((sum, entry) => sum + entry.encodedBodySize, 0) / 1024,
    layoutShift: shifts.reduce((sum, entry) => sum + (entry.hadRecentInput ? 0 : entry.value), 0),
    paintMs: paints.at(-1)?.startTime ?? 0,
  };
}
