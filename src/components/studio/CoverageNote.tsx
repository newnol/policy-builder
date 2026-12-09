import { useId } from "react";
import { Button } from "@/components/ui/button";
import type { T } from "@/lib/i18n";
import type { Evaluation } from "@/lib/kyverno/types";

export function CoverageNote({
  evaluation,
  t,
  onViewNotes,
}: Readonly<{
  evaluation: Pick<
    Evaluation,
    "complete" | "warnings" | "skippedResourceInputs" | "unevaluatedRules"
  >;
  t: T;
  onViewNotes: () => void;
}>) {
  const titleId = useId();
  const { complete, skippedResourceInputs: skipped, unevaluatedRules: unchecked } = evaluation;
  return complete ? null : (
    <aside
      aria-labelledby={titleId}
      data-testid="incomplete-note"
      className="mt-2 space-y-0.5 text-xs leading-relaxed"
    >
      <p id={titleId} className="font-medium text-audit-ink">
        {t("coverageIncomplete")}
      </p>
      {skipped > 0 && (
        <p>
          {t(skipped === 1 ? "coverageSkippedOne" : "coverageSkippedMany").replace(
            "{n}",
            String(skipped),
          )}
        </p>
      )}
      {unchecked > 0 && (
        <p>
          {t(unchecked === 1 ? "coverageRuleOne" : "coverageRuleMany").replace(
            "{n}",
            String(unchecked),
          )}
        </p>
      )}
      {evaluation.warnings.length > 0 && (
        <Button
          type="button"
          variant="link"
          size="sm"
          className="h-9 px-0 text-xs"
          onClick={onViewNotes}
        >
          {t("coverageNotes")}
        </Button>
      )}
    </aside>
  );
}
