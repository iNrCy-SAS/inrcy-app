import { snapRoute } from "@/lib/snapchat/routes";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  return snapRoute(request, "callback");
}
