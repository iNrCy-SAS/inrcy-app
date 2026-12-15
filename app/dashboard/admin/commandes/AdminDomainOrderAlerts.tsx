"use client";
import {useCallback,useEffect,useRef,useState} from "react";
import {domainOrderAlerts,domainOrderStatusLabel,type DomainOrderAlert} from "./domainOrderAlerts";
import css from "./adminDomainOrderAlerts.module.css";

export default function AdminDomainOrderAlerts(){
 const [alerts,setAlerts]=useState<DomainOrderAlert[]>([]),[busy,setBusy]=useState(false),[error,setError]=useState(false);
 const request=useRef<AbortController|null>(null);
 const load=useCallback(async()=>{
  if(request.current)return;
  const controller=new AbortController();request.current=controller;setBusy(true);setError(false);
  try{
   const response=await fetch("/api/admin/domain-orders",{cache:"no-store",credentials:"same-origin",signal:controller.signal});
   const json=await response.json(),rows=json?.ok===true?domainOrderAlerts(json.alerts):null;
   if(!response.ok||!rows)throw Error("UNAVAILABLE");
   if(!controller.signal.aborted)setAlerts(rows);
  }catch{if(!controller.signal.aborted)setError(true);}
  finally{if(request.current===controller)request.current=null;if(!controller.signal.aborted)setBusy(false);}
 },[]);
 useEffect(()=>{void load();return()=>{request.current?.abort();request.current=null;};},[load]);
 if(!alerts.length&&!error)return null;
 const billing=alerts.some(order=>order.status==="billing_review");
 const supplier=alerts.some(order=>order.status!=="billing_review");
 return <section className={css.panel} aria-labelledby="domain-order-alerts-title" aria-busy={busy} data-domain-order-alerts>
  <header className={css.header}><div><span className={css.eyebrow}>Domaines · OVHcloud</span><h2 id="domain-order-alerts-title">Commandes OVH à vérifier {alerts.length>0&&<span className={css.count}>{alerts.length}</span>}</h2></div>
   <div className={css.actions}><a href="https://www.ovh.com/manager/" target="_blank" rel="noopener noreferrer">Ouvrir OVHcloud ↗</a><button type="button" disabled={busy} onClick={()=>void load()} aria-label="Rafraîchir les alertes domaines">{busy?"Vérification…":"↻ Rafraîchir"}</button></div>
  </header>
  {supplier&&<p>Vérifiez l’état de la commande dans OVHcloud avant toute nouvelle commande pour éviter un doublon. Si le paiement reste en attente, validez-le sur OVHcloud.</p>}
  {billing&&<p>Pour les alertes de facturation, OVH a déjà livré le domaine. Vérifiez la prochaine facture et les lignes en attente dans Stripe avant toute intervention. Ne repassez pas la commande OVH.</p>}
  {error&&<p role="alert" className={css.error}>La vérification des commandes OVH est indisponible. {alerts.length>0?"Les alertes affichées n’ont pas pu être actualisées.":"Réessayez pour charger les alertes."}</p>}
  {alerts.length>0&&<ul className={css.orders}>{alerts.map(order=><li key={order.id}>
   <div className={css.domain}><strong>{order.domain}</strong><time dateTime={order.created_at}>{new Date(order.created_at).toLocaleString("fr-FR",{timeZone:"Europe/Paris",dateStyle:"short",timeStyle:"short"})}</time></div>
   <span className={css.order}>{order.provider_order_id===null?"Numéro OVH indisponible":`Commande OVH n° ${order.provider_order_id}`}</span>
   <strong className={css.amount}>{(order.amount_cents/100).toLocaleString("fr-FR",{style:"currency",currency:"EUR"})}</strong>
   <span className={css.status}><small>{order.status==="billing_review"?"Abonnement Stripe":"Statut OVH"}</small><code title={order.status}>{domainOrderStatusLabel(order.status)}</code></span>
  </li>)}</ul>}
 </section>;
}
