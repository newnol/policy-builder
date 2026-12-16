import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { Studio } from "@/components/studio/Studio";
import { TEMPLATE_PACKS } from "@/lib/kyverno/packs";

vi.mock("@/components/scene/ClusterMap", () => ({ default: () => null }));
vi.mock("@/components/studio/YamlEditor", () => ({
  default: ({ value, onChange }: { value: string; onChange: (text: string) => void }) => (
    <textarea aria-label="YAML editor" value={value} onChange={(e) => onChange(e.target.value)} />
  ),
}));

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe("Studio parity provenance badges", () => {
  it("shows local simulation badge by default and expands honest disclaimer", () => {
    render(<Studio lang="en" onLang={() => {}} />);

    const localBadge = screen.getByRole("button", { name: /Local simulation/i });
    expect(localBadge).toHaveAttribute("aria-expanded", "false");

    fireEvent.click(localBadge);
    expect(localBadge).toHaveAttribute("aria-expanded", "true");
    expect(
      screen.getByText(/Local simulation and reference fixtures do not guarantee identical live cluster behavior/i),
    ).toBeInTheDocument();
  });

  it("shows CLI reference provenance for an unmodified pack policy and downgrades when edited", async () => {
    render(<Studio lang="en" onLang={() => {}} />);

    const editor = await screen.findByRole<HTMLTextAreaElement>("textbox", { name: "YAML editor" });
    const disallowCapabilitiesYaml = TEMPLATE_PACKS[0]!.files[0]!.yaml;
    fireEvent.change(editor, { target: { value: disallowCapabilitiesYaml } });
    fireEvent.click(screen.getByRole("button", { name: "Save & run" }));

    const cliBadge = screen.getByRole("button", {
      name: /Ref: CLI v1\.20\.0 — Evidence details for ValidatingPolicy\/disallow-capabilities/i,
    });
    fireEvent.click(cliBadge);
    expect(screen.getByText(/pack\/pss-baseline\/disallow-capabilities/)).toBeInTheDocument();
    expect(screen.getByText(/sha256:/)).toBeInTheDocument();

    fireEvent.change(editor, {
      target: { value: disallowCapabilitiesYaml.replace("- Audit", "- Deny") },
    });
    fireEvent.click(screen.getByRole("button", { name: "Save & run" }));

    const editedBadge = screen.getByRole("button", {
      name: /Edited · ref only — Evidence details for ValidatingPolicy\/disallow-capabilities/i,
    });
    expect(editedBadge).toHaveAttribute("aria-expanded", "true");
    expect(
      screen.getByText(/YAML differs from the reference fixture; badge links the example for reference only/i),
    ).toBeInTheDocument();
    fireEvent.click(editedBadge);
    expect(editedBadge).toHaveAttribute("aria-expanded", "false");
  }, 15_000);

  it("renders Vietnamese provenance strings cleanly", () => {
    render(<Studio lang="vi" onLang={() => {}} />);
    expect(screen.getByRole("button", { name: /Mô phỏng cục bộ/ })).toBeInTheDocument();
  });
});
