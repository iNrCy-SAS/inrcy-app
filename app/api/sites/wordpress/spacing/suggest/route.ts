import { readWordPressSpacingSnapshot } from "@/lib/sites/wordpressSpacing";
import { suggestWordPressSpacing } from "@/lib/sites/wordpressSpacingAi";
import { requestWidgetSuggestion } from "@/lib/sites/wordpressWidgetAi";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 90;

export function POST(request: Request) {
  return requestWidgetSuggestion<number>(request, "spacing", async (context, ref, signal) => {
    const { document, spacing } = await readWordPressSpacingSnapshot(context, ref, signal);
    return { document, state: spacing };
  }, suggestWordPressSpacing);
}
