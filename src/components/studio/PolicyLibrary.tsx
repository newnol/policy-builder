import { useId, useMemo, useRef, useState } from "react";
import { ArrowLeft, BookOpen, ChevronRight, ExternalLink, Plus } from "lucide-react";
import {
  Dialog,
  DialogContent,
  DialogTitle,
  DialogDescription,
  DialogTrigger,
} from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { libraryGroups, summarizePolicy } from "@/lib/kyverno/library";
import type { Lang } from "@/lib/kyverno/types";
import type { WorkspaceEntry } from "@/lib/workspace";
import { cn } from "@/lib/utils";
import { LibrarySamplePods } from "./LibrarySamplePods";
import { PolicyLibraryFlow } from "./PolicyLibraryFlow";
import { policyReference } from "@/lib/kyverno/library-references";
import { policyPreview } from "@/lib/kyverno/library-preview";
import { highlightPolicyYaml } from "@/lib/kyverno/library-syntax";

const sectionName = { validations: "spec.validations", rules: "spec.rules", source: "YAML" };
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
  const [previewKey, setPreviewKey] = useState("");
  const [detail, setDetail] = useState(false);
  const [selected, setSelected] = useState<ReadonlySet<string>>(() => new Set());
  const previewId = useId();
  const previewPane = useRef<HTMLElement>(null);
  const previewCode = useRef<HTMLPreElement>(null);
  const detailHeading = useRef<HTMLHeadingElement>(null);
  const previewButton = useRef<HTMLButtonElement>(null);
  const group = libraryGroups.find((g) => g.id === groupId) ?? libraryGroups[0]!;
  const item = group.items.find((i) => sampleKey(i) === previewKey) ?? group.items[0]!;
  const itemKey = sampleKey(item);
  const snippet = useMemo(() => policyPreview(item.yaml), [item.yaml]);
  const highlighted = useMemo(() => highlightPolicyYaml(snippet.text), [snippet.text]);
  const graph = useMemo(() => summarizePolicy(item.yaml), [item.yaml]);
  const existing = useMemo(
    () => new Set(files.filter((f) => f.role === "policy").map((f) => f.content.trim())),
    [files],
  );
  const batch = [...selected]
    .map((key) => allSamples.get(key)!)
    .filter((sample) => !existing.has(sample.yaml.trim()));
  const count = batch.length;
  const available = group.items.filter((sample) => !existing.has(sample.yaml.trim()));
  const availableKeys = available.map(sampleKey);
  const countInGroup = availableKeys.filter((key) => selected.has(key)).length;
  const allInGroup = countInGroup > 0 && countInGroup === availableKeys.length;
  const partInGroup = countInGroup > 0 && !allInGroup;
  const reference = policyReference(item.id);
  const title = tx("Policy library", "Thư viện policy");
  const policyNoun = count === 1 ? "policy" : "policies";
  const addLabel = count
    ? tx(`Add ${count} ${policyNoun}`, `Thêm ${count} policy`)
    : tx("Add to draft", "Thêm vào bản nháp");

  const moveFocus = (target: typeof detailHeading | typeof previewButton) => {
    if (!window.matchMedia?.("(max-width: 47.999rem)").matches) {
      target.current?.focus();
      return;
    }
    // On touch layouts the destination is hidden until React swaps panes.
    const origin = document.activeElement;
    requestAnimationFrame(() => {
      if (document.activeElement === origin || document.activeElement === document.body)
        target.current?.focus();
    });
  };
  const close = () => {
    setOpen(false);
    setSelected(new Set());
    setDetail(false);
  };
  const resetPreviewScroll = () => {
    if (previewPane.current) previewPane.current.scrollTop = 0;
    if (previewCode.current) previewCode.current.scrollLeft = 0;
  };
  const showPreview = (key: string) => {
    if (key !== itemKey) resetPreviewScroll();
    setPreviewKey(key);
  };
  const selectGroup = (id: string) => {
    resetPreviewScroll();
    setGroupId(id);
    setPreviewKey("");
    setDetail(false);
  };
  const toggleKeys = (keys: readonly string[], checked: boolean) => {
    setSelected((previous) => {
      const next = new Set(previous);
      for (const key of keys) {
        if (checked) next.add(key);
        else next.delete(key);
      }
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
            <label className="mx-4 flex min-h-11 shrink-0 cursor-pointer items-center gap-3 border-b text-xs font-medium has-disabled:cursor-default has-disabled:text-muted-foreground">
              <span className="grid w-10 shrink-0 place-items-center">
                <input
                  type="checkbox"
                  className="size-4 accent-primary"
                  ref={(control) => {
                    if (control) control.indeterminate = partInGroup;
                  }}
                  checked={allInGroup}
                  disabled={availableKeys.length === 0}
                  onChange={(e) => toggleKeys(availableKeys, e.target.checked)}
                />
              </span>
              {tx("Select all in collection", "Chọn cả bộ")}
            </label>
            <ul key={groupId} className="min-h-0 flex-1 divide-y overflow-y-auto px-4">
              {group.items.map((row) => {
                const key = sampleKey(row);
                const active = key === itemKey;
                const present = existing.has(row.yaml.trim());
                return (
                  <li
                    key={key}
                    className="flex min-w-0 items-stretch gap-1"
                    onPointerEnter={(event) => {
                      if (event.pointerType === "mouse") showPreview(key);
                    }}
                  >
                    <label className="grid min-h-11 w-10 shrink-0 cursor-pointer place-items-center rounded hover:bg-muted has-disabled:cursor-default">
                      <input
                        type="checkbox"
                        aria-label={row.title[lang]}
                        className="size-4 accent-primary"
                        checked={present || selected.has(key)}
                        disabled={present}
                        onChange={(e) => toggleKeys([key], e.target.checked)}
                      />
                    </label>
                    <button
                      ref={active ? previewButton : undefined}
                      type="button"
                      aria-current={active ? "true" : undefined}
                      aria-controls={previewId}
                      onFocus={() => showPreview(key)}
                      onClick={() => {
                        showPreview(key);
                        setDetail(true);
                        moveFocus(detailHeading);
                      }}
                      className={cn(
                        "my-0.5 flex min-w-0 flex-1 items-center gap-2 rounded px-2 text-left text-sm hover:bg-muted",
                        active && "bg-accent font-semibold text-accent-foreground",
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
            id={previewId}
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
                {sectionName[snippet.kind]}
              </p>
              <pre
                ref={previewCode}
                tabIndex={0}
                aria-label={tx("YAML preview", "Xem trước YAML")}
                className="max-w-full overflow-x-auto rounded-md bg-[var(--code-surface)] px-3 py-2 font-mono text-xs leading-[1.125rem]"
              >
                <code className="policy-code">
                  {highlighted.map(({ offset, text, syntax }) => (
                    <span key={offset} data-syntax={syntax}>
                      {text}
                    </span>
                  ))}
                </code>
              </pre>
            </div>
            <div>
              {graph.rules.length ? (
                <PolicyLibraryFlow
                  key={itemKey}
                  rules={graph.rules}
                  lang={lang}
                  policyId={item.id}
                />
              ) : (
                <p className="text-sm text-muted-foreground">
                  {tx("No rule diagram.", "Chưa có sơ đồ.")}
                </p>
              )}
              {reference && (
                <a
                  href={reference.href}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex min-h-10 items-center gap-1.5 rounded-sm text-sm font-medium text-primary underline-offset-4 hover:underline"
                >
                  <BookOpen className="size-4 shrink-0" aria-hidden />
                  <span>
                    K8s Docs: {reference.label[lang]}
                    <span className="sr-only"> {tx("(opens in a new tab)", "(mở tab mới)")}</span>
                  </span>
                  <ExternalLink className="size-3.5 shrink-0" aria-hidden />
                </a>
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
