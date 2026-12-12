import { receiveSiteContact } from "@/lib/sites/siteContactSubmission";

export const runtime = "nodejs";
export async function POST(
  request: Request,
  context: { params: Promise<{ siteId: string; token: string }> }
) {
  const { siteId, token } = await context.params;
  return receiveSiteContact(request, siteId, token);
}
