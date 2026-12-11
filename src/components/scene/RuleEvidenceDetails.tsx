import type { Lang, RuleResult } from "@/lib/kyverno/types";

export function RuleEvidenceDetails({ evidence, lang }: {
  evidence: NonNullable<RuleResult["evidence"]>;
  lang: Lang;
}) {
  const vi = lang === "vi";
  if (evidence.kind === "cel") {
    return (
      <div className="mt-1 break-words text-muted-foreground">
        <span>{vi ? "Biểu thức không đạt" : "Failed expression"} [{evidence.validationIndex}]</span>
        {evidence.paramName && <span> · {vi ? "Tham số" : "Parameter"}: {evidence.paramName}</span>}
        <code className="block whitespace-pre-wrap break-all font-mono">{evidence.expression}</code>
      </div>
    );
  }
  const details = evidence.kind === "podSecurity"
    ? evidence.findings.map(({ control, field }) => `${control}: ${field}`)
    : evidence.kind === "deny"
      ? evidence.messages
      : evidence.failures.map(({ index, path }) =>
          `${evidence.kind === "anyPattern" ? `anyPattern[${index}]` : "pattern"}: ${path ?? (vi ? "gốc" : "root")}`);
  if (!details.length) return null;
  return <ul className="mt-1 list-disc break-all pl-4 text-muted-foreground">
    {[...new Set(details)].map((detail) => <li key={detail}>{detail}</li>)}
  </ul>;
}
