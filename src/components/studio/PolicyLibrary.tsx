import { useMemo, useRef, useState } from "react";
import {
  ArrowDown,
  ArrowLeft,
  ArrowRight,
  BookOpen,
  Boxes,
  Braces,
  Check,
  ChevronRight,
  FileCode2,
  GitBranch,
  Layers3,
  Plus,
  ScanLine,
} from "lucide-react";
import {
  Dialog,
  DialogContent,
  DialogTitle,
  DialogDescription,
  DialogTrigger,
} from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { libraryGroups, policyTail, summarizePolicy } from "@/lib/kyverno/library";
import type { TemplatePack } from "@/lib/kyverno/samples";
import type { Lang } from "@/lib/kyverno/types";
import type { WorkspaceEntry } from "@/lib/workspace";
import { cn } from "@/lib/utils";
import { LibrarySamplePods } from "./LibrarySamplePods";

const groupIcons = [BookOpen, Layers3, Boxes, Braces];
export function PolicyLibrary({
  lang,
  files,
  addExample,
  addPack,
}: {
  lang: Lang;
  files: WorkspaceEntry[];
  addExample: (item: { id: string; yaml: string }) => void;
  addPack: (pack: TemplatePack) => void;
}) {
  const tx = (en: string, vi: string) => (lang === "vi" ? vi : en);
  const [open, setOpen] = useState(false),
    [groupId, setGroup] = useState("starter");
  const [chosen, setChosen] = useState(""),
    [hover, setHover] = useState(""),
    [detail, setDetail] = useState(false);
  const detailHeading = useRef<HTMLHeadingElement>(null);
  const selectedButton = useRef<HTMLButtonElement>(null);
  const handoff = (target: typeof detailHeading | typeof selectedButton) => {
    if (window.matchMedia?.("(max-width: 47.999rem)").matches)
      requestAnimationFrame(() => target.current?.focus());
  };
  const group = libraryGroups.find((g) => g.id === groupId)!;
  const item = group.items.find((i) => i.id === chosen) ?? group.items[0]!;
  const peek = group.items.find((i) => i.id === hover) ?? item;
  const snippet = useMemo(() => policyTail(peek.yaml), [peek.yaml]);
  const graph = useMemo(() => summarizePolicy(item.yaml), [item.yaml]);
  const present = files.some((f) => f.role === "policy" && f.content.trim() === item.yaml.trim());
  const selectGroup = (id: string) => {
    setGroup(id);
    setChosen("");
    setHover("");
    setDetail(false);
  };
  const stage = (fn: () => void) => {
    fn();
    setOpen(false);
  };
  const title = tx("Policy library", "Thư viện policy");
  const actionLabel = (mode: string) =>
    ({
      Audit: tx("Audit · report a violation", "Audit · ghi nhận vi phạm"),
      Deny: tx("Deny · reject on violation", "Deny · từ chối nếu vi phạm"),
      Enforce: tx("Enforce · reject on violation", "Enforce · từ chối nếu vi phạm"),
      Mutate: tx("Mutate · change resource fields", "Mutate · sửa trường tài nguyên"),
      Generate: tx("Generate · create related resources", "Generate · tạo tài nguyên liên quan"),
      VerifyImages: tx(
        "VerifyImages · request verification (no cryptographic check in this preview)",
        "VerifyImages · yêu cầu xác minh (bản xem trước không kiểm tra chữ ký số)",
      ),
    })[mode] ??
    (mode || tx("Unspecified", "Chưa xác định"));
  const action = (mode: string): string =>
    String(mode).startsWith("VerifyImages · ")
      ? actionLabel("VerifyImages") +
        " · " +
        tx("Declared failure action: ", "Xử lý khi xác minh thất bại: ") +
        String(mode).slice("VerifyImages · ".length)
      : actionLabel(mode);
  return (
    <Dialog
      open={open}
      onOpenChange={(value) => {
        setOpen(value);
        setHover("");
        setDetail(false);
      }}
    >
      <DialogTrigger asChild>
        <Button size="sm" variant="outline" className="h-11 gap-1.5 lg:h-8">
          <BookOpen aria-hidden />
          {title}
        </Button>
      </DialogTrigger>
      <DialogContent className="flex h-[min(82dvh,42rem)] w-[min(96vw,69rem)] max-w-none flex-col gap-0 overflow-hidden rounded-xl p-0 sm:max-w-none">
        <header className="shrink-0 border-b px-4 py-4 sm:px-6">
          <DialogTitle className="flex items-center gap-2">
            <BookOpen className="size-5 text-primary" aria-hidden />
            {title}
          </DialogTitle>
          <DialogDescription className="mt-1 pr-7 text-xs">
            {tx(
              "Browse locally. Nothing changes until you add a policy to your draft.",
              "Xem ngay trên máy. Bản nháp chỉ thay đổi khi bạn chọn thêm policy.",
            )}
          </DialogDescription>
        </header>
        <div className="grid min-h-0 flex-1 grid-rows-[auto_minmax(0,1fr)] md:grid-cols-[minmax(9rem,.7fr)_minmax(12rem,1fr)_minmax(0,1.5fr)] md:grid-rows-1">
          <nav
            aria-label={tx("Collections", "Nhóm policy")}
            className="border-b bg-muted/25 p-2 md:overflow-auto md:border-r md:border-b-0 md:p-3"
          >
            <label className="flex items-center gap-2 px-1 text-xs font-medium md:hidden">
              {tx("Collection", "Nhóm mẫu")}
              <select
                value={groupId}
                onChange={(e) => selectGroup(e.target.value)}
                className="min-w-0 flex-1 rounded border bg-background p-2"
              >
                {libraryGroups.map((g) => (
                  <option key={g.id} value={g.id}>
                    {g.title[lang]} ({g.items.length})
                  </option>
                ))}
              </select>
            </label>
            <div className="hidden md:block">
              <h3 className="mb-3 px-2 text-xs font-medium text-muted-foreground">
                {tx("Collections", "Nhóm policy")}
              </h3>
              {libraryGroups.map((g, i) => {
                const Icon = groupIcons[i] ?? Layers3;
                return (
                  <button
                    key={g.id}
                    type="button"
                    aria-pressed={g.id === groupId}
                    onClick={() => selectGroup(g.id)}
                    className={cn(
                      "mb-1 flex w-full items-start gap-2 rounded-lg p-2 text-left text-sm hover:bg-muted",
                      g.id === groupId && "bg-accent text-accent-foreground ring-1 ring-border",
                    )}
                  >
                    <Icon className="mt-0.5 size-4 shrink-0" />
                    <span className="min-w-0 flex-1">{g.title[lang]}</span>
                    <span className="text-xs tabular-nums text-muted-foreground">
                      {g.items.length}
                    </span>
                  </button>
                );
              })}
            </div>
          </nav>
          <section
            aria-label={tx("Templates", "Danh sách mẫu")}
            className={cn(
              "min-h-0 min-w-0 overflow-y-auto p-3 md:block md:border-r",
              detail && "hidden",
            )}
          >
            <h3 className="mb-2 px-1 text-xs font-medium text-muted-foreground">
              {group.title[lang]} · {group.items.length}
            </h3>
            {group.items.map((i) => (
              <button
                key={i.id}
                ref={i.id === item.id ? selectedButton : undefined}
                type="button"
                aria-pressed={item.id === i.id}
                onPointerEnter={(e) => {
                  if (e.pointerType === "mouse") setHover(i.id);
                }}
                onPointerLeave={() => setHover("")}
                onFocus={() => setHover(i.id)}
                onBlur={() => setHover("")}
                onClick={() => {
                  setChosen(i.id);
                  setHover("");
                  setDetail(true);
                  handoff(detailHeading);
                }}
                className={cn(
                  "mb-1 flex min-h-11 w-full items-center gap-2 rounded-md px-2 py-2 text-left text-sm hover:bg-muted",
                  item.id === i.id && "bg-primary/10 text-primary",
                )}
              >
                <FileCode2 className="size-4 shrink-0" />
                <span className="min-w-0 flex-1 break-words">{i.title[lang]}</span>
                <ChevronRight className="size-3.5 shrink-0" />
              </button>
            ))}
          </section>
          <section
            aria-label={tx("Policy preview", "Xem trước policy")}
            className={cn(
              "min-h-0 min-w-0 overflow-y-auto px-4 py-3 md:block md:px-5",
              !detail && "hidden",
            )}
          >
            <button
              type="button"
              onClick={() => {
                setDetail(false);
                handoff(selectedButton);
              }}
              className="mb-2 inline-flex items-center gap-1 rounded p-1 text-sm text-primary md:hidden"
            >
              <ArrowLeft className="size-4" />
              {tx("Templates", "Danh sách mẫu")}
            </button>
            <h3 tabIndex={-1} ref={detailHeading} className="break-words text-lg font-semibold">
              {item.title[lang]}
            </h3>
            <div className="my-4">
              <p className="mb-1 truncate font-mono text-xs text-muted-foreground">
                YAML · {tx("last two lines", "hai dòng cuối")} · {peek.title[lang]}
              </p>
              <pre
                tabIndex={0}
                className="max-w-full overflow-auto rounded-md border bg-muted px-2 py-2 font-mono text-xs"
              >
                {snippet.join("\n")}
              </pre>
            </div>
            <p className="mt-2 flex items-center gap-1.5 text-xs font-medium text-muted-foreground">
              <GitBranch className="size-4" />
              {tx("Policy logic · not a run result", "Logic khai báo · không phải kết quả chạy")}
            </p>
            {graph.rules.map((r, n) => (
              <div key={n} className="mt-4">
                {graph.rules.length > 1 && (
                  <p className="mb-1 text-xs font-medium">
                    {tx("Rule", "Quy tắc")} {n + 1}/{graph.rules.length}
                  </p>
                )}
                {[
                  [tx("Scope", "Phạm vi"), r.scope],
                  [
                    r.checkIsExpression
                      ? tx("YAML expression (not evaluated)", "Biểu thức YAML (chưa đánh giá)")
                      : tx("Check / operation", "Kiểm tra / thao tác"),
                    r.check,
                  ],
                  [tx("Configured action", "Hành động khai báo"), action(r.action)],
                ].map(([label, value], j) => {
                  const Icon = [ScanLine, Braces, ArrowRight][j]!;
                  return (
                    <div key={j}>
                      {j > 0 && (
                        <ArrowDown className="ml-4 h-4 w-3 text-muted-foreground" aria-hidden />
                      )}
                      <div className="flex items-start gap-2.5 rounded-lg border bg-muted/20 p-2.5">
                        <Icon className="mt-0.5 size-4 shrink-0 text-primary" />
                        <div className="min-w-0">
                          <div className="text-xs text-muted-foreground">{label}</div>
                          <div className="break-words text-sm">
                            {value || tx("See YAML", "Xem YAML")}
                          </div>
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>
            ))}
            {!graph.rules.length && (
              <p className="my-3 text-sm">
                {tx("No rule diagram available.", "Chưa có sơ đồ cho mẫu này.")}
              </p>
            )}
            {graph.rules.some((rule) => rule.qualifiers) && (
              <p className="mt-2 text-xs text-muted-foreground">
                {tx(
                  "Scope lists selected YAML fields, not every requirement. Check match filters and exceptions before using this policy.",
                  "Phạm vi chỉ tóm tắt các trường trong YAML. Hãy kiểm tra bộ lọc và ngoại lệ trước khi dùng.",
                )}
              </p>
            )}
            <p className="mt-2 text-xs text-muted-foreground">
              {tx("Simulation support varies by rule.", "Trình mô phỏng không hỗ trợ mọi quy tắc.")}
            </p>

            {item.path === "policies/best-practices/require-labels.yaml" && (
              <LibrarySamplePods lang={lang} />
            )}
            <Button size="sm" disabled={present} onClick={() => stage(() => addExample(item))}>
              {present ? <Check /> : <Plus />}
              {present
                ? tx("Already in draft", "Đã có trong bản nháp")
                : tx("Add policy to draft", "Thêm policy vào bản nháp")}
            </Button>
            {group.pack && (
              <div className="mt-4 border-t pt-3">
                <p className="mb-2 text-xs text-muted-foreground">{group.pack.desc[lang]}</p>
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() => stage(() => addPack(group.pack!))}
                >
                  <Layers3 />
                  {tx("Add entire pack", "Thêm cả gói")} ({group.items.length})
                </Button>
              </div>
            )}
          </section>
        </div>
      </DialogContent>
    </Dialog>
  );
}
