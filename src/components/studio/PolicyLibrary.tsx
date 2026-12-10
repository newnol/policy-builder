import { useMemo, useRef, useState } from "react";
import { ArrowDown, ArrowLeft, BookOpen, ChevronRight, Plus } from "lucide-react";
import {
  Dialog,
  DialogContent,
  DialogTitle,
  DialogDescription,
  DialogTrigger,
} from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { libraryGroups, policyTail, summarizePolicy } from "@/lib/kyverno/library";
import type { Lang } from "@/lib/kyverno/types";
import type { WorkspaceEntry } from "@/lib/workspace";
import { cn } from "@/lib/utils";
import { LibrarySamplePods } from "./LibrarySamplePods";

type Sample = (typeof libraryGroups)[number]["items"][number];
const sampleKey = (sample: Sample) => sample.path ?? sample.id;
const allSamples = new Map(
  libraryGroups.flatMap((group) => group.items.map((item) => [sampleKey(item), item] as const)),
);

export function PolicyLibrary({
  lang,
  files,
  addExamples,
}: Readonly<{
  lang: Lang;
  files: WorkspaceEntry[];
  addExamples: (samples: readonly Sample[]) => void;
}>) {
  const tx = (en: string, vi: string) => (lang === "vi" ? vi : en);
  const [open, setOpen] = useState(false);
  const [groupId, setGroupId] = useState("starter");
  const [chosen, setChosen] = useState("");
  const [peekKey, setPeekKey] = useState("");
  const [detail, setDetail] = useState(false);
  const [selected, setSelected] = useState<ReadonlySet<string>>(() => new Set());
  const previewPane = useRef<HTMLElement>(null);
  const detailHeading = useRef<HTMLHeadingElement>(null);
  const previewButton = useRef<HTMLButtonElement>(null);
  const group = libraryGroups.find((g) => g.id === groupId) ?? libraryGroups[0]!;
  const item = group.items.find((i) => sampleKey(i) === chosen) ?? group.items[0]!;
  const itemKey = sampleKey(item);
  const peek = allSamples.get(peekKey) ?? item;
  const snippet = useMemo(() => policyTail(peek.yaml), [peek.yaml]);
  const graph = useMemo(() => summarizePolicy(item.yaml), [item.yaml]);
  const existing = useMemo(
    () => new Set(files.filter((f) => f.role === "policy").map((f) => f.content.trim())),
    [files],
  );
  const batch = [...selected]
    .map((key) => allSamples.get(key)!)
    .filter((sample) => !existing.has(sample.yaml.trim()));
  const count = batch.length;
  const title = tx("Policy library", "Thư viện policy");
  const policyNoun = count === 1 ? "policy" : "policies";
  const addLabel = count
    ? tx(`Add ${count} ${policyNoun}`, `Thêm ${count} policy`)
    : tx("Add to draft", "Thêm vào bản nháp");

  const moveFocus = (target: typeof detailHeading | typeof previewButton) => {
    if (window.matchMedia?.("(max-width: 47.999rem)").matches)
      requestAnimationFrame(() => target.current?.focus());
  };
  const close = () => {
    setOpen(false);
    setSelected(new Set());
    setPeekKey("");
    setDetail(false);
  };
  const selectGroup = (id: string) => {
    if (previewPane.current) previewPane.current.scrollTop = 0;
    setGroupId(id);
    setChosen("");
    setPeekKey("");
    setDetail(false);
  };
  const toggle = (sample: Sample, checked: boolean) => {
    const key = sampleKey(sample);
    setSelected((previous) => {
      const next = new Set(previous);
      if (checked) next.add(key);
      else next.delete(key);
      return next;
    });
  };
  const add = () => {
    if (!count) return;
    addExamples(batch);
    close();
  };

  return (
    <Dialog open={open} onOpenChange={(value) => (value ? setOpen(true) : close())}>
      <DialogTrigger asChild>
        <Button size="sm" variant="outline" className="h-11 gap-1.5 lg:h-8">
          <BookOpen aria-hidden />
          {title}
        </Button>
      </DialogTrigger>
      <DialogContent className="flex h-[min(84dvh,38rem)] w-[min(96vw,58rem)] max-w-none flex-col gap-0 overflow-hidden rounded-xl p-0 sm:max-w-none">
        <header className="shrink-0 border-b px-4 py-4 sm:px-6">
          <DialogTitle className="pr-8">{title}</DialogTitle>
          <DialogDescription className="sr-only">
            {tx(
              "Select templates to add to the draft without running them.",
              "Chọn mẫu để thêm vào bản nháp mà không chạy policy.",
            )}
          </DialogDescription>
        </header>

        <div className="grid min-h-0 flex-1 md:grid-cols-[minmax(16rem,2fr)_minmax(0,3fr)]">
          <section
            aria-label={tx("Templates", "Danh sách mẫu")}
            className={cn(
              "min-h-0 min-w-0 flex-col md:flex md:border-r",
              detail ? "hidden" : "flex",
            )}
          >
            <div className="shrink-0 px-4 pt-3 pb-2">
              <select
                aria-label={tx("Collection", "Nhóm mẫu")}
                value={groupId}
                onChange={(e) => selectGroup(e.target.value)}
                className="h-11 w-full min-w-0 rounded-md border bg-background px-3 text-sm md:h-9"
              >
                {libraryGroups.map((g) => (
                  <option key={g.id} value={g.id}>
                    {g.title[lang]}
                  </option>
                ))}
              </select>
            </div>
            <ul key={groupId} className="min-h-0 flex-1 divide-y overflow-y-auto px-4">
              {group.items.map((row) => {
                const key = sampleKey(row);
                const active = key === itemKey;
                const present = existing.has(row.yaml.trim());
                return (
                  <li key={key} className="flex min-w-0 items-stretch gap-1">
                    <label className="grid min-h-11 w-10 shrink-0 cursor-pointer place-items-center rounded hover:bg-muted has-disabled:cursor-default">
                      <input
                        type="checkbox"
                        aria-label={row.title[lang]}
                        className="size-4 accent-primary"
                        checked={present || selected.has(key)}
                        disabled={present}
                        onChange={(e) => toggle(row, e.target.checked)}
                      />
                    </label>
                    <button
                      ref={active ? previewButton : undefined}
                      type="button"
                      aria-current={active ? "true" : undefined}
                      onPointerEnter={(e) => {
                        if (e.pointerType === "mouse") setPeekKey(key);
                      }}
                      onPointerLeave={() => setPeekKey("")}
                      onFocus={() => setPeekKey(key)}
                      onBlur={() => setPeekKey("")}
                      onClick={() => {
                        if (previewPane.current) previewPane.current.scrollTop = 0;
                        setChosen(key);
                        setPeekKey("");
                        setDetail(true);
                        moveFocus(detailHeading);
                      }}
                      className={cn(
                        "my-0.5 flex min-w-0 flex-1 items-center gap-2 rounded px-2 text-left text-sm hover:bg-muted",
                        active && "bg-muted font-semibold",
                      )}
                    >
                      <span className="min-w-0 flex-1 break-words py-2">{row.title[lang]}</span>
                      {present && (
                        <span className="shrink-0 text-xs font-normal text-muted-foreground">
                          {tx("In draft", "Đã có")}
                        </span>
                      )}
                      <ChevronRight className="size-4 shrink-0 text-muted-foreground" aria-hidden />
                    </button>
                  </li>
                );
              })}
            </ul>
          </section>

          <section
            ref={previewPane}
            aria-label={tx("Policy preview", "Xem trước policy")}
            className={cn(
              "min-h-0 min-w-0 overflow-y-auto px-4 py-3 md:block md:px-6 md:py-4",
              !detail && "hidden",
            )}
          >
            <button
              type="button"
              onClick={() => {
                setDetail(false);
                moveFocus(previewButton);
              }}
              className="mb-1 inline-flex min-h-11 items-center gap-2 rounded pr-2 text-sm font-medium text-primary md:hidden"
            >
              <ArrowLeft className="size-4" aria-hidden />
              {tx("Templates", "Danh sách mẫu")}
            </button>
            <h3 tabIndex={-1} ref={detailHeading} className="break-words text-base font-semibold">
              {item.title[lang]}
            </h3>
            <div className="my-4">
              <p className="mb-1 truncate text-xs text-muted-foreground">
                {tx("Last two lines", "Hai dòng cuối")}
                {peek !== item && " · " + peek.title[lang]}
              </p>
              <pre
                tabIndex={0}
                aria-label={tx("YAML preview", "Xem trước YAML")}
                className="max-w-full overflow-auto rounded-md bg-muted px-3 py-2 font-mono text-xs"
              >
                {snippet.join("\n")}
              </pre>
            </div>
            <div className={cn(peek !== item && "md:invisible")}>
              {graph.rules.length ? (
                <PolicyFlow key={itemKey} rules={graph.rules} tx={tx} />
              ) : (
                <p className="text-sm text-muted-foreground">
                  {tx("No rule diagram.", "Chưa có sơ đồ.")}
                </p>
              )}
              {item.path === "policies/best-practices/require-labels.yaml" && (
                <LibrarySamplePods lang={lang} />
              )}
            </div>
          </section>
        </div>

        <footer className="flex shrink-0 items-center justify-between gap-3 border-t px-4 py-3 sm:px-6">
          <output className="min-w-0 text-xs tabular-nums text-muted-foreground">
            {count
              ? tx(`${count} selected`, `Đã chọn ${count}`)
              : tx("None selected", "Chưa chọn mẫu")}
          </output>
          <Button
            type="button"
            size="sm"
            className="min-h-11 shrink-0 md:min-h-9"
            disabled={!count}
            onClick={add}
          >
            <Plus aria-hidden />
            {addLabel}
          </Button>
        </footer>
      </DialogContent>
    </Dialog>
  );
}

function PolicyFlow({
  rules,
  tx,
}: Readonly<{
  rules: ReturnType<typeof summarizePolicy>["rules"];
  tx: (en: string, vi: string) => string;
}>) {
  const seen = new Map<string, number>();
  const keyedRules = rules.map((rule) => {
    const identity = JSON.stringify(rule);
    const occurrence = (seen.get(identity) ?? 0) + 1;
    seen.set(identity, occurrence);
    return { key: `${identity}:${occurrence}`, rule };
  });
  return (
    <details className="border-y py-2">
      <summary className="cursor-pointer rounded py-2 text-sm font-medium">
        {tx("Policy flow", "Luồng policy")}
      </summary>
      <p className="mt-1 text-xs text-muted-foreground">
        {tx("From YAML, not a simulation result.", "Đọc từ YAML, không phải kết quả chạy.")}
      </p>
      {keyedRules.map(({ key, rule }, index) => (
        <div key={key} className="my-3">
          {rules.length > 1 && (
            <p className="mb-2 text-xs font-medium">
              {tx("Rule", "Quy tắc")} {index + 1}
            </p>
          )}
          <ol>
            {[
              [tx("Scope", "Phạm vi"), rule.scope],
              [
                rule.checkIsExpression ? tx("Expression", "Biểu thức") : tx("Check", "Kiểm tra"),
                rule.check,
              ],
              [tx("Configured action", "Hành động khai báo"), rule.action],
            ].map(([label, value], i) => (
              <li key={label}>
                {i > 0 && <ArrowDown className="ml-2 size-3 text-muted-foreground" aria-hidden />}
                <div className="grid grid-cols-[6rem_minmax(0,1fr)] gap-2 rounded bg-muted/50 px-2 py-1.5 text-xs">
                  <span className="text-muted-foreground">{label}</span>
                  <span className="break-words">{value || tx("See YAML", "Xem YAML")}</span>
                </div>
              </li>
            ))}
          </ol>
        </div>
      ))}
      {rules.some((rule) => rule.qualifiers) && (
        <p className="mb-2 text-xs text-muted-foreground">
          {tx(
            "Scope is partial. Check filters and exceptions in YAML.",
            "Phạm vi chỉ là tóm tắt. Xem bộ lọc và ngoại lệ trong YAML.",
          )}
        </p>
      )}
    </details>
  );
}
