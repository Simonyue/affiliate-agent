import type { AffiliateCopy, ComplianceFinding, ComplianceReport } from "./schemas";

/**
 * Demo ruleset derived from the public Advertising Law of the PRC:
 * - Article 9(3) forbids “国家级”, “最高级”, “最佳” and similar absolute claims.
 * - Article 14 requires ads to be identifiable as ads.
 * The extra terms are a practical expansion of the statute's examples for this
 * demo. They are not an official exhaustive list and not legal advice.
 */
export const ABSOLUTE_TERMS = [
  "国家级",
  "最高级",
  "最佳",
  "最好",
  "第一",
  "唯一",
  "首个",
  "首选",
  "顶级",
  "极品",
  "极致",
  "万能",
  "永久",
  "绝对",
  "史无前例",
  "世界级",
  "全球第一",
  "全网最低",
  "全网最佳",
  "销量冠军",
  "100%",
  "无副作用",
] as const;

export const DISCLOSURE_BASIS = "《广告法》第十四条：广告应当具有可识别性";
export const ABSOLUTE_BASIS = "《广告法》第九条第三项：不得使用国家级、最高级、最佳等用语";

const DISCLOSURE_RE = /广告|推广/;

export function excerptAround(text: string, index: number, termLength: number): string {
  const start = Math.max(0, index - 12);
  const end = Math.min(text.length, index + termLength + 12);
  const slice = text.slice(start, end).replace(/\s+/g, " ");
  return `${start > 0 ? "…" : ""}${slice}${end < text.length ? "…" : ""}`;
}

export function inspectText(copyId: string, text: string): ComplianceFinding[] {
  const findings: ComplianceFinding[] = [];
  for (const term of ABSOLUTE_TERMS) {
    const index = text.indexOf(term);
    if (index >= 0) {
      findings.push({
        copyId,
        kind: "absolute_term",
        term,
        excerpt: excerptAround(text, index, term.length),
        basis: ABSOLUTE_BASIS,
      });
    }
  }
  if (!DISCLOSURE_RE.test(text)) {
    findings.push({
      copyId,
      kind: "missing_disclosure",
      excerpt: text.slice(0, 42) || "（空文案）",
      basis: DISCLOSURE_BASIS,
    });
  }
  return findings;
}

export function inspectCopies(copies: AffiliateCopy[], now = new Date().toISOString()): ComplianceReport {
  const findings = copies.flatMap((copy) => inspectText(copy.id, `${copy.title}\n${copy.body}`));
  return { ok: findings.length === 0, findings, checkedAt: now };
}

/** Last-resort sanitizer used after a rewrite still contains blocked terms. */
export function sanitizeCopyText(text: string): string {
  let next = text;
  for (const term of ABSOLUTE_TERMS) {
    next = next.split(term).join("");
  }
  next = next.replace(/\n{3,}/g, "\n\n").trim();
  if (!DISCLOSURE_RE.test(next)) {
    next = `${next}\n#推广\n广告`;
  }
  return next;
}
