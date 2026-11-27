import { expect, test } from "@playwright/test";

test("operator approves a beauty campaign and exports it", async ({ page }) => {
  await page.goto("/");
  await page.getByTestId("example-goal").first().click();
  await expect(page.getByTestId("goal-input")).toHaveValue(/美妆/);
  await page.getByTestId("goal-submit").click();
  await expect(page.getByTestId("approval-plan")).toBeVisible();
  await expect(page.getByTestId("timeline")).toContainText("方案已生成");
  await page.getByTestId("approve-plan").click();
  await expect(page.getByTestId("approval-publish")).toBeVisible();
  await expect(page.getByTestId("timeline")).toContainText("检索商品");
  await expect(page.getByTestId("timeline")).toContainText("合规");
  await page.getByTestId("approve-publish").click();
  const table = page.getByTestId("results-table");
  await expect(table).toBeVisible();
  await expect(table.locator("tbody tr").first()).toBeVisible();
  const downloadPromise = page.waitForEvent("download");
  await page.getByTestId("export-json").click();
  const download = await downloadPromise;
  expect(download.suggestedFilename()).toMatch(/\.json$/);
  await expect(page.getByText("导出已经准备好")).toBeVisible();
});
