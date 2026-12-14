import { blueskyRequestOrigin, createBlueskyOAuth } from "@/lib/bluesky/oauth";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  try {
    const origin = blueskyRequestOrigin(request);
    if (!origin) return Response.json({ error: "bluesky_origin_mismatch" }, {
      status: 403, headers: { "Cache-Control": "no-store" },
    });
    const client = await createBlueskyOAuth();
    return Response.json(client.clientMetadata, {
      headers: {
        "Cache-Control": origin.startsWith("http:") ? "no-store" : "public, max-age=300",
        "X-Content-Type-Options": "nosniff",
      },
    });
  } catch {
    return Response.json({ error: "bluesky_unavailable" }, { status: 503, headers: { "Cache-Control": "no-store" } });
  }
}
