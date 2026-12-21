// Browser-safe. Only these individual values can enter the Elementor preview
// or a confirmed request. An empty object never means "restore the theme".
export type WidgetStyle = {
  color?: string;
  background?: string;
  fontSize?: number;
  align?: "left" | "center" | "right";
  lineHeight?: number;
};
export type WordPressAppearance = { version: 1; revision: string; values: Record<string, WidgetStyle>; canUndo: boolean };

const properties = ["color", "background", "fontSize", "align", "lineHeight"] as const;

export function parseWidgetStyle(value: unknown): WidgetStyle | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const keys = Object.keys(value);
  if (!keys.length || keys.some(key => !properties.some(name => name === key))) return null;
  const source = value as Record<string, unknown>, style: WidgetStyle = {};
  // Always return canonical key order for equality checks and review receipts.
  for (const property of properties) {
    if (!Object.hasOwn(source, property)) continue;
    const item = source[property];
    if (property === "color" || property === "background") {
      if (typeof item !== "string" || !/^#[a-fA-F0-9]{6}$/u.test(item)) return null;
      style[property] = item.toLowerCase();
    } else if (property === "align") {
      if (item !== "left" && item !== "center" && item !== "right") return null;
      style.align = item;
    } else {
      const [min, max] = property === "fontSize" ? [12, 96] : [100, 220];
      if (typeof item !== "number" || !Number.isInteger(item) || item < min || item > max) return null;
      style[property] = item;
    }
  }
  return style;
}
