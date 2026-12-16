import { Check, ChevronDown, FilePlus2, PanelLeft, PanelLeftClose, Play } from "lucide-react";
import type { MutableRefObject, RefObject } from "react";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import type { T } from "@/lib/i18n";
import { TEMPLATE_PACKS } from "@/lib/kyverno/packs";
import { TEMPLATES, type TemplatePack } from "@/lib/kyverno/samples";
import type { Lang } from "@/lib/kyverno/types";
import type { WorkspaceEntry } from "@/lib/workspace";
import { PolicyLibrary } from "./PolicyLibrary";

export interface EditorToolbarProps {
  lang: Lang;
  t: T;
  files: WorkspaceEntry[];
  editorOpen: boolean;
  explorerOpen: boolean;
  saving: boolean;
  labelDemoOpen: boolean;
  examplesButton: RefObject<HTMLButtonElement | null>;
  openingLabelDemo: MutableRefObject<boolean>;
  labelDemoRunButton: RefObject<HTMLButtonElement | null>;
  onCollapseEditor: () => void;
  onToggleExplorer: () => void;
  onAddExamples: (templates: readonly { id: string; yaml: string }[]) => void;
  onAddExample: (tpl: { id: string; yaml: string }) => void;
  onOpenLabelDemo: () => void;
  onAddPack: (pack: TemplatePack) => void;
  onSave: () => void;
}

export default function EditorToolbar({
  lang,
  t,
  files,
  editorOpen,
  explorerOpen,
  saving,
  labelDemoOpen,
  examplesButton,
  openingLabelDemo,
  labelDemoRunButton,
  onCollapseEditor,
  onToggleExplorer,
  onAddExamples,
  onAddExample,
  onOpenLabelDemo,
  onAddPack,
  onSave,
}: EditorToolbarProps) {
  return (
    <div className="flex flex-wrap items-center gap-2 border-b px-2.5 py-2 sm:px-3">
      <Button
        type="button"
        variant="ghost"
        size="icon"
        className="hidden size-8 shrink-0 lg:inline-flex"
        onClick={onCollapseEditor}
        aria-expanded={editorOpen}
        aria-controls="editor-content"
        aria-label={lang === "vi" ? "Thu gọn editor" : "Collapse editor"}
      >
        <PanelLeftClose className="size-4" />
      </Button>
      <Button
        type="button"
        variant="outline"
        size="sm"
        className="h-11 gap-1.5 px-2.5 text-xs lg:h-8"
        data-testid="toggle-file-rail"
        aria-expanded={explorerOpen}
        aria-label={t("toggleFileRail")}
        onClick={onToggleExplorer}
      >
        <PanelLeft className="size-3.5" />
        <span>{t("filesLabel")}</span>
        <span className="text-[11px] tabular-nums text-muted-foreground">({files.length})</span>
      </Button>
      <div className="contents sm:ml-auto sm:flex sm:min-w-0 sm:flex-wrap sm:items-center sm:gap-2 lg:contents">
        <PolicyLibrary lang={lang} files={files} addExamples={onAddExamples} />
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button
              type="button"
              size="sm"
              variant="ghost"
              className="h-11 gap-1.5 text-xs lg:h-8"
              ref={examplesButton}
              data-testid="examples-menu"
              aria-label={t("examples")}
              title={t("examples")}
            >
              <FilePlus2 className="size-3.5" />
              <span className="lg:sr-only xl:not-sr-only">{t("examples")}</span>
              <ChevronDown className="hidden size-3 opacity-70 sm:block" />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent
            align="end"
            className="w-72 max-w-[calc(100vw-2rem)]"
            onCloseAutoFocus={(event) => {
              if (!openingLabelDemo.current) return;
              openingLabelDemo.current = false;
              if (labelDemoRunButton.current) {
                event.preventDefault();
                labelDemoRunButton.current.focus();
              }
            }}
          >
            <DropdownMenuLabel className="text-[11px] font-normal text-muted-foreground">
              {t("addExampleHint")}
            </DropdownMenuLabel>
            <DropdownMenuSeparator />
            {TEMPLATES.map((tpl) => {
              const alreadyPresent = files.some(
                (entry) => entry.role === "policy" && entry.content.trim() === tpl.yaml.trim(),
              );
              return (
                <DropdownMenuItem key={tpl.id} onSelect={() => onAddExample(tpl)} className="gap-2 text-xs">
                  <span className="min-w-0 flex-1 truncate">{tpl.title[lang]}</span>
                  {alreadyPresent && <Check className="size-3.5 shrink-0 text-primary" aria-hidden />}
                </DropdownMenuItem>
              );
            })}
            <DropdownMenuSeparator />
            <DropdownMenuItem
              aria-controls={labelDemoOpen ? "require-labels-demo" : undefined}
              aria-expanded={labelDemoOpen}
              onSelect={onOpenLabelDemo}
              className="text-xs"
            >
              {t("labelDemoTitle")}: <code>require-labels</code>
            </DropdownMenuItem>
            <DropdownMenuSeparator />
            <DropdownMenuLabel>{t("templatePacks")}</DropdownMenuLabel>
            <div className="px-2 pb-1 text-xs text-muted-foreground">{t("packCreateOnly")}</div>
            {TEMPLATE_PACKS.map((pack) => (
              <DropdownMenuItem key={pack.id} data-testid={`pack-${pack.id}`} onSelect={() => onAddPack(pack)} className="flex-col items-start gap-0.5">
                <span className="font-medium">{pack.title[lang]}</span>
                <span className="text-xs text-muted-foreground">{pack.desc[lang]}</span>
              </DropdownMenuItem>
            ))}
          </DropdownMenuContent>
        </DropdownMenu>
        <Button size="sm" className="ml-auto h-11 sm:ml-0 lg:ml-auto lg:h-8" aria-busy={saving} onClick={onSave}>
          <Play />
          {t("save")}
        </Button>
      </div>
    </div>
  );
}
