import { Check, Copy, Wrench } from "lucide-react";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import type { T } from "@/lib/i18n";
import type { RemediationHint } from "@/lib/kyverno/remediation";
import type { Lang } from "@/lib/kyverno/types";

export interface RemediationHintCardProps {
  hint: RemediationHint;
  lang: Lang;
  t: T;
}

export default function RemediationHintCard({ hint, lang, t }: RemediationHintCardProps) {
  const [copied, setCopied] = useState(false);
  const [copyFailed, setCopyFailed] = useState(false);

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(hint.yamlSnippet);
      setCopyFailed(false);
      setCopied(true);
    } catch {
      setCopied(false);
      setCopyFailed(true);
    }
  };

  return (
    <div className="mt-2 rounded-md border bg-muted/35 p-2.5 text-xs" data-testid="remediation-card">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="inline-flex items-center gap-1.5 font-medium text-foreground">
          <Wrench className="size-3.5 shrink-0 text-primary" aria-hidden />
          <span>
            {t("remediationTitle")}: {hint.title[lang]}
          </span>
        </p>
        <Button
          type="button"
          size="sm"
          variant="ghost"
          className="h-7 gap-1 px-2 text-[11px]"
          onClick={() => void handleCopy()}
        >
          {copied ? <Check className="size-3 text-allow" aria-hidden /> : <Copy className="size-3" aria-hidden />}
          <span>{copied ? t("remediationCopied") : t("remediationCopy")}</span>
        </Button>
      </div>
      <p className="mt-1 text-muted-foreground">
        {hint.summary[lang]}
        {hint.pathHint ? (
          <>
            {" "}
            (<code className="font-mono text-[11px]">{hint.pathHint}</code>)
          </>
        ) : null}
      </p>
      <pre className="mt-1.5 overflow-x-auto rounded border bg-background/80 p-2 font-mono text-[11px] leading-relaxed text-foreground">
        {hint.yamlSnippet}
      </pre>
      <output aria-live="polite" className="mt-1 block text-[11px] text-muted-foreground">
        {copyFailed ? t("exportCopyFailedStatus") : copied ? t("remediationCopied") : t("remediationNote")}
      </output>
    </div>
  );
}
