import "server-only";
import { SiteApiError } from "./access";
import type { WordPressContentRef } from "./wordpressContent";
import type { SiteWorkspaceContext } from "./workspaceAccess";
import { parseWidgetChange, readWidgetSnapshot, writeWidgetSettings, type WidgetSettings, type WidgetWrite } from "./wordpressWidgetSettings";

export type WordPressSpacing = { version: 1; revision: string; values: Record<string, number>; canUndo: boolean };
type SpacingPatch = { gap: number };
const gaps = new Set([8, 16, 24, 32, 48, 64]);
const settings: WidgetSettings<number, SpacingPatch> = {
  endpoint: "spacing",
  parseValue: value => typeof value === "number" && gaps.has(value) ? value : null,
  nextValue: ({ gap }) => gap === 0 ? null : gap,
};

export function parseSpacingChange(body: Record<string, unknown>) {
  return parseWidgetChange(body, () => {
    if (typeof body.gap !== "number" || body.gap !== 0 && !gaps.has(body.gap)) throw new SiteApiError("SITE_INVALID_REQUEST");
    return { gap: body.gap };
  });
}

export async function readWordPressSpacingSnapshot(context: SiteWorkspaceContext, ref: WordPressContentRef, signal: AbortSignal) {
  const { document, before } = await readWidgetSnapshot(context, ref, signal, settings);
  return { document, spacing: before };
}

export async function wordPressSpacing(context: SiteWorkspaceContext, ref: WordPressContentRef, signal: AbortSignal, write?: WidgetWrite<SpacingPatch>): Promise<WordPressSpacing> {
  if (!write) return (await readWordPressSpacingSnapshot(context, ref, signal)).spacing;
  return writeWidgetSettings(context, ref, signal, settings, write);
}
