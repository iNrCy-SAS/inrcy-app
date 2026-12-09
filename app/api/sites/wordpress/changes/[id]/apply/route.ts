import { siteJson } from "@/lib/sites/access";
import { applySiteWordPressChange } from "@/lib/sites/changeActions";
import { workspaceError } from "@/lib/sites/workspaceAccess";
export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export async function POST(request: Request, context: { params: Promise<{ id: string }> }) {
  try {
    const { id } = await context.params;
    const result = await applySiteWordPressChange(request, id);
    return result instanceof Response ? result : siteJson(result);
  } catch (error) { return workspaceError(error); }
}
