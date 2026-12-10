import { useRef, useState } from "react";
import { FlaskConical } from "lucide-react";
import { Button } from "@/components/ui/button";
import type { Lang } from "@/lib/kyverno/types";
import type { PinnedRequireLabelsRow } from "@/lib/kyverno/demos/pinned-require-labels";

type State =
  | "idle"
  | "running"
  | "failed"
  | readonly [
      PinnedRequireLabelsRow,
      PinnedRequireLabelsRow,
      PinnedRequireLabelsRow,
      PinnedRequireLabelsRow,
    ];

export function LibrarySamplePods({ lang }: Readonly<{ lang: Lang }>) {
  const tx = (en: string, vi: string) => (lang === "vi" ? vi : en);
  const [state, setState] = useState<State>("idle");
  const running = useRef(false);
  const run = async () => {
    if (running.current) return;
    running.current = true;
    setState("running");
    try {
      const { runPinnedRequireLabelsDemo: evaluate } =
        await import("@/lib/kyverno/demos/pinned-require-labels");
      const normal = evaluate("none");
      const exception = evaluate("upstream-example");
      const labeled = normal.find((pod) => pod.namespace === "test" && pod.name === "goodpod01");
      const missing = normal.find(
        (pod) => pod.namespace === "test" && pod.name === "exception-labels",
      );
      const exempt = exception.find(
        (pod) => pod.namespace === "test" && pod.name === "exception-labels",
      );
      const control = exception.find((pod) => pod.namespace === "test" && pod.name === "badpod01");
      if (!labeled || !missing || !exempt || !control) throw new Error("Missing sample Pods");
      setState([labeled, missing, exempt, control]);
    } catch {
      setState("failed");
    } finally {
      running.current = false;
    }
  };
  const labels = [
    tx("Has the required label", "Có label bắt buộc"),
    tx("Missing label; no exception", "Thiếu label, không có ngoại lệ"),
    tx("Same Pod with the pinned exception", "Cùng Pod, có ngoại lệ mẫu"),
    tx("Control: exception does not match", "Đối chứng: không khớp ngoại lệ"),
  ];
  const outcome = (pod: PinnedRequireLabelsRow) => {
    if (pod.outcome === "audited") return "Audit";
    if (pod.outcome === "passed")
      return pod.matchingExceptionChangedOutcome
        ? tx("Pass via exception", "Pass nhờ ngoại lệ")
        : "Pass";
    return tx("Unknown", "Chưa xác định");
  };
  return (
    <section
      aria-label={tx("Sample Pods", "Pod mẫu")}
      className="my-4 space-y-2 rounded-lg border bg-muted/20 p-3 text-sm"
    >
      <p className="text-xs text-muted-foreground">
        {tx(
          "Local fixtures only. No workspace changes or cluster access.",
          "Chỉ dùng Pod mẫu có sẵn. Không sửa bản nháp hay kết nối cluster.",
        )}
      </p>
      <Button
        type="button"
        variant="outline"
        size="sm"
        className="min-h-11 md:min-h-8"
        onClick={() => void run()}
        aria-busy={state === "running"}
        aria-disabled={state === "running"}
      >
        <FlaskConical aria-hidden />
        {tx("Try sample Pods", "Thử với Pod mẫu")}
      </Button>
      <div aria-live="polite" aria-atomic="true">
        {state === "running" && <p>{tx("Running sample Pods…", "Đang thử Pod mẫu…")}</p>}
        {state === "failed" && <p>{tx("Could not run the sample.", "Không chạy được ví dụ.")}</p>}
        {typeof state !== "string" && (
          <>
            <dl className="divide-y">
              {state.map((pod, index) => (
                <div
                  key={index}
                  className="flex flex-wrap items-start justify-between gap-x-2 py-2"
                >
                  <dt>
                    {labels[index]}
                    <code className="block text-xs text-muted-foreground">
                      {pod.namespace}/{pod.name}
                    </code>
                  </dt>
                  <dd className="font-semibold">{outcome(pod)}</dd>
                </div>
              ))}
            </dl>
            <p className="text-xs text-muted-foreground">
              {tx(
                "Audit reports a violation without blocking. An exempt Pod still lacks the label. Without known exception context, missing-label verdicts can be unknown.",
                "Audit ghi nhận vi phạm, không chặn. Pod được miễn vẫn thiếu label. Nếu chưa biết ngữ cảnh ngoại lệ, kết quả của Pod thiếu label có thể chưa xác định.",
              )}
            </p>
          </>
        )}
      </div>
    </section>
  );
}
