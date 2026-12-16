import type { RefObject } from "react";
import { Button } from "@/components/ui/button";
import type { T } from "@/lib/i18n";
import type { ReviewItem } from "@/lib/import";
import type { Source } from "@/lib/kyverno/types";
import { SOURCES } from "./studio-helpers";

export interface ImportReviewPanelProps {
  t: T;
  review: ReviewItem[];
  reviewList: RefObject<HTMLUListElement | null>;
  reviewChecked: ReadonlySet<string>;
  replaceDefaults: boolean;
  onToggleChecked: (path: string) => void;
  onChangeRole: (path: string, role: Source) => void;
  onChangeReplaceDefaults: (checked: boolean) => void;
  onConfirm: (runNow: boolean) => void;
  onCancel: () => void;
}

export default function ImportReviewPanel({
  t,
  review,
  reviewList,
  reviewChecked,
  replaceDefaults,
  onToggleChecked,
  onChangeRole,
  onChangeReplaceDefaults,
  onConfirm,
  onCancel,
}: ImportReviewPanelProps) {
  return (
    <div className="border-b bg-accent p-3" data-testid="import-review">
      <p className="text-[13px] font-semibold text-accent-foreground">{t("reviewTitle")}</p>
      <ul ref={reviewList} className="mt-1.5 max-h-48 space-y-1 overflow-auto">
        {review.map((item) => (
          <li key={item.path} className="flex flex-wrap items-center gap-2 text-xs">
            <label className="inline-flex min-w-0 items-center gap-1">
              <input
                type="checkbox"
                checked={reviewChecked.has(item.path)}
                aria-label={item.path}
                onChange={() => onToggleChecked(item.path)}
              />
              <span className="truncate font-mono">{item.path}</span>
            </label>
            <select
              aria-label={`${item.path} role`}
              value={item.role}
              className="h-7 rounded-md border bg-background px-1"
              onChange={(e) => onChangeRole(item.path, e.target.value as Source)}
            >
              {SOURCES.map((s) => (
                <option key={s} value={s}>
                  {t(`tab_${s}`)}
                </option>
              ))}
            </select>
            <span className={item.error ? "font-medium text-block" : "text-muted-foreground"}>
              {item.error ? item.error : `${item.docs} doc · ${item.kinds.join(", ") || "?"}`}
            </span>
          </li>
        ))}
      </ul>
      <label className="mt-2 inline-flex items-center gap-1.5 text-xs text-accent-foreground">
        <input
          type="checkbox"
          checked={replaceDefaults}
          onChange={(e) => onChangeReplaceDefaults(e.target.checked)}
        />
        {t("replaceDefaults")}
      </label>
      <div className="mt-2 flex flex-wrap gap-2">
        <Button size="sm" className="h-8" onClick={() => onConfirm(true)}>
          {t("importAddRun")}
        </Button>
        <Button size="sm" variant="outline" className="h-8" onClick={() => onConfirm(false)}>
          {t("importAddDraft")}
        </Button>
        <Button size="sm" variant="ghost" className="h-8" onClick={onCancel}>
          {t("importCancel")}
        </Button>
      </div>
    </div>
  );
}
