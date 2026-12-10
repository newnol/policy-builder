import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { WorkspaceRecovery } from "@/components/studio/WorkspaceRecovery";
import { forgetRecovery, mayReplace, readRecovery, RECOVERY_FLAG, RecoveryConflict, validRecovery, writeRecovery, type RecoverySnapshot } from "@/lib/workspace-recovery";

vi.mock("@/lib/workspace-recovery", async (original) => ({
  ...await original<typeof import("@/lib/workspace-recovery")>(),
  readRecovery: vi.fn(), writeRecovery: vi.fn(), forgetRecovery: vi.fn(),
}));
const fixture: RecoverySnapshot = {
  files: [{ path: "policy.yaml", role: "policy", content: "unapplied", enabled: true }],
  appliedFiles: [{ path: "policy.yaml", role: "policy", content: "last run", enabled: true }],
  activePaths: {policy:"policy.yaml", context:"", resources:""}, tab: "policy", disabledPolicies: ["synthetic"],
};
const props = () => ({ lang: "en" as const, snapshot: fixture, open: true, setOpen: vi.fn(), onClose: vi.fn(), onRestore: vi.fn() });
afterEach(() => { cleanup(); localStorage.clear(); vi.resetAllMocks(); vi.restoreAllMocks(); });

it("does not access IndexedDB until opted in or claim saved before commit", async () => {
  vi.mocked(readRecovery).mockResolvedValue(null);
  let commit!: (r: string) => void;
  vi.mocked(writeRecovery).mockImplementation(() => new Promise(resolve => { commit = resolve; }));
  render(<WorkspaceRecovery {...props()} />);
  expect(readRecovery).not.toHaveBeenCalled();
  fireEvent.click(screen.getByTestId("recovery-enable"));
  await waitFor(() => expect(writeRecovery).toHaveBeenCalledWith(fixture, null));
  expect(screen.getByTestId("recovery-status")).toHaveTextContent("Saving draft");
  commit("first-revision");
  await screen.findByText("Draft saved in this browser.");
});

it("offers previous draft without replacing typing or applying it on hydration", async () => {
  localStorage.setItem(RECOVERY_FLAG, "1");
  vi.mocked(readRecovery).mockResolvedValue({ version: 1, revision: "saved", snapshot: fixture });
  const p = props();
  const view = render(<WorkspaceRecovery {...p} />);
  await screen.findByTestId("recovery-restore");
  view.rerender(<WorkspaceRecovery {...p} snapshot={{ ...fixture, files: [] }} />);
  const confirm = vi.spyOn(window, "confirm").mockReturnValue(false);
  fireEvent.click(screen.getByTestId("recovery-restore"));
  expect(p.onRestore).not.toHaveBeenCalled();
  expect(writeRecovery).not.toHaveBeenCalled();
  confirm.mockReturnValue(true);
  fireEvent.click(screen.getByTestId("recovery-restore"));
  expect(p.onRestore).toHaveBeenCalledWith(fixture);
});

it("reports a competing write or deletion without silently retrying it", async () => {
  vi.mocked(readRecovery).mockResolvedValue(null);
  vi.mocked(writeRecovery).mockRejectedValue(new RecoveryConflict());
  render(<WorkspaceRecovery {...props()} />);
  fireEvent.click(screen.getByTestId("recovery-enable"));
  await screen.findByText(/Nothing was overwritten/);
  expect(writeRecovery).toHaveBeenCalledTimes(1);
});

it("supports an explicit confirmed wipe and does not claim to save when quota is unavailable", async () => {
  vi.mocked(readRecovery).mockResolvedValue(null);
  vi.mocked(writeRecovery).mockRejectedValue(new DOMException("Full", "QuotaExceededError"));
  render(<WorkspaceRecovery {...props()} />);
  fireEvent.click(screen.getByTestId("recovery-enable"));
  await screen.findByText(/Recovery unavailable/);
  vi.spyOn(window, "confirm").mockReturnValueOnce(false).mockReturnValueOnce(true);
  fireEvent.click(screen.getByTestId("recovery-forget"));
  expect(forgetRecovery).not.toHaveBeenCalled();
  fireEvent.click(screen.getByTestId("recovery-forget"));
  await screen.findByTestId("recovery-enable");
  expect(forgetRecovery).toHaveBeenCalledOnce();
  expect(localStorage.getItem(RECOVERY_FLAG)).toBeNull();
});

it("bounds both snapshots, rejects malformed records, and requires a matching generation", () => {
  expect(validRecovery(fixture)).toBe(true);
  expect(validRecovery({...fixture, appliedFiles: [...fixture.files, ...fixture.files]})).toBe(false);
  expect(validRecovery({...fixture, files:[{...fixture.files[0], content:"a".repeat(4_000_000)}]})).toBe(false);
  expect(validRecovery({...fixture, tab:"unknown"})).toBe(false);
  expect(mayReplace(undefined, null)).toBe(true);
  expect(mayReplace(undefined, "deleted")).toBe(false);
  expect(mayReplace({revision:"other"}, null)).toBe(false);
  expect(mayReplace({revision:"other"}, "mine")).toBe(false);
  expect(mayReplace({revision:"mine"}, "mine")).toBe(true);
});

it("disables recovery before attempting deletion and reports deletion failure", async () => {
  localStorage.setItem(RECOVERY_FLAG, "1");
  vi.mocked(readRecovery).mockResolvedValue({ version: 1, revision: "saved", snapshot: fixture });
  vi.mocked(forgetRecovery).mockImplementation(async () => {
    expect(localStorage.getItem(RECOVERY_FLAG)).toBeNull();
    throw new Error("Storage unavailable");
  });
  render(<WorkspaceRecovery {...props()} />);
  await screen.findByTestId("recovery-restore");
  vi.spyOn(window, "confirm").mockReturnValue(true);
  fireEvent.click(screen.getByTestId("recovery-forget"));
  await screen.findByText(/Could not delete the saved copy/);
  expect(screen.getByTestId("recovery-forget")).toBeInTheDocument();
  expect(localStorage.getItem(RECOVERY_FLAG)).toBeNull();
});
