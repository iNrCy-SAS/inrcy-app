"use client";
import { useCallback, useEffect, useId, useRef, useState } from "react";
import { useLocale, useTranslations } from "next-intl";
import type { DomainRegistrationState, DomainPaymentApproval } from "@/lib/sites/domainRegistrationContracts";
import { actDomainRegistration, domainRegistrationErrorKey, readDomainRegistration, type DomainRegistrationAction } from "./domainRegistrationClient";
import { SiteConnectionRequestError, siteRequestErrorCode } from "./siteConnectionClient";
import css from "./DomainRegistrationPanel.module.css";

type Props = { accountId: string; launchId: string; domain: string; active: boolean; enabled: boolean; onBusyChange?: (busy: boolean) => void; onBack?: () => void; onCancelLaunch?: () => void; onContinue: () => void };
export default function DomainRegistrationPanel(props: Props) {
  return <ScopedRegistration key={`${props.accountId}:${props.launchId}:${props.domain}`} {...props} />;
}
function ScopedRegistration({ accountId, launchId, domain, active, enabled, onBusyChange, onBack, onCancelLaunch, onContinue }: Props) {
  const t = useTranslations("dashboard.siteWorkspace"), locale = useLocale(), id = useId();
  const [state, setState] = useState<DomainRegistrationState | null>(null), [busy, setBusy] = useState(false), [error, setError] = useState<string | null>(null);
  const [uncertain, setUncertain] = useState(false), [clock, setClock] = useState(() => Date.now());
  const alive = useRef(true), sequence = useRef(0), locked = useRef(false), controller = useRef<AbortController | null>(null);
  const quoteKey = useRef<string | null>(null), attemptedApproval = useRef(false), refreshHalted = useRef(false);
  const pendingRef = useRef(onBusyChange); pendingRef.current = onBusyChange;
  const quote = state?.quote, order = state?.order;
  const quoteExpired = Boolean(quote?.quote && Date.parse(quote.quote.expiresAt) <= clock);
  const activeOrder = order && order.phase !== "cancelled" ? order : null;
  const orderInProgress = Boolean(activeOrder && activeOrder.phase !== "registered");
  // An approved order has not yet been sent to the registrar. "Resume"
  // can place it, so it must never be presented as a read-only refresh.
  const canSend = Boolean(state?.registrationAllowed && quote?.quote && !quoteExpired && state.billing?.status === "approved"
    && state.billing.amountCents > 0 && Date.parse(state.billing.nextBillingAt) > clock);
  const cancelledQuote = Boolean(order?.phase === "cancelled" && (!quote || order.quoteId === quote.id));
  const workable = active && enabled && !busy;
  const run = useCallback(async (action?: DomainRegistrationAction, quiet = false) => {
    if (locked.current || !active || !enabled) return;
    locked.current = true; const ticket = ++sequence.current, abort = new AbortController(); controller.current = abort;
    const valid = () => alive.current && ticket === sequence.current && !abort.signal.aborted;
    if (!quiet) { refreshHalted.current = false; setBusy(true); setError(null); pendingRef.current?.(true); }
    try {
      const next = action ? await actDomainRegistration(accountId, launchId, domain, abort.signal, action) : await readDomainRegistration(accountId, launchId, domain, abort.signal);
      if (!valid()) return;
      if (quiet && action?.action === "refresh" && next.order?.id !== action.orderId) throw new SiteConnectionRequestError("SITE_INVALID_RESPONSE");
      setState(next); setClock(Date.now());
      // A lost acknowledgement never authorizes another order.
      if (!quiet) setUncertain(attemptedApproval.current ? !next.order && next.quote?.phase !== "failed" : Boolean(quoteKey.current && !next.quote && !next.order));
    } catch (issue) { if (valid()) {
      const fatal = ["SITE_AUTH_REQUIRED","SITE_ACCESS_DENIED","SITE_ACCOUNT_CHANGED","SITE_INVALID_RESPONSE","SITE_DOMAIN_REGISTRATION_NOT_ELIGIBLE","SITE_DOMAIN_REGISTRATION_CONFLICT","SITE_DOMAIN_REGISTRATION_INVALID_REQUEST"].includes(siteRequestErrorCode(issue));
      if (!quiet || fatal) { if (fatal) refreshHalted.current = true; setError(domainRegistrationErrorKey(issue)); if (!quiet && action) setUncertain(true); }
    } }
    finally { if (alive.current && ticket === sequence.current) { locked.current = false; if (!quiet) { setBusy(false); pendingRef.current?.(false); } } }
  }, [accountId, launchId, domain, active, enabled]);
  useEffect(() => {
    alive.current = true;
    // Recovery on mount is read-only. A human must request and approve a quote.
    if (active && enabled) void run();
    return () => { alive.current = false; sequence.current += 1; controller.current?.abort(); locked.current = false; pendingRef.current?.(false); };
  }, [active, enabled, run]);
  useEffect(() => { if (!quote?.quote || (activeOrder && activeOrder.phase !== "approved")) return; const timer = setInterval(() => setClock(Date.now()), 10_000); return () => clearInterval(timer); }, [quote?.quote, activeOrder]);
  useEffect(() => {
    if (!active || !enabled || !order || refreshHalted.current || !["checkout_requested","unknown","ordered"].includes(order.phase)
      || ["registrationNotEligible","registrationConflict"].includes(error ?? "")) return;
    const refresh = () => { if (!refreshHalted.current && !locked.current) void run({action:"refresh",orderId:order.id},true); };
    const timer = setInterval(refresh,60_000); window.addEventListener("focus",refresh);
    return () => { clearInterval(timer); window.removeEventListener("focus",refresh); };
  }, [active,enabled,order,error,run]);
  const prepare = async () => {
    if (!workable || uncertain || activeOrder || !state?.registrationAllowed) return;
    if (!quoteKey.current || quote?.phase === "failed" || quoteExpired || cancelledQuote) { quoteKey.current = crypto.randomUUID(); attemptedApproval.current = false; }
    await run({ action: "quote", idempotencyKey: quoteKey.current });
  };
  const money = (cents: number) => new Intl.NumberFormat(locale, { style: "currency", currency: "EUR" }).format(cents / 100);
  const canRequestQuote = state?.registrationAllowed && !activeOrder && !uncertain && (!quote || quote.phase === "failed" || quoteExpired || cancelledQuote);
  return <section className={css.panel} aria-labelledby={`${id}-title`} data-domain-registration>
    <header className={css.header}><div className={css.heading}>{onBack ? <button className={css.secondary} type="button" disabled={busy} onClick={onBack}>← {t("generationBack")}</button> : null}<div><span className={css.eyebrow}>{t("registrationIncluded")}</span><h3 id={`${id}-title`}>{t(orderInProgress ? order?.phase === "needs_attention" ? "registrationReviewOrder" : order?.phase === "approved" ? "registrationApproved" : "registrationOrderPending" : activeOrder?.phase === "registered" ? "registrationRegistered" : "registrationTitle")}</h3></div></div><p className={css.domain}>{domain}</p></header>
    {onCancelLaunch && state && !activeOrder && !uncertain && !error && <button type="button" className={css.secondary} disabled={!workable} onClick={onCancelLaunch}>{t("domainCancelPending")}</button>}
    {!activeOrder ? <p className={css.intro}>{t("registrationIntro")}</p> : null}
    {error ? <p role="alert" className={css.error}>{t(error)}</p> : null}
    {!state && !error ? <p role="status">{t("registrationLoading")}</p> : null}
    {state && !state.registrationAllowed && !order ? <p>{t("registrationUnavailable")}</p> : null}
    {canRequestQuote ? <section className={css.start} data-domain-quote-request><div><h4>{t("registrationQuote")}</h4><p>{t("registrationRenewalHint")}</p></div><button type="button" disabled={!workable} onClick={() => void prepare()}>{t("registrationGetQuote")}</button></section> : null}
    {quote?.phase === "building" && !uncertain && !activeOrder ? <><p role="status">{t("registrationQuotePreparing")}</p><button type="button" disabled={!workable} onClick={() => void run({ action: "resumeQuote", quoteId: quote.id })}>{t("registrationResumeQuote")}</button></> : null}
    {quote?.phase === "failed" && !activeOrder && !uncertain ? <p role="status">{t("registrationQuoteFailed")}</p> : null}
    {quote?.quote && quote.phase === "quoted" && !activeOrder && !cancelledQuote && !uncertain ? <QuoteApproval key={`${quote.id}:${quote.quote.quoteHash}:${state?.billing?.amountCents}:${state?.billing?.nextBillingAt}:${state?.billing?.status}`} state={state!} clock={clock} disabled={!workable || !state?.registrationAllowed || Boolean(error)} money={money} onApprove={approval => { attemptedApproval.current = true; void run({ action: "approve", quoteId: quote.id, approval }); }} /> : null}
    {uncertain || quote?.phase === "unknown" && !activeOrder ? <p role="status">{t("registrationUncertain")}</p> : null}
    {order && order.phase !== "registered" ? <div className={css.pending} role="status" data-domain-order-pending>
      {order.phase === "cancelled" ? <p>{t("registrationCancelled")}</p> : null}
      {["checkout_requested", "unknown", "ordered", "needs_attention"].includes(order.phase) ? <p>{t("registrationOvhPending")}</p> : null}
      {["unknown","needs_attention"].includes(order.phase) ? <p>{t("registrationUncertain")}</p> : null}
      {order.phase === "approved" ? <>
        {!canSend && <p role="alert">{t(quoteExpired ? "registrationPriceChanged" : "registrationUnavailable")}</p>}
        <button className={css.secondary} type="button" disabled={!workable || !canSend || uncertain || Boolean(error)}
          onClick={() => void run({ action: "resume", orderId: order.id })}>{t("registrationApprove")}</button>
      </> : !["cancelled", "needs_attention"].includes(order.phase) ?
        <button className={css.secondary} type="button" disabled={!workable} onClick={() => void run({ action: "refresh", orderId: order.id })}>{t("registrationReviewOrder")}</button> : null}
      {order.phase === "approved" && !uncertain ? <button type="button" disabled={!workable} className={css.secondary} onClick={() => void run({ action: "cancel", orderId: order.id, expectedVersion: order.version })}>{t("registrationCancel")}</button> : null}</div> : null}
    {order?.phase === "registered" ? <div role="status"><p>{t("registrationRegisteredHint")}</p><p>{t("registrationRenewalHint")}</p>{order.renewalReady ? <button type="button" disabled={!workable} onClick={onContinue}>{t("domainLaunchContinue")}</button> : <><p>{t("registrationRenewalPending")}</p><button type="button" disabled={!workable} onClick={() => void run({ action: "resume", orderId: order.id })}>{t("registrationReviewOrder")}</button></>}</div> : null}
    {activeOrder && state?.billing && <div className={css.billing} role="status"><strong>{t("registrationBillingTitle")}</strong><p>{t(state.billing.status === "review" ? "registrationBillingReview" : state.billing.status === "scheduled" ? "registrationBillingScheduled" : "registrationBillingPending", {amount:money(state.billing.amountCents),date:new Intl.DateTimeFormat(locale,{dateStyle:"long"}).format(new Date(state.billing.nextBillingAt))})}</p></div>}
    {!orderInProgress || order?.phase === "needs_attention" || error ? <footer className={css.footer}><button className={css.secondary} type="button" disabled={!workable} onClick={() => void run()}>{t("registrationReadState")}</button>{busy ? <p role="status">{t("registrationLoading")}</p> : null}</footer> : null}
  </section>;
}
function QuoteApproval({ state, clock, disabled, money, onApprove }: { state: DomainRegistrationState; clock: number; disabled: boolean; money: (cents: number) => string; onApprove: (approval: DomainPaymentApproval) => void }) {
  const t = useTranslations("dashboard.siteWorkspace"), locale = useLocale(), id = useId(), [billingAccepted,setBillingAccepted] = useState(false);
  const quote = state.quote!, q = quote.quote!, expired = Date.parse(q.expiresAt) <= clock;
  const billing = state.billing;
  const billingReady = Boolean(billing && billing.status === "quoted" && Number.isSafeInteger(billing.amountCents) && billing.amountCents > 0 && billing.amountCents === q.registrationInclTaxCents && Number.isFinite(Date.parse(billing.nextBillingAt)) && Date.parse(billing.nextBillingAt) > clock);
  const billingDate = billing && Number.isFinite(Date.parse(billing.nextBillingAt)) ? new Intl.DateTimeFormat(locale,{dateStyle:"long"}).format(new Date(billing.nextBillingAt)) : "—";
  return <div className={css.quote}><section className={css.summary} data-domain-registration-column="quote" aria-labelledby={`${id}-quote`}><h4 id={`${id}-quote`}>{t("registrationQuote")}</h4><dl className={css.prices}><dt>{t("registrationExclTax")}</dt><dd>{money(q.registrationExclTaxCents)}</dd><dt>{t("registrationTax")}</dt><dd>{money(q.taxCents)}</dd><dt>{t("registrationTotal")}</dt><dd>{money(q.registrationInclTaxCents)}</dd><dt>{t("registrationRenewal")}</dt><dd>{money(q.renewalExclTaxCents)}</dd></dl>
    <p className={css.note}>{t("registrationRenewalHint")}</p><p className={css.expiry}>{t("registrationExpires")} <time dateTime={q.expiresAt}>{new Date(q.expiresAt).toLocaleString(locale)}</time></p></section>
    <section className={css.approval} data-domain-registration-column="confirmation" aria-label={t("registrationApprove")}>
    {billingReady && billing ? <section className={css.billing} aria-label={t("registrationBillingTitle")}><span>{t("registrationBillingTitle")}</span><strong>{money(billing.amountCents)} <small>{t("registrationBillingTaxLabel")}</small></strong><p>{t("registrationBillingSummary",{amount:money(billing.amountCents),date:billingDate})}</p><dl><dt>{t("registrationBillingDate")}</dt><dd><time dateTime={billing.nextBillingAt}>{billingDate}</time></dd></dl></section> : <p className={css.error} role="alert">{t("registrationBillingUnavailable")}</p>}
    <div className={css.confirmations}><label className={css.billingAcceptance}><input type="checkbox" required checked={billingAccepted} onChange={event=>setBillingAccepted(event.target.checked)} disabled={disabled || expired || !billingReady}/>{t("registrationBillingAccept",{domain:quote.domain,amount:money(q.registrationInclTaxCents),date:billingDate})}</label></div>
    {expired ? <p role="alert">{t("registrationPriceChanged")}</p> : null}
    <button type="button" disabled={disabled || expired || !billingReady || !billingAccepted} onClick={() => { if (!disabled && !expired && billingReady && billingAccepted && billing && Date.parse(q.expiresAt) > Date.now() && Date.parse(billing.nextBillingAt) > Date.now()) onApprove({ quoteHash: q.quoteHash, policyHash: quote.policyHash,billingAccepted:true,nextBillingAt:billing.nextBillingAt,amountCents:billing.amountCents }); }}>{t("registrationApprove")}</button></section>
  </div>;
}
