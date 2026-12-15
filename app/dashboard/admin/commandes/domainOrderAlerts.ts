export type DomainOrderAlert={id:string;domain:string;provider_order_id:number|null;amount_cents:number;created_at:string;status:string};
export function domainOrderStatusLabel(status:string):string{return ({billing_review:"Facturation à vérifier",notPaid:"Paiement à valider",checking:"Vérification OVH",cancelled:"Annulée",unknown:"À vérifier",needs_attention:"Intervention requise",unavailable:"Statut indisponible",documentsRequested:"Documents demandés",cancelling:"Annulation en cours"} as Record<string,string>)[status]??"À vérifier";}

export function domainOrderAlerts(value:unknown):DomainOrderAlert[]|null {
 if(!Array.isArray(value)||value.length>100)return null;
 const result:DomainOrderAlert[]=[];
 for(const item of value){
  if(!item||typeof item!=="object"||Array.isArray(item))return null;
  const row=item as Record<string,unknown>;
  if(typeof row.id!=="string"||!row.id||row.id.length>128||/[\p{C}]/u.test(row.id)
   ||typeof row.domain!=="string"||!row.domain||row.domain.length>253||/[\s/\\<>@\p{C}]/u.test(row.domain)
   ||row.provider_order_id!==null&&(!Number.isSafeInteger(row.provider_order_id)||Number(row.provider_order_id)<=0)
   ||!Number.isSafeInteger(row.amount_cents)||Number(row.amount_cents)<0
   ||typeof row.created_at!=="string"||row.created_at.length>40||!Number.isFinite(Date.parse(row.created_at))
   ||typeof row.status!=="string"||!row.status.trim()||row.status.length>120||/[\p{C}]/u.test(row.status))return null;
  result.push({id:row.id,domain:row.domain,provider_order_id:row.provider_order_id as number|null,amount_cents:row.amount_cents as number,created_at:row.created_at,status:row.status});
 }
 return result;
}
