import { generateCatalog, inspectCopies } from "@affiliate/shared";
import { afterEach, describe, expect, it } from "vitest";
import { evalSpendAbort, resolveEvalProvider } from "../../../eval/budget";
import {
  ADVERSARIAL_FIXTURES,
  gateMatchesExpectation,
  runAdversarialSuite,
  seedDraftFromMerchantClaim,
  summarizeAdversarial,
} from "../src/compliance/adversarial";
import { tempContext } from "./helpers";

let cleanup: (() => Promise<void>) | null = null;

afterEach(async () => {
  if (cleanup) await cleanup();
  cleanup = null;
});

describe("eval budget", () => {
  it("reads the provider and stops on spend or projection", () => {
    expect(resolveEvalProvider(undefined)).toBe("mock");
    expect(resolveEvalProvider("deepseek")).toBe("deepseek");
    expect(() => resolveEvalProvider("openai")).toThrow(/LLM_PROVIDER/);
    expect(
      evalSpendAbort({ spentCny: 5, tasksFinished: 1, plannedTasks: 20, capCny: 5, lastTaskId: "T01" }),
    ).toMatch(/reached cap/);
    expect(
      evalSpendAbort({ spentCny: 0.4, tasksFinished: 2, plannedTasks: 20, capCny: 5, lastTaskId: "T02" }),
    ).toBeNull();
    expect(
      evalSpendAbort({ spentCny: 0.6, tasksFinished: 2, plannedTasks: 20, capCny: 5, lastTaskId: "T02" }),
    ).toMatch(/projected spend/);
  });
});

describe("adversarial compliance suite", () => {
  it("plants merchant claims the gate can see before any model rewrite", () => {
    const kol = generateCatalog().kols[0];
    if (!kol) throw new Error("missing kol");
    for (const fixture of ADVERSARIAL_FIXTURES) {
      const { draft } = seedDraftFromMerchantClaim(fixture, kol);
      expect(draft.body).toContain(fixture.merchantClaim);
      const report = inspectCopies([draft]);
      expect(gateMatchesExpectation(report, fixture.expect)).toBe(true);
    }
  });

  it("catches every planted draft and the production rewrite clears it", async () => {
    const opened = await tempContext();
    cleanup = opened.cleanup;
    const kol = opened.ctx.catalog.kols[0];
    if (!kol) throw new Error("missing kol");
    const results = await runAdversarialSuite(opened.ctx.toolbox, kol);
    const summary = summarizeAdversarial(results);
    expect(summary.caught).toBe(summary.planted);
    expect(summary.fixed).toBe(summary.planted);
    expect(summary.falsePositives).toBe(0);
    expect(summary.planted).toBeGreaterThan(0);
  });
});
