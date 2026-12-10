import { useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import type { Lang } from "@/lib/kyverno/types";
import { forgetRecovery, readRecovery, RECOVERY_FLAG, RecoveryConflict, writeRecovery, type RecoveryRecord, type RecoverySnapshot } from "@/lib/workspace-recovery";

type Mode = "off" | "loading" | "offered" | "active" | "failed" | "conflict" | "deleteFailed";
const messages = {
  off: ["Chưa lưu bản sao trên máy.", "No local copy is being saved."],
  loading: ["Đang kiểm tra bộ nhớ…", "Checking browser storage…"],
  offered: ["Có bản nháp đã lưu trong trình duyệt này.", "A draft is available in this browser."],
  saving: ["Đang lưu bản nháp…", "Saving draft…"],
  saved: ["Đã lưu bản nháp trong trình duyệt.", "Draft saved in this browser."],
  failed: ["Không thể lưu hoặc đọc bản sao. Hãy xuất workspace .json.", "Recovery unavailable. Export the workspace as .json."],
  deleteFailed: ["Chưa xóa được bản sao. Hãy thử lại hoặc xóa dữ liệu trang trong cài đặt trình duyệt.", "Could not delete the saved copy. Try again or clear this site’s data in browser settings."],
  conflict: ["Tab khác đã đổi bản sao. Không ghi đè. Xuất .json trước khi tải lại.", "Another tab changed the saved copy. Nothing was overwritten. Export .json before reloading."],
} as const;

function sameSnapshot(a: RecoverySnapshot, b: RecoverySnapshot | null): boolean {
  return !!b && a.files === b.files && a.appliedFiles === b.appliedFiles && a.tab === b.tab
    && a.activePaths === b.activePaths && a.disabledPolicies.length === b.disabledPolicies.length
    && a.disabledPolicies.every((name, i) => name === b.disabledPolicies[i]);
}

export function WorkspaceRecovery({ lang, snapshot, onRestore, open, setOpen, onClose }: Readonly<{
  lang: Lang; snapshot: RecoverySnapshot; onRestore: (record: RecoverySnapshot) => void; open: boolean; setOpen: (open: boolean) => void; onClose: () => void;
}>) {
  const vi = lang === "vi";
  const [mode, setMode] = useState<Mode>("off");
  const [saved, setSaved] = useState<RecoverySnapshot | null>(null);
  const offered = useRef<RecoveryRecord | null>(null);
  const revision = useRef<string | null>(null);
  const queue = useRef(Promise.resolve());
  const generation = useRef(0);
  const initial = useRef(snapshot);
  const current = useRef(snapshot);
  current.current = snapshot;

  function inspect(enable: boolean) {
    const op = ++generation.current;
    setMode("loading");
    void (async () => {
      try {
        // Only this explicitly enabled preference goes in localStorage, never the YAML.
        if (enable) localStorage.setItem(RECOVERY_FLAG, "1");
        const record = await readRecovery();
        if (generation.current !== op) return;
        revision.current = record?.revision ?? null;
        offered.current = record;
        if (record) { setMode("offered"); setOpen(true); }
        else if (enable) setMode("active");
        else setMode("off");
      } catch { if (generation.current === op) { setMode("failed"); setOpen(true); } }
    })();
  }
  useEffect(() => {
    try { if (localStorage.getItem(RECOVERY_FLAG) === "1") inspect(false); }
    catch { /* No saved data is expected unless the owner opts in. */ }
    return () => { generation.current += 1; };
    // Read only once on mount, not whenever a draft changes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    if (mode !== "active" || sameSnapshot(snapshot, saved)) return;
    const op = generation.current;
    const timer = setTimeout(() => {
      queue.current = queue.current.then(async () => {
        if (generation.current !== op || current.current !== snapshot) return;
        try {
          revision.current = await writeRecovery(snapshot, revision.current);
          if (generation.current === op) setSaved(snapshot);
        } catch (error) {
          if (generation.current !== op) return;
          ++generation.current;
          setMode(error instanceof RecoveryConflict ? "conflict" : "failed");
          setOpen(true);
        }
      });
    }, 180);
    return () => clearTimeout(timer);
  }, [mode, snapshot, saved, setOpen]);

  function restore() {
    const record = offered.current;
    if (!record) return;
    if (snapshot !== initial.current && !window.confirm(vi ? "Thay workspace hiện tại bằng bản nháp đã lưu?" : "Replace the current workspace with the saved draft?")) return;
    onRestore(record.snapshot);
    setSaved(record.snapshot);
    offered.current = null;
    setMode("active");
  }

  function forget() {
    if (!window.confirm(vi ? "Tắt khôi phục và xóa bản sao chung của trình duyệt? Nội dung đang mở vẫn còn." : "Turn off recovery and delete this browser’s shared copy? The open workspace will remain.")) return;
    const op = ++generation.current;
    setMode("loading");
    try { localStorage.removeItem(RECOVERY_FLAG); }
    catch { /* Still try to remove the saved copy if the preference is inaccessible. */ }
    queue.current = queue.current.then(async () => {
      try {
        await forgetRecovery();
        if (generation.current !== op) return;
        revision.current = null; offered.current = null; setSaved(null); setMode("off");
      } catch { if (generation.current === op) setMode("deleteFailed"); }
    });
  }
  if (!open) return null;
  let status: keyof typeof messages;
  if (mode !== "active") status = mode;
  else status = sameSnapshot(snapshot, saved) ? "saved" : "saving";
  return <section id="workspace-recovery" tabIndex={-1} data-testid="recovery-panel" aria-label={vi ? "Khôi phục trong trình duyệt" : "Browser recovery"} className="mx-4 my-2 rounded-md border bg-card p-3 text-sm">
    <p><strong>{vi ? "Khôi phục trong trình duyệt" : "Browser recovery"}</strong></p>
    <output data-testid="recovery-status" className="mt-1 block">{messages[status][vi ? 0 : 1]}</output>
    <p className="my-2 text-xs text-muted-foreground">{vi ? "Lưu cả YAML gốc, có thể chứa Secret, trong hồ sơ trình duyệt này. Không tải lên mạng. Muốn giữ bản sao độc lập, hãy xuất .json." : "Stores original YAML, which may contain Secrets, in this browser profile. Nothing is uploaded. Export .json for an independent backup."}</p>
    <div className="flex flex-wrap gap-2">
      {mode === "off" && <Button size="sm" data-testid="recovery-enable" onClick={() => inspect(true)}>{vi ? "Bật lưu bản nháp" : "Enable local recovery"}</Button>}
      {mode === "offered" && <Button size="sm" data-testid="recovery-restore" onClick={restore}>{vi ? "Khôi phục bản nháp" : "Restore draft"}</Button>}
      {(mode === "active" || mode === "offered" || mode === "conflict" || mode === "failed" || mode === "deleteFailed") && <Button size="sm" variant="outline" data-testid="recovery-forget" onClick={forget}>{vi ? "Tắt và xóa bản sao" : "Turn off and delete copy"}</Button>}
      <Button size="sm" variant="ghost" onClick={onClose}>{vi ? "Đóng" : "Close"}</Button>
    </div>
  </section>;
}
