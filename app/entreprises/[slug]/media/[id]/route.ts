import { resolveInrSearchGalleryImage } from "@/lib/inrSearchPublic";

type Context = { params: Promise<{ slug: string; id: string }> };
const headers = { "Cache-Control": "private, no-store, max-age=0", "X-Content-Type-Options": "nosniff" };

export async function GET(_request: Request, context: Context) {
  const { slug, id } = await context.params;
  const target = await resolveInrSearchGalleryImage(slug, id);
  if (!target) return new Response(null, { status: 404, headers });
  return new Response(null, { status: 307, headers: { ...headers, Location: target } });
}
