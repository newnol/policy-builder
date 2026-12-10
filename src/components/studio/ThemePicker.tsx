import { useEffect, useRef, useState } from "react";
import { CustomThemeEditor } from "./CustomThemeEditor";
import {
  customStorageKey,
  defaultCustomColors,
  paintCustomColors,
  readCustomColors,
  type CustomColors,
} from "@/lib/custom-theme";
import { Palette } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import {
  applyTheme,
  parseTheme,
  studioThemes,
  themeStorageKey,
  type StudioTheme,
} from "@/lib/studio-theme";
import type { Lang } from "@/lib/kyverno/types";

const names = {
  system: { vi: "Theo hệ thống", en: "System" },
  slate: { vi: "Slate · sáng", en: "Slate · Light" },
  midnight: { vi: "Midnight · xanh đêm", en: "Midnight · Night Blue" },
  graphite: { vi: "Graphite · xám đậm", en: "Graphite · Charcoal" },
  "github-dark": { vi: "GitHub Dark", en: "GitHub Dark" },
  custom: { vi: "Tùy chỉnh màu…", en: "Customize colors…" },
  "high-contrast": { vi: "Tối · tương phản cao", en: "Dark · High Contrast" },
} satisfies Record<StudioTheme, Record<Lang, string>>;

export function ThemePicker({ lang }: { readonly lang: Lang }) {
  const [theme, setTheme] = useState<StudioTheme>("system");
  const [custom, setCustom] = useState<CustomColors>(() => ({ ...defaultCustomColors }));
  const [editing, setEditing] = useState(false);
  const isOpeningEditor = useRef(false);
  const trigger = useRef<HTMLButtonElement>(null);
  const title = lang === "vi" ? "Giao diện" : "Appearance";

  useEffect(() => {
    // The bootstrap normally ran before hydration. Also support client navigation and tests.
    try {
      const colors = readCustomColors(localStorage.getItem(customStorageKey));
      paintCustomColors(colors);
      setCustom(colors);
      const restored = parseTheme(localStorage.getItem(themeStorageKey));
      applyTheme(restored);
      setTheme(restored);
    } catch {
      setTheme(parseTheme(document.documentElement.dataset["theme"]));
    }
    function sync(event: StorageEvent) {
      if (event.key !== themeStorageKey && event.key !== customStorageKey && event.key !== null)
        return;
      try {
        if (event.storageArea && event.storageArea !== localStorage) return;
      } catch {
        return;
      }
      if (event.key === customStorageKey || event.key === null) {
        const colors = readCustomColors(event.key === null ? null : event.newValue);
        paintCustomColors(colors);
        setCustom(colors);
        if (event.key === customStorageKey) return;
      }
      const next = parseTheme(event.key === null ? null : event.newValue);
      applyTheme(next);
      setTheme(next);
    }
    window.addEventListener("storage", sync);
    return () => window.removeEventListener("storage", sync);
  }, []);

  function choose(value: string) {
    const next = parseTheme(value);
    applyTheme(next);
    setTheme(next);
    try {
      if (next === "system") localStorage.removeItem(themeStorageKey);
      else localStorage.setItem(themeStorageKey, next);
    } catch {
      /* The current tab still uses the selected palette. */
    }
  }

  function saveCustom(colors: CustomColors) {
    paintCustomColors(colors);
    setCustom(colors);
    try {
      localStorage.setItem(customStorageKey, JSON.stringify(colors));
    } catch {
      /* Session only. */
    }
    choose("custom");
    setEditing(false);
  }
  return (
    <>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button
            ref={trigger}
            type="button"
            size="sm"
            variant="outline"
            className="h-8 shrink-0 gap-1.5 px-2"
            aria-label={title}
            title={`${title}: ${names[theme][lang]}`}
          >
            <Palette className="size-4" aria-hidden />
            <span className="hidden sm:inline">{title}</span>
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent
          align="end"
          onCloseAutoFocus={(event) => {
            if (isOpeningEditor.current) {
              event.preventDefault();
              isOpeningEditor.current = false;
            }
          }}
        >
          <DropdownMenuRadioGroup
            value={theme}
            onValueChange={(value) => {
              if (value !== "custom") choose(value);
            }}
            aria-label={title}
          >
            {studioThemes.map((value) => (
              <DropdownMenuRadioItem
                key={value}
                value={value}
                className="min-h-9"
                onSelect={() => {
                  if (value !== "custom") return;
                  isOpeningEditor.current = true;
                  setEditing(true);
                }}
              >
                {names[value][lang]}
              </DropdownMenuRadioItem>
            ))}
          </DropdownMenuRadioGroup>
        </DropdownMenuContent>
      </DropdownMenu>
      {editing && (
        <CustomThemeEditor
          lang={lang}
          initial={custom}
          save={saveCustom}
          close={() => setEditing(false)}
          restoreFocus={() => trigger.current?.focus()}
        />
      )}
    </>
  );
}
