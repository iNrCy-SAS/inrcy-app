import { readWordPressAppearanceSnapshot, type WidgetStyle } from "@/lib/sites/wordpressAppearance";
import { suggestWordPressAppearance } from "@/lib/sites/wordpressAppearanceAi";
import { requestWidgetSuggestion } from "@/lib/sites/wordpressWidgetAi";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 90;

export function POST(request: Request) {
  return requestWidgetSuggestion<WidgetStyle>(request, "appearance", async (context, ref, signal) => {
    const { document, appearance } = await readWordPressAppearanceSnapshot(context, ref, signal);
    return { document, state: appearance };
  }, suggestWordPressAppearance);
}
