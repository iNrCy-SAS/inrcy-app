import { dailymotionRoute } from "@/lib/dailymotion/routes";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  return dailymotionRoute(request, "callback");
}
