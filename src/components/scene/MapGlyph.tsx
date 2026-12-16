import type { LucideIcon } from "lucide-react";

export interface MapGlyphProps {
  icon: LucideIcon;
  x: number;
  y: number;
  size: number;
  className: string;
  dash?: string | undefined;
}

/** Lucide icon placed in SVG user units; `size` is the box edge. */
export default function MapGlyph({ icon: Icon, x, y, size, className, dash }: MapGlyphProps) {
  return (
    <Icon x={x} y={y} width={size} height={size} aria-hidden="true" className={className} strokeDasharray={dash} />
  );
}
