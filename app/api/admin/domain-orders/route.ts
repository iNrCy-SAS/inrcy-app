import {NextResponse} from "next/server";
import {requireAdminApi} from "@/lib/adminSecurity";
import {supabaseAdmin} from "@/lib/supabaseAdmin";
import {domainOrderAlerts} from "@/app/dashboard/admin/commandes/domainOrderAlerts";

export const runtime="nodejs";
export const dynamic="force-dynamic";
const headers={"Cache-Control":"private, no-store"};
export async function GET(){
 const admin=await requireAdminApi();if(!admin.ok)return admin.response;
 try{
  const {data,error}=await supabaseAdmin.schema("public").rpc("site_domain_order_alerts");
  const alerts=error?null:domainOrderAlerts(data);
  if(!alerts)return NextResponse.json({ok:false,error:"Impossible de vérifier les commandes de domaines OVH."},{status:503,headers});
  return NextResponse.json({ok:true,alerts},{headers});
 }catch{return NextResponse.json({ok:false,error:"Impossible de vérifier les commandes de domaines OVH."},{status:503,headers});}
}
