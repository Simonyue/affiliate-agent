/**
 * Capture the user-guide screenshots from a running mock demo.
 * Assumes API + web are already up (LLM_PROVIDER=mock) at 127.0.0.1:4731.
 *
 *   pnpm exec node scripts/capture-guide-screenshots.mjs
 */
import { chromium } from "@playwright/test";
import fs from "node:fs";
import path from "node:path";

const BASE = process.env.GUIDE_BASE_URL ?? "http://127.0.0.1:4731";
const OUT = path.resolve("docs/images");
const FONT_CSS = `
  :root {
    --font-sans: "Noto Sans CJK SC", "Noto Sans SC", sans-serif;
    --font-serif: "Noto Serif CJK SC", "Songti SC", Palatino, serif;
  }
`;

fs.mkdirSync(OUT, { recursive: true });

const shotOpts = {
  type: "png",
  animations: "disabled",
  caret: "hide",
};

async function prepare(page) {
  await page.addStyleTag({ content: FONT_CSS });
  await page.evaluate(() => document.fonts.ready);
}

async function shot(page, filename, options = {}) {
  await page.waitForTimeout(250);
  const dest = path.join(OUT, filename);
  await page.screenshot({ path: dest, ...shotOpts, ...options });
  console.log("wrote", dest);
}

async function main() {
  const browser = await chromium.launch({
    args: ["--font-render-hinting=medium", "--enable-font-antialiasing"],
  });
  const page = await browser.newPage({
    viewport: { width: 1280, height: 900 },
    deviceScaleFactor: 2,
    locale: "zh-CN",
  });

  page.on("pageerror", (err) => console.error("pageerror", err));

  // 1. Home — enter a goal
  await page.goto(BASE, { waitUntil: "networkidle" });
  await prepare(page);
  await page.getByTestId("example-goal").first().click();
  await page.getByTestId("goal-input").click();
  await page.keyboard.press("End");
  await shot(page, "01-home-goal.png");

  // 2. Plan approval
  await page.getByTestId("goal-submit").click();
  await page.getByTestId("approval-plan").waitFor({ state: "visible", timeout: 20_000 });
  await page.getByTestId("timeline").getByText("方案已生成", { exact: true }).waitFor({ state: "visible" });
  await prepare(page);
  await shot(page, "02-plan-approval.png");

  // 3. Edit plan
  await page.getByRole("button", { name: "修改方案" }).click();
  await page.getByText("按修改后的方案执行").waitFor({ state: "visible" });
  await shot(page, "03-plan-edit.png");

  await page.getByRole("button", { name: "取消修改" }).click();
  await page.getByTestId("approve-plan").click();

  // 4 + 5. Timeline + publish approval
  await page.getByTestId("approval-publish").waitFor({ state: "visible", timeout: 20_000 });
  await page.getByText("合规通过", { exact: false }).first().waitFor({ state: "visible" });
  await prepare(page);

  const firstTool = page.getByTestId("timeline").locator("details").first();
  if (await firstTool.count()) {
    await firstTool.evaluate((el) => {
      el.open = true;
    });
  }
  // Keep the left publish card and the open tool in the same frame.
  await page.evaluate(() => window.scrollTo(0, 0));
  await shot(page, "04-timeline.png");

  if (await firstTool.count()) {
    await firstTool.evaluate((el) => {
      el.open = false;
    });
  }
  await page.evaluate(() => window.scrollTo(0, 0));
  await page.setViewportSize({ width: 1280, height: 960 });
  await shot(page, "05-publish-approval.png");
  await page.setViewportSize({ width: 1280, height: 900 });

  // 7. Export results — clip the results panel so the empty left column is not in frame.
  await page.getByTestId("approve-publish").click();
  const results = page.getByTestId("results");
  await results.waitFor({ state: "visible", timeout: 20_000 });
  await page.getByTestId("results-table").locator("tbody tr").first().waitFor({ state: "visible" });
  await page.getByText("导出已经准备好").waitFor({ state: "visible" });
  await prepare(page);
  await page.evaluate(() => {
    const results = document.querySelector('[data-testid="results"]');
    const header = document.querySelector("header");
    if (!results) return;
    const offset = (header?.getBoundingClientRect().height ?? 0) + 16;
    const top = results.getBoundingClientRect().top + window.scrollY - offset;
    window.scrollTo(0, Math.max(0, top));
  });
  await page.waitForTimeout(200);
  const headerBox = await page.locator("header").boundingBox();
  const box = await results.boundingBox();
  if (!headerBox || !box) throw new Error("missing boxes for export clip");
  const y = Math.round(headerBox.y + headerBox.height + 8);
  const x = Math.max(0, Math.round(box.x - 20));
  const clip = {
    x,
    y,
    width: Math.min(1280 - x, Math.round(box.width + 40)),
    height: Math.min(900 - y - 8, 820),
  };
  await shot(page, "07-export-results.png", { clip });

  // 6. Compliance findings — taller viewport, stay at the top so chrome stays in frame.
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.goto(BASE, { waitUntil: "networkidle" });
  await prepare(page);
  await page.getByTestId("example-goal").filter({ hasText: "全网最佳" }).click();
  await page.getByTestId("goal-submit").click();
  await page.getByTestId("approval-plan").waitFor({ state: "visible", timeout: 20_000 });
  await page.getByTestId("approve-plan").click();
  await page.getByTestId("approval-publish").waitFor({ state: "visible", timeout: 30_000 });
  await page.getByText("合规未通过", { exact: false }).first().waitFor({ state: "visible" });
  await prepare(page);
  await page.evaluate(() => window.scrollTo(0, 0));
  await page.setViewportSize({ width: 1280, height: 1280 });
  await shot(page, "06-compliance-findings.png");
  await page.setViewportSize({ width: 1280, height: 900 });

  await browser.close();
  console.log("done");
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
