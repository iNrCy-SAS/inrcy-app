import "server-only";
import { SiteApiError } from "./access";
import type { WordPressContentRef } from "./wordpressContent";
import type { SiteWorkspaceContext } from "./workspaceAccess";
import { parseWidgetChange, readWidgetSnapshot, writeWidgetSettings, type WidgetSettings, type WidgetWrite } from "./wordpressWidgetSettings";
import { parseWidgetStyle, supportsWidgetFont, type WidgetStyle, type WordPressAppearance } from "./wordpressWidgetStyle";
import { contrast } from "./wordpressDesign";

export { parseWidgetStyle, type WidgetStyle, type WordPressAppearance } from "./wordpressWidgetStyle";

type AppearancePatch = { style: WidgetStyle | null };
const settings: WidgetSettings<WidgetStyle, AppearancePatch> = {
  endpoint: "appearance",
  parseValue: (input, companion) => {
    const style = parseWidgetStyle(input);
    return style?.font && !supportsWidgetFont(companion) ? null : style;
  },
  nextValue: ({ style }) => style,
};

export function parseAppearanceChange(body: Record<string, unknown>) {
  return parseWidgetChange<AppearancePatch>(body, () => {
    // Null is an explicit reset. Never coerce malformed styles into a reset.
    if (body.style === null) return { style: null };
    const style = parseWidgetStyle(body.style);
    if (!style || style.color && style.background && contrast(style.color, style.background) < 4.5) throw new SiteApiError("SITE_INVALID_REQUEST");
    return { style };
  });
}

export async function readWordPressAppearanceSnapshot(context: SiteWorkspaceContext, ref: WordPressContentRef, signal: AbortSignal) {
  const { document, before } = await readWidgetSnapshot(context, ref, signal, settings);
  return { document, appearance: before };
}

export async function wordPressAppearance(context: SiteWorkspaceContext, ref: WordPressContentRef, signal: AbortSignal, write: WidgetWrite<AppearancePatch>): Promise<WordPressAppearance> {
  return writeWidgetSettings(context, ref, signal, settings, write);
}
