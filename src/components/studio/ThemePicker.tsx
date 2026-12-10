import { useEffect, useState } from "react";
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
  "high-contrast": { vi: "Tối · tương phản cao", en: "Dark · High Contrast" },
} satisfies Record<StudioTheme, Record<Lang, string>>;

export function ThemePicker({ lang }: { readonly lang: Lang }) {
  const [theme, setTheme] = useState<StudioTheme>("system");
  const title = lang === "vi" ? "Giao diện" : "Appearance";

  useEffect(() => {
    // The bootstrap normally ran before hydration. Also support client navigation and tests.
    try {
      const restored = parseTheme(localStorage.getItem(themeStorageKey));
      applyTheme(restored);
      setTheme(restored);
    } catch {
      setTheme(parseTheme(document.documentElement.dataset["theme"]));
    }
    function sync(event: StorageEvent) {
      if (event.key !== themeStorageKey && event.key !== null) return;
      try {
        if (event.storageArea && event.storageArea !== localStorage) return;
      } catch {
        return;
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

  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button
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
      <DropdownMenuContent align="end">
        <DropdownMenuRadioGroup value={theme} onValueChange={choose} aria-label={title}>
          {studioThemes.map((value) => (
            <DropdownMenuRadioItem key={value} value={value} className="min-h-9">
              {names[value][lang]}
            </DropdownMenuRadioItem>
          ))}
        </DropdownMenuRadioGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
