export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export function POST() {
  return Response.json({ok:false,code:"SITE_IMPORT_RETIRED"},{status:410,headers:{"Cache-Control":"no-store"}});
}
