import { BarChart3, Boxes, Database, Globe, Server } from "lucide-react";
import type { ResourceResult } from "@/lib/kyverno/types";
import { workloadIcon } from "@/lib/kyverno/workload-icon";

export interface WorkloadGlyphProps {
  resource: ResourceResult;
}

export default function WorkloadGlyph({ resource }: WorkloadGlyphProps) {
  const identity = workloadIcon(resource.labels ?? {}, resource.images);
  const icons = { postgresql: Database, redis: Server, nginx: Globe, grafana: BarChart3, generic: Boxes };
  const Icon = icons[identity.icon];
  return <Icon className="size-4 shrink-0" aria-label={identity.icon} />;
}
