"use client";
import { useCallback, useEffect, useId, useRef, useState } from "react";
import { useLocale, useTranslations } from "next-intl";
import type { DomainRegistrant, DomainRegistrationState } from "@/lib/sites/domainRegistrationContracts";
import { parseDomainRegistrant } from "@/lib/sites/domainRegistrationContracts";
import { actDomainRegistration, domainRegistrationErrorKey, readDomainRegistration, type DomainRegistrationAction } from "./domainRegistrationClient";
import css from "./DomainRegistrationPanel.module.css";

type Props = { accountId: string; launchId: string; domain: string; active: boolean; enabled: boolean; onBusyChange?: (busy: boolean) => void; onContinue: () => void };
type Draft = Record<"legalForm" | "firstName" | "lastName" | "organisationName" | "email" | "phone" | "line1" | "line2" | "city" | "zip" | "country" | "nationalIdentificationNumber" | "vat", string>;
const empty: Draft = { legalForm: "", firstName: "", lastName: "", organisationName: "", email: "", phone: "", line1: "", line2: "", city: "", zip: "", country: "", nationalIdentificationNumber: "", vat: "" };
const nullable = (value: string) => value.trim() || null;

export default function DomainRegistrationPanel(props: Props) {
  return <ScopedRegistration key={`${props.accountId}:${props.launchId}:${props.domain}`} {...props} />;
}
function ScopedRegistration({ accountId, launchId, domain, active, enabled, onBusyChange, onContinue }: Props) {
  const t = useTranslations("dashboard.siteWorkspace"), locale = useLocale(), id = useId();
  const [state, setState] = useState<DomainRegistrationState | null>(null), [busy, setBusy] = useState(false), [error, setError] = useState<string | null>(null);
  const [uncertain, setUncertain] = useState(false), [draft, setDraft] = useState<Draft>({ ...empty });
  const [legalAge, setLegalAge] = useState(false), [representative, setRepresentative] = useState(false), [accuracy, setAccuracy] = useState(false);
  const [clock, setClock] = useState(() => Date.now());
  const alive = useRef(true), sequence = useRef(0), locked = useRef(false), controller = useRef<AbortController | null>(null);
  const quoteKey = useRef<string | null>(null), attemptedApproval = useRef(false);
  const pendingRef = useRef(onBusyChange); pendingRef.current = onBusyChange;
  const quote = state?.quote, order = state?.order;
  const quoteExpired = Boolean(quote?.quote && Date.parse(quote.quote.expiresAt) <= clock);
  const activeOrder = order && order.phase !== "cancelled" ? order : null;
  const cancelledQuote = Boolean(order?.phase === "cancelled" && (!quote || order.quoteId === quote.id));
  const workable = active && enabled && !busy;
  const run = useCallback(async (action?: DomainRegistrationAction) => {
    if (locked.current || !active || !enabled) return;
    locked.current = true; const ticket = ++sequence.current, abort = new AbortController(); controller.current = abort;
    const valid = () => alive.current && ticket === sequence.current && !abort.signal.aborted;
    setBusy(true); setError(null); pendingRef.current?.(true);
    try {
      const next = action ? await actDomainRegistration(accountId, launchId, domain, abort.signal, action) : await readDomainRegistration(accountId, launchId, domain, abort.signal);
      if (!valid()) return;
      setState(next); setClock(Date.now());
      // An absent read never disproves a request whose acknowledgement was lost.
      setUncertain(attemptedApproval.current ? !next.order && next.quote?.phase !== "failed" : Boolean(quoteKey.current && !next.quote && !next.order));
    } catch (issue) { if (valid()) { setError(domainRegistrationErrorKey(issue)); if (action) setUncertain(true); } }
    finally { if (alive.current && ticket === sequence.current) { locked.current = false; setBusy(false); pendingRef.current?.(false); } }
  }, [accountId, launchId, domain, active, enabled]);
  useEffect(() => {
    alive.current = true;
    // Mount/closed-tab recovery is GET only. No effect can approve or order.
    if (active && enabled) void run();
    return () => { alive.current = false; sequence.current += 1; controller.current?.abort(); locked.current = false; pendingRef.current?.(false); };
  }, [active, enabled, run]);
  useEffect(() => { if (!quote?.quote || activeOrder) return; const timer = setInterval(() => setClock(Date.now()), 10_000); return () => clearInterval(timer); }, [quote?.quote, activeOrder]);
  const set = (name: keyof Draft, value: string) => setDraft(previous => ({ ...previous, [name]: value }));
  const field = (name: keyof Draft, key: string, required = true, type = "text", maxLength = 255) => <label key={name} htmlFor={`${id}-${name}`}><span>{t(key)}</span><input id={`${id}-${name}`} name={name} type={type} required={required} maxLength={maxLength} value={draft[name]} onChange={event => set(name, event.target.value)} autoComplete="off" /></label>;
  const prepare = async (event: React.FormEvent) => {
    event.preventDefault(); if (!workable || uncertain || activeOrder || !state?.registrationAllowed || !legalAge || !representative || !accuracy) return;
    let registrant: DomainRegistrant;
    try { registrant = parseDomainRegistrant({ legalForm: draft.legalForm, firstName: draft.firstName.trim(), lastName: draft.lastName.trim(), organisationName: nullable(draft.organisationName),
      email: draft.email.trim(), phone: draft.phone.trim(), language: locale.startsWith("fr") ? "fr_FR" : "en_GB", address: { line1: draft.line1.trim(), line2: nullable(draft.line2), city: draft.city.trim(), zip: draft.zip.trim(), country: draft.country.trim().toUpperCase() },
      nationalIdentificationNumber: nullable(draft.nationalIdentificationNumber), vat: nullable(draft.vat), legalAge: true, authorisedRepresentative: true, accuracyConfirmed: true }); }
    catch { setError("registrationContactInvalid"); return; }
    if (!quoteKey.current || quote?.phase === "failed" || quoteExpired || cancelledQuote) { quoteKey.current = crypto.randomUUID(); attemptedApproval.current = false; }
    await run({ action: "quote", idempotencyKey: quoteKey.current, registrant });
  };
  const money = (cents: number) => new Intl.NumberFormat(locale, { style: "currency", currency: "EUR" }).format(cents / 100);
  const showForm = state?.registrationAllowed && !activeOrder && !uncertain && (!quote || quote.phase === "failed" || quoteExpired || cancelledQuote);
  return <section className={css.panel} aria-labelledby={`${id}-title`} data-domain-registration>
    <header><span>{t("registrationIncluded")}</span><h3 id={`${id}-title`}>{t("registrationTitle")}</h3><p>{domain}</p></header>
    <p>{t("registrationIntro")}</p>
    {error ? <p role="alert" className={css.error}>{t(error)}</p> : null}
    {!state && !error ? <p role="status">{t("registrationLoading")}</p> : null}
    {state && !state.registrationAllowed && !order ? <p>{t("registrationUnavailable")}</p> : null}
    {showForm ? <form onSubmit={prepare}>
      <fieldset disabled={!workable}><legend>{t("registrationHolder")}</legend><div className={css.fields}>
        <label htmlFor={`${id}-legalForm`}><span>{t("registrationLegalForm")}</span><select id={`${id}-legalForm`} aria-label={t("registrationLegalForm")} required value={draft.legalForm} onChange={event => set("legalForm", event.target.value)}><option value="">—</option>{["individual", "corporation", "association", "other"].map(value => <option key={value} value={value}>{t(`registrationLegal_${value}`)}</option>)}</select></label>
        {field("firstName", "registrationFirstName")}{field("lastName", "registrationLastName")}{field("organisationName", "registrationOrganisation", draft.legalForm !== "individual")}
        {field("email", "registrationEmail", true, "email", 254)}{field("phone", "registrationPhone", true, "tel", 32)}
        {field("line1", "registrationAddress")}{field("line2", "registrationAddressExtra", false)}{field("city", "registrationCity")}{field("zip", "registrationZip", true, "text", 32)}{field("country", "registrationCountry", true, "text", 2)}
        {field("nationalIdentificationNumber", "registrationNationalId", false, "text", 128)}{field("vat", "registrationVat", false, "text", 64)}
      </div>
        <div className={css.confirmations}><label><input type="checkbox" required checked={legalAge} onChange={event => setLegalAge(event.target.checked)} />{t("registrationLegalAge")}</label>
          <label><input type="checkbox" required checked={representative} onChange={event => setRepresentative(event.target.checked)} />{t("registrationRepresentative")}</label>
          <label><input type="checkbox" required checked={accuracy} onChange={event => setAccuracy(event.target.checked)} />{t("registrationAccuracy")}</label></div>
        <button type="submit" disabled={!workable || !legalAge || !representative || !accuracy}>{t("registrationGetQuote")}</button>
      </fieldset>
    </form> : null}
    {quote?.phase === "building" && !uncertain && !activeOrder ? <><p role="status">{t("registrationQuotePreparing")}</p><button type="button" disabled={!workable} onClick={() => void run({ action: "resumeQuote", quoteId: quote.id })}>{t("registrationResumeQuote")}</button></> : null}
    {quote?.phase === "failed" && !activeOrder && !uncertain ? <p role="status">{t("registrationQuoteFailed")}</p> : null}
    {quote?.quote && quote.phase === "quoted" && !activeOrder && !cancelledQuote && !uncertain ? <QuoteApproval key={`${quote.id}:${quote.quote.quoteHash}`} state={state!} clock={clock} disabled={!workable || !state?.registrationAllowed} money={money} onApprove={approval => { attemptedApproval.current = true; void run({ action: "approve", quoteId: quote.id, approval }); }} /> : null}
    {uncertain || quote?.phase === "unknown" && !activeOrder ? <p role="status">{t("registrationUncertain")}</p> : null}
    {order && order.phase !== "registered" ? <div role="status"><p>{t(order.phase === "cancelled" ? "registrationCancelled" : order.phase === "needs_attention" ? "registrationUncertain" : "registrationOrderPending")}</p>
      {!["cancelled", "needs_attention"].includes(order.phase) ? <button type="button" disabled={!workable} onClick={() => void run({ action: "resume", orderId: order.id })}>{t("registrationReviewOrder")}</button> : null}
      {order.phase === "approved" && !uncertain ? <button type="button" disabled={!workable} className={css.secondary} onClick={() => void run({ action: "cancel", orderId: order.id, expectedVersion: order.version })}>{t("registrationCancel")}</button> : null}</div> : null}
    {order?.phase === "registered" ? <div role="status"><strong>{t("registrationRegistered")}</strong><p>{t("registrationRegisteredHint")}</p><p>{t("registrationRenewalHint")}</p>{order.renewalReady ? <button type="button" disabled={!workable} onClick={onContinue}>{t("domainLaunchContinue")}</button> : <><p>{t("registrationRenewalPending")}</p><button type="button" disabled={!workable} onClick={() => void run({ action: "resume", orderId: order.id })}>{t("registrationReviewOrder")}</button></>}</div> : null}
    <button className={css.secondary} type="button" disabled={!workable} onClick={() => void run()}>{t("registrationReadState")}</button>
    {busy ? <p role="status">{t("registrationLoading")}</p> : null}
  </section>;
}
function QuoteApproval({ state, clock, disabled, money, onApprove }: { state: DomainRegistrationState; clock: number; disabled: boolean; money: (cents: number) => string; onApprove: (approval: import("@/lib/sites/domainRegistrationContracts").DomainRegistrationApproval) => void }) {
  const t = useTranslations("dashboard.siteWorkspace"), locale = useLocale(), [contracts, setContracts] = useState(false), [waiver, setWaiver] = useState(false), [holder, setHolder] = useState(false);
  const quote = state.quote!, q = quote.quote!, r = quote.registrant, expired = Date.parse(q.expiresAt) <= clock;
  return <div className={css.quote}><h4>{t("registrationQuote")}</h4><dl><dt>{t("registrationExclTax")}</dt><dd>{money(q.registrationExclTaxCents)}</dd><dt>{t("registrationTax")}</dt><dd>{money(q.taxCents)}</dd><dt>{t("registrationTotal")}</dt><dd>{money(q.registrationInclTaxCents)}</dd><dt>{t("registrationRenewal")}</dt><dd>{money(q.renewalExclTaxCents)}</dd></dl>
    <p>{t("registrationRenewalHint")}</p><p>{t("registrationExpires")} <time dateTime={q.expiresAt}>{new Date(q.expiresAt).toLocaleString(locale)}</time></p>
    <h4>{t("registrationHolder")}</h4><p>{t(`registrationLegal_${r.legalForm}`)}</p><address>{r.firstName} {r.lastName}<br />{r.organisationName ? <>{r.organisationName}<br /></> : null}{r.address.line1}<br />{r.address.line2 ? <>{r.address.line2}<br /></> : null}{r.address.zip} {r.address.city}, {r.address.country}<br />{r.email}<br />{r.phone}</address>
    {r.nationalIdentificationNumber ? <p>{t("registrationNationalId")} : {r.nationalIdentificationNumber}</p> : null}{r.vat ? <p>{t("registrationVat")} : {r.vat}</p> : null}
    <ul>{quote.contracts.map(contract => <li key={contract.url}><a href={contract.url} target="_blank" rel="noopener noreferrer">{contract.name} ↗</a></li>)}</ul>
    <div className={css.confirmations}><label><input type="checkbox" checked={contracts} onChange={event => setContracts(event.target.checked)} disabled={disabled || expired} />{t("registrationAcceptContracts")}</label>
      <label><input type="checkbox" checked={waiver} onChange={event => setWaiver(event.target.checked)} disabled={disabled || expired} />{t("registrationWaiver")}</label>
      <label><input type="checkbox" checked={holder} onChange={event => setHolder(event.target.checked)} disabled={disabled || expired} />{t("registrationConfirmHolder")}</label></div>
    {expired ? <p role="alert">{t("registrationPriceChanged")}</p> : null}
    <button type="button" disabled={disabled || expired || !contracts || !waiver || !holder} onClick={() => { if (!disabled && !expired && contracts && waiver && holder) onApprove({ quoteHash: q.quoteHash, policyHash: quote.policyHash, registrantHash: q.registrantHash, contractsHash: q.contractsHash, contractsAccepted: true, waiveRetractationPeriod: true, holderConfirmed: true }); }}>{t("registrationApprove")}</button>
  </div>;
}
