import { useEffect, useId, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { Check, ChevronDown } from "lucide-react";

interface Props {
  path: string;
  files: readonly { path: string }[];
  vi: boolean;
  select: (path: string) => void;
  children: ReactNode;
}

export function EditorFileChooser({ path, files, vi, select, children }: Props) {
  const [mode, setMode] = useState<"closed" | "hover" | "pinned">("closed");
  const open = mode !== "closed";
  const root = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const moveFocus = useRef(false);
  const id = useId();
  const label = vi ? "Chuyển file" : "Switch file";

  useLayoutEffect(() => {
    if (mode !== "pinned" || !moveFocus.current) return;
    moveFocus.current = false;
    list.current?.querySelector<HTMLButtonElement>('[aria-current="true"]')?.focus();
  }, [mode]);

  useEffect(() => {
    if (!open) return;
    const outside = (e: PointerEvent) => {
      if (!root.current?.contains(e.target as Node)) setMode("closed");
    };
    const escape = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || e.defaultPrevented) return;
      if (root.current?.contains(document.activeElement)) {
        e.preventDefault();
        trigger.current?.focus();
      }
      setMode("closed");
    };
    document.addEventListener("pointerdown", outside);
    document.addEventListener("keydown", escape);
    return () => {
      document.removeEventListener("pointerdown", outside);
      document.removeEventListener("keydown", escape);
    };
  }, [open]);

  return (
    <div
      ref={root}
      className="relative min-w-0 flex-1"
      onMouseLeave={() =>
        setMode((prev) =>
          prev === "hover" && !list.current?.contains(document.activeElement) ? "closed" : prev,
        )
      }
      onBlur={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget)) setMode("closed");
      }}
    >
      <button
        ref={trigger}
        type="button"
        aria-label={label + ": " + path}
        title={path}
        aria-expanded={open}
        aria-controls={open ? id : undefined}
        onMouseEnter={() => setMode((prev) => (prev === "closed" ? "hover" : prev))}
        onClick={() => setMode((prev) => (prev === "pinned" ? "closed" : "pinned"))}
        onKeyDown={(e) => {
          if (e.key !== "ArrowDown" && e.key !== "Enter" && e.key !== " ") return;
          e.preventDefault();
          if (mode === "pinned")
            list.current?.querySelector<HTMLButtonElement>('[aria-current="true"]')?.focus();
          else {
            moveFocus.current = true;
            setMode("pinned");
          }
        }}
        className="flex min-h-9 max-w-full items-center gap-1 rounded px-1 py-1 font-mono text-xs hover:bg-muted focus-visible:outline-2 focus-visible:outline-ring lg:min-h-7"
      >
        <span className="truncate">{path}</span>
        <ChevronDown aria-hidden="true" size={13} className="shrink-0" />
      </button>
      {open && (
        <div
          id={id}
          className="absolute left-0 top-full z-40 w-max max-w-full rounded-md border bg-popover p-1 text-popover-foreground shadow-lg"
        >
          <div
            ref={list}
            role="group"
            aria-label={vi ? "Các file trong thẻ" : "Files in this tab"}
            className="max-h-[min(48vh,20rem)] overflow-y-auto"
            onKeyDown={(e) => {
              const keys = ["ArrowDown", "ArrowUp", "Home", "End"];
              if (!keys.includes(e.key)) return;
              const buttons = Array.from(e.currentTarget.querySelectorAll("button"));
              const index = buttons.indexOf(e.target as HTMLButtonElement);
              if (index < 0) return;
              e.preventDefault();
              let next = 0;
              if (e.key === "End") next = buttons.length - 1;
              if (e.key === "ArrowDown") next = (index + 1) % buttons.length;
              if (e.key === "ArrowUp") next = (index - 1 + buttons.length) % buttons.length;
              buttons[next]?.focus();
            }}
          >
            {files.map((f) => (
              <button
                key={f.path}
                type="button"
                title={f.path}
                aria-current={f.path === path ? "true" : undefined}
                onClick={() => {
                  select(f.path);
                  trigger.current?.focus();
                  setMode("closed");
                }}
                className="flex min-h-10 w-full items-center gap-2 rounded px-2 py-1.5 text-left font-mono text-xs hover:bg-muted focus-visible:bg-muted aria-current:bg-muted lg:min-h-8"
              >
                <span className="w-3 shrink-0">
                  {f.path === path && <Check aria-hidden="true" size={12} />}
                </span>
                <span className="min-w-0 break-all">{f.path}</span>
              </button>
            ))}
          </div>
          <details className="border-t px-2 py-1 text-xs">
            <summary className="cursor-pointer py-1">
              {vi ? "Cài đặt file" : "File settings"}
            </summary>
            {children}
          </details>
        </div>
      )}
    </div>
  );
}
