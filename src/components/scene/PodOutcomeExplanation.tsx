import { RuleEvidenceDetails } from "@/components/scene/RuleEvidenceDetails";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import type { Action, L, Lang, Outcome, ResourceResult, RuleResult } from "@/lib/kyverno/types";

const summary: Record<Outcome, L> = {
  blocked: { en: "An Enforce violation would block this resource.", vi: "Một vi phạm Enforce sẽ chặn tài nguyên này." },
  audited: { en: "An Audit violation would be reported, not blocked by that rule.", vi: "Rule Audit sẽ ghi nhận vi phạm, không chặn tài nguyên." },
  warned: { en: "A Warn violation would produce a warning, not block the resource.", vi: "Rule Warn sẽ cảnh báo, không chặn tài nguyên." },
  unknown: { en: "The simulator could not determine a complete result.", vi: "Mô phỏng chưa xác định được kết quả đầy đủ." },
  unmatched: { en: "No rule was applied to this resource.", vi: "Không có rule nào được áp dụng cho tài nguyên này." },
  passed: { en: "No violation was found in the rules simulated for this resource.", vi: "Không thấy vi phạm trong các rule đã mô phỏng cho tài nguyên này." },
};

const actions: Partial<Record<Outcome, Action>> = {
  blocked: "Enforce",
  audited: "Audit",
  warned: "Warn",
};

function evidenceFor({ outcome, results }: ResourceResult): RuleResult | undefined {
  const action = actions[outcome];
  if (action) return results.find((r) => r.status === "fail" && r.action === action);
  if (outcome === "unknown") return results.find((r) => r.status === "error");
  if (outcome === "unmatched") return results.find((r) => r.status === "skipped");
  return results.find((r) => r.status === "mutated" || r.status === "generated")
    ?? results.find((r) => r.status === "pass");
}

/** Explain only the already-computed result supplied to the visible Details panel. */
export function PodOutcomeExplanation({ res, lang, onRevealSource }: Readonly<{
  res: ResourceResult;
  lang: Lang;
  onRevealSource?: ((rule: RuleResult) => boolean) | undefined;
}>) {
  const vi = lang === "vi";
  const evidence = evidenceFor(res);
  const [failedEvidence, setFailedEvidence] = useState<RuleResult>();
  // Reuse only the message from this resource's rule table, never changes/YAML/input values.
  const reason = evidence?.message[lang].trim();
  return (
    <section aria-label={vi ? "Giải thích kết quả" : "Explain result"} className="border-b bg-muted/40 px-3 py-2 text-xs">
      <div className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
        <h4 className="font-semibold">{vi ? "Giải thích kết quả" : "Explain result"}</h4>
        <span className="text-muted-foreground">{vi ? "Kết quả từ lần mô phỏng đã chạy" : "Applied simulation run"}</span>
      </div>
      <p className="mt-1">{summary[res.outcome][lang]}</p>
      {evidence && (
        <p className="mt-1 break-words text-muted-foreground">
          <span className="font-mono">{evidence.policy === evidence.rule ? evidence.policy : `${evidence.policy} / ${evidence.rule}`}</span>
          {reason ? <>: {reason}</> : (
            <span>{vi ? " (không có lý do chi tiết)" : " (no detailed reason)"}</span>
          )}
        </p>
      )}
      {evidence?.evidence && <RuleEvidenceDetails evidence={evidence.evidence} lang={lang} />}
      {evidence && onRevealSource && (
        <div>
          <Button type="button" variant="link" size="sm" className="mt-1 h-auto px-0 py-1 text-xs" onClick={() => {
            if (!onRevealSource(evidence)) setFailedEvidence(evidence);
          }}>
            {vi ? "Xem dòng YAML" : "View YAML"}
          </Button>
          <output className="block text-muted-foreground">
            {failedEvidence === evidence && (vi ? "Không xác định được dòng YAML từ lần chạy này." : "Exact YAML line unavailable for this run.")}
          </output>
        </div>
      )}
      {res.unevaluated > 0 && (
        <p className="mt-1 text-unknown-ink">
          {vi
            ? `Số rule chưa mô phỏng được: ${res.unevaluated}.`
            : `Rules not simulated: ${res.unevaluated}.`}
        </p>
      )}
    </section>
  );
}
