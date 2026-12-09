import { createFileRoute } from "@tanstack/react-router";
import { Studio } from "@/components/studio/Studio";
import type { Lang } from "@/lib/kyverno/types";

interface StudioSearch {
  lang?: Lang;
}

const toSearch = (lang: Lang): StudioSearch => (lang === "en" ? { lang: "en" } : {});

const TITLE = "Kyverno Policy Studio — viết policy, xem bản đồ cluster";
const DESCRIPTION =
  "Dán hoặc viết Kyverno policy (ClusterPolicy, ValidatingPolicy với CEL), lưu và xem tài nguyên bị chặn hay ghi nhận trên bản đồ 2D, kèm điểm tuân thủ.";

export const Route = createFileRoute("/")({
  validateSearch: (search: Record<string, unknown>): StudioSearch =>
    toSearch(search["lang"] === "en" ? "en" : "vi"),
  head: () => ({
    meta: [
      { title: TITLE },
      { name: "description", content: DESCRIPTION },
      { property: "og:title", content: TITLE },
      { property: "og:description", content: DESCRIPTION },
      { property: "og:type", content: "website" },
      { property: "og:image", content: "/og-image.png" },
      { name: "twitter:card", content: "summary_large_image" },
      { name: "twitter:image", content: "/og-image.png" },
    ],
  }),
  component: Index,
});

function Index() {
  const search = Route.useSearch();
  const navigate = Route.useNavigate();
  const lang = search.lang ?? "vi";
  const go = (next: StudioSearch) => navigate({ to: ".", search: next, replace: true, resetScroll: false });
  return <Studio lang={lang} onLang={(next) => go(toSearch(next))} />;
}
