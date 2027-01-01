import { resolveInrSearchGalleryImage, resolveInrSearchNewsMedia } from "@/lib/inrSearchPublic";
import { streamPublishedMedia } from "@/lib/publicationMediaStream";

type Context = { params: Promise<{ slug: string; id: string }> };
const headers = { "Cache-Control": "private, no-store, max-age=0", "X-Content-Type-Options": "nosniff" };

export async function GET(request: Request, context: Context) {
  const { slug, id } = await context.params;
  const target = id.startsWith("news-")
    ? await resolveInrSearchNewsMedia(slug, id)
    : await resolveInrSearchGalleryImage(slug, id);
  if (!target) return new Response(null, { status: 404, headers });
  return streamPublishedMedia(request, target);
}

export const HEAD = GET;
