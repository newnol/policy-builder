import { useId, useState } from "react";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  customRoles,
  defaultCustomColors,
  readableCustomColor,
  type CustomColors,
  type CustomRole,
} from "@/lib/custom-theme";
import type { Lang } from "@/lib/kyverno/types";

const labels: Record<CustomRole, Record<Lang, string>> = {
  primary: { en: "Accent", vi: "Màu nhấn" },
  key: { en: "YAML key", vi: "Khóa YAML" },
  variable: { en: "Variable", vi: "Biến" },
  call: { en: "Function", vi: "Hàm" },
  operator: { en: "Operator", vi: "Toán tử" },
  literal: { en: "Literal", vi: "Giá trị cố định" },
  string: { en: "String", vi: "Chuỗi" },
};
type Props = Readonly<{
  lang: Lang;
  initial: CustomColors;
  save: (colors: CustomColors) => void;
  close: () => void;
  restoreFocus: () => void;
}>;

export function CustomThemeEditor({ lang, initial, save, close, restoreFocus }: Props) {
  const [colors, setColors] = useState(() => ({ ...initial }));
  const errorId = useId();
  const vi = lang === "vi";
  const invalid = customRoles.filter((role) => !readableCustomColor(colors[role]));
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) close();
      }}
    >
      <DialogContent
        className="max-h-[90dvh] w-[calc(100%-2rem)] max-w-md overflow-y-auto rounded-lg p-4 sm:p-6"
        onCloseAutoFocus={(event) => {
          event.preventDefault();
          restoreFocus();
        }}
      >
        <DialogHeader>
          <DialogTitle>{vi ? "Tùy chỉnh màu" : "Customize colors"}</DialogTitle>
          <DialogDescription>
            {vi
              ? "Nền GitHub Dark. Chọn màu cho code và nút; màu kết quả policy không đổi."
              : "GitHub Dark surfaces. Choose code and accent colors without changing policy results."}
          </DialogDescription>
        </DialogHeader>
        <pre
          aria-label={vi ? "Xem trước màu" : "Color preview"}
          className="overflow-x-auto rounded-md bg-[#0d1117] p-3 font-mono text-xs leading-6 text-[#e6edf3]"
        >
          <span style={{ color: colors.key }}>expression</span>
          {": |\n  "}
          <span style={{ color: colors.call }}>has</span>
          {"("}
          <span style={{ color: colors.variable }}>object.spec</span>
          {") "}
          <span style={{ color: colors.operator }}>&amp;&amp;</span>{" "}
          <span style={{ color: colors.literal }}>true</span>
          {"\n"}
          <span style={{ color: colors.key }}>message</span>
          {": "}
          <span style={{ color: colors.string }}>"Check spec"</span>
        </pre>
        <div className="grid grid-cols-2 gap-2">
          {customRoles.map((role) => (
            <label
              key={role}
              className="flex min-h-10 items-center gap-2 rounded-md border px-2 py-1 text-xs"
            >
              <input
                type="color"
                value={colors[role]}
                aria-label={labels[role][lang]}
                aria-invalid={invalid.includes(role)}
                aria-describedby={invalid.includes(role) ? errorId : undefined}
                onChange={(event) => setColors({ ...colors, [role]: event.target.value })}
                className="h-7 w-8 shrink-0 cursor-pointer rounded-sm border border-input bg-card"
              />
              <span>{labels[role][lang]}</span>
            </label>
          ))}
        </div>
        {invalid.length > 0 && (
          <output id={errorId} className="block text-xs text-block-ink">
            {vi
              ? "Chọn màu sáng hơn để đọc được trên nền tối: "
              : "Choose a lighter color for readable contrast: "}
            {invalid.map((role) => labels[role][lang]).join(", ")}.
          </output>
        )}
        <div className="flex flex-wrap justify-end gap-2">
          <Button
            type="button"
            size="sm"
            variant="ghost"
            className="mr-auto"
            onClick={() => setColors({ ...defaultCustomColors })}
          >
            {vi ? "Đặt lại" : "Reset colors"}
          </Button>
          <Button type="button" size="sm" variant="outline" onClick={close}>
            {vi ? "Hủy" : "Cancel"}
          </Button>
          <Button
            type="button"
            size="sm"
            disabled={invalid.length > 0}
            onClick={() => save(colors)}
          >
            {vi ? "Áp dụng" : "Apply"}
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}
