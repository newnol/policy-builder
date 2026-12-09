import { X } from "lucide-react";
import { useState, type RefObject } from "react";
import { Button } from "@/components/ui/button";
import { makeT, type DictKey } from "@/lib/i18n";
import type {
  PinnedRequireLabelsRow,
  PinnedRequireLabelsScenario,
} from "@/lib/kyverno/demos/pinned-require-labels";
import type { Lang } from "@/lib/kyverno/types";
import { OUTCOME_META } from "./parts";

const SCENARIOS: { id: PinnedRequireLabelsScenario; label: DictKey }[] = [
  { id: "not-supplied", label: "labelDemoUnknown" },
  { id: "none", label: "labelDemoNone" },
  { id: "upstream-example", label: "labelDemoMatching" },
];

const POD_NAMES = ["exception-labels", "badpod01"] as const;
const PINNED_SOURCE =
  "https://github.com/kyverno/policies/tree/39ad3cebdfcd9da4cd8129f36ae9b0f4016d5d27/best-practices-vpol/require-labels/.kyverno-test";

interface Comparison {
  label: DictKey;
  pods: PinnedRequireLabelsRow[];
}

const outcomeLabel: Record<PinnedRequireLabelsRow["outcome"], DictKey> = {
  passed: "labelDemoPassed",
  audited: "labelDemoAudited",
  unknown: "labelDemoUnsimulated",
};

export function RequireLabelsDemo({
  lang,
  runButton,
  onClose,
}: {
  lang: Lang;
  runButton: RefObject<HTMLButtonElement | null>;
  onClose: () => void;
}) {
  const t = makeT(lang);
  const [comparison, setComparison] = useState<Comparison[] | null>(null);
  const [running, setRunning] = useState(false);
  const [failed, setFailed] = useState(false);

  const compare = async () => {
    if (running) return;
    setComparison(null);
    setRunning(true);
    setFailed(false);
    try {
      // Opening Examples or this disclosure never evaluates the fixture.
      // No current workspace files, context or evaluation are passed here.
      const { runPinnedRequireLabelsDemo } =
        await import("@/lib/kyverno/demos/pinned-require-labels");
      setComparison(
        SCENARIOS.map(({ id, label }) => {
          const rows = runPinnedRequireLabelsDemo(id);
          const pods = POD_NAMES.map((name) => {
            const pod = rows.find((row) => row.namespace === "test" && row.name === name);
            if (!pod) throw new Error("Missing pinned demo Pod");
            return pod;
          });
          return { label, pods };
        }),
      );
    } catch {
      setFailed(true);
    } finally {
      setRunning(false);
    }
  };

  let comparisonStatus: string | null = null;
  if (running) comparisonStatus = t("labelDemoRunning");
  else if (comparison) comparisonStatus = t("labelDemoReady");

  return (
    <section
      id="require-labels-demo"
      aria-labelledby="require-labels-demo-title"
      className="space-y-3 border-b bg-muted/30 px-3 py-3 text-xs leading-relaxed"
    >
      <div className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-2">
        <h2 id="require-labels-demo-title" className="min-w-0 text-sm font-semibold">
          {t("labelDemoTitle")}: <code className="font-mono text-xs">require-labels</code>
        </h2>
        <Button
          type="button"
          variant="ghost"
          size="icon"
          className="size-11 lg:size-8"
          aria-label={t("labelDemoClose")}
          title={t("labelDemoClose")}
          onClick={onClose}
        >
          <X aria-hidden />
        </Button>
      </div>
      <p className="max-w-prose text-muted-foreground">{t("labelDemoScope")}</p>
      <div className="flex flex-wrap items-center gap-2">
        <Button
          ref={runButton}
          type="button"
          size="sm"
          variant="outline"
          className="min-h-11 lg:min-h-8"
          onClick={() => void compare()}
          aria-disabled={running}
        >
          {t("labelDemoRun")}
        </Button>
        <p role="status" className="text-muted-foreground">
          {comparisonStatus}
        </p>
      </div>
      {failed && (
        <p role="alert" className="text-block">
          {t("labelDemoError")}
        </p>
      )}
      {comparison && (
        <section className="space-y-2" aria-label={t("labelDemoResults")}>
          <ul className="divide-y rounded-md border bg-card">
            {comparison.map(({ label, pods }) => (
              <li key={label} className="space-y-1.5 px-3 py-2">
                <h3 className="font-semibold">{t(label)}</h3>
                <dl className="grid grid-cols-2 gap-x-3 gap-y-1">
                  {pods.map((pod) => (
                    <div key={pod.name} className="min-w-0">
                      <dt className="break-all font-mono text-[11px] text-muted-foreground">
                        {pod.namespace}/{pod.name}
                      </dt>
                      <dd className={OUTCOME_META[pod.outcome].text}>
                        {t(outcomeLabel[pod.outcome])}
                        {pod.matchingExceptionChangedOutcome && (
                          <span className="block text-foreground">
                            {t("labelDemoStillMissing")}
                          </span>
                        )}
                      </dd>
                    </div>
                  ))}
                </dl>
              </li>
            ))}
          </ul>
          <p className="text-muted-foreground">{t("labelDemoAuditNote")}</p>
        </section>
      )}
      <details className="border-t pt-2">
        <summary className="cursor-pointer font-medium">{t("labelDemoProvenance")}</summary>
        <p className="mt-1 break-words text-muted-foreground">
          {t("labelDemoTarget")} <code>test/exception-labels</code>. {t("labelDemoValue")}{" "}
          <code>missing-label:app.kubernetes.io/name</code>.
        </p>
        <a
          href={PINNED_SOURCE}
          target="_blank"
          rel="noreferrer"
          className="mt-1 inline-block text-primary underline underline-offset-2"
        >
          {t("labelDemoSource")} <code>39ad3ce</code>
        </a>
      </details>
    </section>
  );
}
