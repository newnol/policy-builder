import { Check, ChevronDown, FilePenLine, FlaskConical, TriangleAlert } from "lucide-react";
import { useId, useState } from "react";
import type { T } from "@/lib/i18n";
import type { PolicyProvenance, ProvenanceStatus } from "@/lib/kyverno/parity-ledger";
import type { Lang } from "@/lib/kyverno/types";
import { cn } from "@/lib/utils";

export interface PolicyEvidenceBadgeProps {
  provenance: PolicyProvenance;
  lang: Lang;
  t: T;
}

const BADGE_STYLE: Record<ProvenanceStatus, string> = {
  "kind-verified": "bg-allow/12 text-allow hover:bg-allow/18",
  "cli-verified": "bg-allow/12 text-allow hover:bg-allow/18",
  "partial-gap": "bg-audit/20 text-audit-ink hover:bg-audit/30",
  "edited-reference": "bg-unknown/20 text-foreground hover:bg-unknown/30",
  "local-only": "bg-muted text-muted-foreground hover:bg-accent hover:text-foreground",
};

function badgeLabel(provenance: PolicyProvenance, t: T): string {
  switch (provenance.status) {
    case "kind-verified": {
      const ch = provenance.channels.find((c) => c.channel !== "cli") ?? provenance.channels[0];
      return t("evidenceRefKind").replace("{v}", ch?.kyvernoVersion ?? "v1.20.0");
    }
    case "cli-verified": {
      const ch = provenance.channels.find((c) => c.channel === "cli") ?? provenance.channels[0];
      return t("evidenceRefCli").replace("{v}", ch?.kyvernoVersion ?? "v1.20.0");
    }
    case "partial-gap":
      return t("evidencePartialGap");
    case "edited-reference":
      return t(provenance.mismatchReason === "operation-mismatch" ? "evidenceOpMismatch" : "evidenceEditedRef");
    case "local-only":
      return t("evidenceLocal");
  }
}

function BadgeIcon({ status }: { status: ProvenanceStatus }) {
  if (status === "kind-verified" || status === "cli-verified") {
    return <Check className="size-3 shrink-0" aria-hidden />;
  }
  if (status === "partial-gap") {
    return <TriangleAlert className="size-3 shrink-0" aria-hidden />;
  }
  if (status === "edited-reference") {
    return <FilePenLine className="size-3 shrink-0" aria-hidden />;
  }
  return <FlaskConical className="size-3 shrink-0" aria-hidden />;
}

export default function PolicyEvidenceBadge({ provenance, lang, t }: PolicyEvidenceBadgeProps) {
  const [open, setOpen] = useState(false);
  const detailsId = useId();
  const label = badgeLabel(provenance, t);
  const ariaLabel = `${label} — ${t("evidenceDetailsAria").replace("{policy}", provenance.policyKey)}`;

  return (
    <>
      <button
        type="button"
        aria-expanded={open}
        aria-controls={detailsId}
        aria-label={ariaLabel}
        onClick={() => setOpen((prev) => !prev)}
        className={cn(
          "inline-flex cursor-pointer items-center gap-1 rounded-sm px-1.5 py-0.5 font-sans text-[11px] font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
          BADGE_STYLE[provenance.status],
        )}
      >
        <BadgeIcon status={provenance.status} />
        <span>{label}</span>
        <ChevronDown className={cn("size-3 opacity-75 transition-transform", open && "rotate-180")} aria-hidden />
      </button>
      {open && (
        <div
          id={detailsId}
          className="mt-1 basis-full rounded-md border bg-muted/30 px-2.5 py-2 font-sans text-[11px] leading-relaxed text-muted-foreground"
        >
          {provenance.fixtureId && (
            <p className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-foreground">
              <span>
                {t("evidenceFixtureLabel")}: <code className="font-mono">{provenance.fixtureId}</code>
              </span>
              {provenance.revision && (
                <span className="text-muted-foreground">
                  · {t("evidenceRevisionLabel")}: <code className="font-mono">{provenance.revision.slice(0, 19)}</code>
                </span>
              )}
            </p>
          )}
          {provenance.channels.map((ch) => (
            <p key={`${ch.channel}-${ch.kyvernoVersion}`} className="mt-0.5">
              {ch.summary[lang]}
            </p>
          ))}
          {provenance.caveat && <p className="mt-0.5 font-medium text-audit-ink">{provenance.caveat[lang]}</p>}
          <p className="mt-1 text-muted-foreground/90">{t("evidenceDisclaimer")}</p>
        </div>
      )}
    </>
  );
}
