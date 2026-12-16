import {
  BarChart3,
  ChevronDown,
  Copy,
  Database,
  Download,
  FileCode2,
  FileText,
  FolderOpen,
  RotateCcw,
  ShieldCheck,
  TestTube2,
  Upload,
} from "lucide-react";
import type { MutableRefObject, RefObject } from "react";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import type { T } from "@/lib/i18n";
import type { Lang, Score } from "@/lib/kyverno/types";
import { cn } from "@/lib/utils";
import { Segmented } from "./parts";
import { type MobilePane } from "./studio-helpers";
import { ThemePicker } from "./ThemePicker";

export interface StudioHeaderProps {
  lang: Lang;
  onLang: (lang: Lang) => void;
  t: T;
  dirty: boolean;
  score: Score | undefined;
  mobilePane: MobilePane;
  onShowMobilePane: (pane: MobilePane) => void;
  importOpener: RefObject<HTMLButtonElement | null>;
  mobileEditorButton: RefObject<HTMLButtonElement | null>;
  mobileResultsButton: RefObject<HTMLButtonElement | null>;
  focusRecovery: MutableRefObject<boolean>;
  yamlFileInput: RefObject<HTMLInputElement | null>;
  folderInput: RefObject<HTMLInputElement | null>;
  wsInput: RefObject<HTMLInputElement | null>;
  onFilesPicked: (list: FileList | null) => Promise<void>;
  onWorkspacePicked: (list: FileList | null) => Promise<void>;
  onExportWorkspace: () => void;
  onCopyMarkdownReport?: (() => void | Promise<void>) | undefined;
  onDownloadMarkdownReport?: (() => void) | undefined;
  onDownloadKyvernoTest?: (() => void) | undefined;
  onOpenRecovery: () => void;
  onResetWorkspace: () => void;
}

export default function StudioHeader({
  lang,
  onLang,
  t,
  dirty,
  score,
  mobilePane,
  onShowMobilePane,
  importOpener,
  mobileEditorButton,
  mobileResultsButton,
  focusRecovery,
  yamlFileInput,
  folderInput,
  wsInput,
  onFilesPicked,
  onWorkspacePicked,
  onExportWorkspace,
  onCopyMarkdownReport,
  onDownloadMarkdownReport,
  onDownloadKyvernoTest,
  onOpenRecovery,
  onResetWorkspace,
}: StudioHeaderProps) {
  return (
    <header className="sticky top-0 z-20 border-b bg-card">
      <div className="mx-auto flex max-w-[1900px] flex-wrap items-center gap-3 px-4 py-2.5">
        <div className="mr-auto flex min-w-0 items-center gap-2">
          <ShieldCheck className="size-4 shrink-0 text-primary" aria-hidden />
          <h1 className="truncate text-sm font-semibold tracking-tight text-foreground">Kyverno Policy Studio</h1>
        </div>
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button size="sm" variant="outline" className="h-8 gap-1.5" ref={importOpener} data-testid="workspace-menu">
              <FolderOpen className="size-3.5" />
              {t("wsMenu")}
              <ChevronDown className="size-3 opacity-70" />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent
            align="end"
            className="w-60"
            onCloseAutoFocus={(e) => {
              if (focusRecovery.current) {
                e.preventDefault();
                focusRecovery.current = false;
                document.getElementById("workspace-recovery")?.focus();
              }
            }}
          >
            <DropdownMenuItem onSelect={() => yamlFileInput.current?.click()}>
              <FileCode2 className="mr-2 size-4" />
              {t("importYamlFiles")}
            </DropdownMenuItem>
            <DropdownMenuItem onSelect={() => folderInput.current?.click()}>
              <FolderOpen className="mr-2 size-4" />
              {t("importFolder")}
            </DropdownMenuItem>
            <DropdownMenuSeparator />
            <DropdownMenuItem onSelect={() => wsInput.current?.click()}>
              <Upload className="mr-2 size-4" />
              {t("openWs")}
            </DropdownMenuItem>
            <DropdownMenuItem onSelect={onExportWorkspace}>
              <Download className="mr-2 size-4" />
              {t("saveWs")}
            </DropdownMenuItem>
            {(onCopyMarkdownReport || onDownloadMarkdownReport || onDownloadKyvernoTest) && (
              <>
                <DropdownMenuSeparator />
                {onCopyMarkdownReport && (
                  <DropdownMenuItem onSelect={() => void onCopyMarkdownReport()}>
                    <Copy className="mr-2 size-4" />
                    {t("exportCopyMd")}
                  </DropdownMenuItem>
                )}
                {onDownloadMarkdownReport && (
                  <DropdownMenuItem onSelect={onDownloadMarkdownReport}>
                    <FileText className="mr-2 size-4" />
                    {t("exportDownloadMd")}
                  </DropdownMenuItem>
                )}
                {onDownloadKyvernoTest && (
                  <DropdownMenuItem onSelect={onDownloadKyvernoTest}>
                    <TestTube2 className="mr-2 size-4" />
                    {t("exportKyvernoTest")}
                  </DropdownMenuItem>
                )}
              </>
            )}
            <DropdownMenuSeparator />
            <DropdownMenuItem onSelect={() => { focusRecovery.current = true; onOpenRecovery(); }}>
              <Database className="mr-2 size-4" aria-hidden />
              {lang === "vi" ? "Khôi phục trong trình duyệt" : "Browser recovery"}
            </DropdownMenuItem>
            <DropdownMenuItem onSelect={onResetWorkspace}>
              <RotateCcw className="mr-2 size-4" />
              {t("resetWs")}
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
        <span className="hidden h-4 w-px bg-border sm:block" aria-hidden />
        <ThemePicker lang={lang} />
        <Segmented<Lang>
          label={t("langAria")}
          value={lang}
          onChange={onLang}
          options={[
            { value: "vi", label: "Tiếng Việt" },
            { value: "en", label: "English" },
          ]}
        />
        <input
          ref={yamlFileInput}
          type="file"
          multiple
          accept=".yaml,.yml"
          className="hidden"
          onChange={(e) => {
            void onFilesPicked(e.target.files);
            e.target.value = "";
          }}
        />
        <input
          ref={folderInput}
          type="file"
          multiple
          className="hidden"
          {...({ webkitdirectory: "" } as Record<string, string>)}
          onChange={(e) => {
            void onFilesPicked(e.target.files);
            e.target.value = "";
          }}
        />
        <input
          ref={wsInput}
          type="file"
          accept=".json,application/json"
          className="hidden"
          onChange={(e) => {
            void onWorkspacePicked(e.target.files);
            e.target.value = "";
          }}
        />
      </div>
      <nav aria-label={t("studioViews")} className="border-t bg-card px-4 py-1 lg:hidden">
        <div className="grid grid-cols-2 gap-1 rounded-md bg-secondary/80 p-0.5">
          <Button
            ref={mobileEditorButton}
            type="button"
            variant="ghost"
            aria-pressed={mobilePane === "editor"}
            aria-controls="studio-editor"
            onClick={() => onShowMobilePane("editor")}
            className={cn("h-11 min-w-0 justify-center px-2 text-xs", mobilePane === "editor" && "bg-card shadow-xs")}
          >
            <FileCode2 aria-hidden />
            {t("studioEdit")}
            {dirty && (
              <>
                <span aria-hidden className="size-1.5 shrink-0 rounded-full bg-audit-ink" />
                <span className="sr-only">{t("unsaved")}</span>
              </>
            )}
          </Button>
          <Button
            ref={mobileResultsButton}
            type="button"
            variant="ghost"
            aria-pressed={mobilePane === "results"}
            aria-controls="studio-results"
            onClick={() => onShowMobilePane("results")}
            className={cn("h-11 min-w-0 justify-center px-2 text-xs", mobilePane === "results" && "bg-card shadow-xs")}
          >
            <BarChart3 aria-hidden />
            {t("studioResults")}
            {(dirty || (score?.blocked ?? 0) > 0) && (
              <span className="truncate rounded-sm bg-muted px-1 text-[10px] font-normal text-muted-foreground">
                {dirty ? t("studioPrevious") : t("studioBlocked").replace("{n}", String(score?.blocked ?? 0))}
              </span>
            )}
          </Button>
        </div>
      </nav>
    </header>
  );
}
