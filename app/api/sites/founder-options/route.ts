// Old clients must never read receipts or grant access through this endpoint.
export function GET() {
  return Response.json({
    ok: false,
    code: "SITE_OPTION_RETIRED",
    error: "Cette option a été retirée. Les forfaits disponibles sont Basic, Standard et Premium.",
  }, { status: 410, headers: { "Cache-Control": "no-store" } });
}

export const POST = GET;
