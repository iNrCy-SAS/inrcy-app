"use client";

import { useEffect, useRef, useState } from "react";
import { useLocale, useTranslations } from "next-intl";
import type { InrAgentDailyOptionQuote, InrAgentDailyOptionState } from "@/lib/inrAgentDailyOptionContracts";
import AgentPremiumFrequencySelect from "./AgentPremiumFrequencySelect";
import css from "./AgentDailyOption.module.css";

const endpoint = "/api/billing/inr-agent-daily-option";
const isDate = (value: unknown) => typeof value === "string" && value.length < 80 && Number.isFinite(Date.parse(value));
const nullableDate = (value: unknown) => value === null || isDate(value);
const record = (value: unknown): Record<string, unknown> => value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : {};
function invoice(value: unknown): string | null {
  if (typeof value !== "string" || value.length > 2000) return null;
  try { const url = new URL(value); return url.protocol === "https:" && url.hostname === "invoice.stripe.com" && !url.port && !url.username && !url.password ? url.href : null; }
  catch { return null; }
}
function common(value: Record<string, unknown>, accountId: string) {
  return value.ok === true && value.accountId === accountId && value.currency === "eur" && value.taxBehavior === "exclusive"
    && value.monthlyAmountExTaxCents === 1000 && nullableDate(value.paidUntil) && nullableDate(value.renewalAt);
}
function stateValue(value: unknown, accountId: string): InrAgentDailyOptionState {
  const state = record(value);
  if (!common(state, accountId) || !["inactive", "active", "canceling", "payment_pending", "unavailable"].includes(String(state.status))
    || ![1, 2, 3].includes(state.maxPublicationsPerDay as number) || ["eligible", "canManage", "active", "billingUnavailable", "hasSubscriptionItem", "willRenew", "canStop"].some(key => typeof state[key] !== "boolean")
    || !(state.pendingQuoteId === null || typeof state.pendingQuoteId === "string")
    || !(state.unavailableReason == null || state.unavailableReason === "contract_not_editable")
    || !(state.paymentUrl === null || invoice(state.paymentUrl))
    || (state.maxPublicationsPerDay === 3 && (state.active !== true || state.eligible !== true || !isDate(state.paidUntil) || Date.parse(state.paidUntil as string) <= Date.now()))) throw Error("daily_option_state_invalid");
  return state as InrAgentDailyOptionState;
}
function quoteValue(value: unknown, accountId: string, enabled: boolean): InrAgentDailyOptionQuote {
  const quote = record(value);
  if (!common(quote, accountId) || quote.enabled !== enabled || typeof quote.quoteId !== "string" || !/^[a-zA-Z0-9._:-]{1,200}$/.test(quote.quoteId)
    || !Number.isSafeInteger(quote.amountDueCents) || Number(quote.amountDueCents) < 0 || !isDate(quote.expiresAt) || Date.parse(quote.expiresAt as string) <= Date.now()
    || (enabled && !isDate(quote.renewalAt)) || (!enabled && quote.amountDueCents !== 0)) throw Error("daily_option_quote_invalid");
  return quote as InrAgentDailyOptionQuote;
}

type DailyCount = 1 | 2 | 3;

export default function AgentDailyOption({ accountId, actorUserId, active, onAccessChange, manageOnly = false, count, maximum, onChange }: {
  accountId: string; actorUserId: string; active: boolean; onAccessChange: (state: InrAgentDailyOptionState) => void; manageOnly?: boolean;
  count: DailyCount; maximum: DailyCount; onChange: (count: DailyCount) => void;
}) {
  const t = useTranslations("agent"), locale = useLocale();
  const [open, setOpen] = useState(false), [state, setState] = useState<InrAgentDailyOptionState | null>(null);
  const [quote, setQuote] = useState<InrAgentDailyOptionQuote | null>(null), [error, setError] = useState(false);
  const [busy, setBusy] = useState<"loading" | "quote" | "confirm" | null>(null);
  const dialog = useRef<HTMLDialogElement>(null), quoteHeading = useRef<HTMLHeadingElement>(null);
  const operation = useRef<AbortController | null>(null), scope = useRef(0), notify = useRef(onAccessChange);
  notify.current = onAccessChange;
  useEffect(() => {
    scope.current += 1; operation.current?.abort(); operation.current = null;
    setOpen(false); setState(null); setQuote(null); setError(false); setBusy(null);
    return () => { scope.current += 1; operation.current?.abort(); };
  }, [accountId, actorUserId, active]);
  useEffect(() => {
    const element = dialog.current;
    if (open && active && element && !element.open) element.showModal();
    else if (element?.open && !open) element.close();
  }, [open, active]);
  useEffect(() => {
    if (!quote) return;
    quoteHeading.current?.focus({ preventScroll: true });
    const timer = setTimeout(() => { setQuote(null); setError(true); }, Math.min(2_147_483_647, Math.max(0, Date.parse(quote.expiresAt) - Date.now())));
    return () => clearTimeout(timer);
  }, [quote]);
  const close = () => {
    if (busy === "confirm") return;
    scope.current += 1; operation.current?.abort(); operation.current = null;
    setOpen(false); setQuote(null); setError(false); setBusy(null);
  };
  async function request(action: "load" | "quote" | "confirm", enabled = true) {
    if (operation.current || !active) return;
    const wantsActivation = action === "confirm" ? quote?.enabled : enabled;
    if (action !== "load" && (!state || state.status === "payment_pending"
      || (wantsActivation ? manageOnly || !state.canManage || !state.eligible || state.active || state.hasSubscriptionItem || state.billingUnavailable : !state.canStop || !state.hasSubscriptionItem))) return;
    if (action === "confirm" && (!quote || quote.accountId !== accountId || Date.parse(quote.expiresAt) <= Date.now())) { setQuote(null); setError(true); return; }
    const controller = new AbortController(), generation = scope.current;
    operation.current = controller; setBusy(action === "load" ? "loading" : action); setError(false);
    if (action === "load") setQuote(null);
    try {
      const response = await fetch(endpoint, { method: action === "load" ? "GET" : "POST", cache: "no-store", signal: controller.signal,
        headers: { "X-Inrcy-Expected-Account-Id": accountId, ...(action === "load" ? {} : { "Content-Type": "application/json" }) },
        ...(action === "load" ? {} : { body: JSON.stringify(action === "quote" ? { action, enabled } : { action, quoteId: quote!.quoteId }) }) });
      const value: unknown = await response.json();
      if (controller.signal.aborted || generation !== scope.current) return;
      if (!response.ok) throw Error("daily_option_request_failed");
      if (action === "quote") setQuote(quoteValue(value, accountId, enabled));
      else { const result = stateValue(value, accountId); setState(result); setQuote(null); notify.current(result); }
    } catch { if (!controller.signal.aborted && generation === scope.current) { setQuote(null); setError(true); } }
    finally { if (!controller.signal.aborted && generation === scope.current) { operation.current = null; setBusy(null); } }
  }
  const money = (cents: number) => new Intl.NumberFormat(locale, { style: "currency", currency: "EUR" }).format(cents / 100);
  const date = (value: string) => new Intl.DateTimeFormat(locale, { dateStyle: "long" }).format(new Date(value));
  const waiting = state?.status === "payment_pending", unavailable = error || !!state && !state.canStop && (state.billingUnavailable || state.status === "unavailable");
  const contractNotEditable = !error && state?.unavailableReason === "contract_not_editable";
  const canOffer = !manageOnly && maximum < 3 && !state?.hasSubscriptionItem && !waiting;
  return <>
    <AgentPremiumFrequencySelect
      label={t("agent_publish_per_day")}
      preserveLockedValue
      value={String(count)}
      options={[1, 2, 3].map(value => {
        const times = t("agent_publish_daily_count", { count: value });
        const disabled = value > maximum;
        return {
          value: String(value), disabled,
          label: !disabled ? times : value === 3
            ? t(count === 3 ? "agent_publish_daily_addon_inactive" : "agent_publish_daily_addon", { count: times })
            : t("agent_publish_premium_frequency", { frequency: times }),
          badge: value === 3 ? "option" as const : undefined,
        };
      })}
      onChange={value => {
        const next = Number(value);
        if ((next === 1 || next === 2 || next === 3) && next <= maximum) onChange(next);
      }}
      action={active ? {
        label: t(canOffer ? "daily_option_open" : "daily_option_manage_existing"),
        replacesLockedValue: canOffer ? "3" : undefined,
        onOpen: () => { setOpen(true); void request("load"); },
      } : undefined}
    />
    {active && <dialog ref={dialog} className={css.dialog} aria-labelledby="inragent-daily-option-title"
      onCancel={event => { event.preventDefault(); event.stopPropagation(); close(); }}
      onClick={event => { event.stopPropagation(); if (event.target === event.currentTarget) close(); }}>
      <header className={css.header}><h2 id="inragent-daily-option-title">{t("daily_option_title")}</h2>
        <button type="button" className={css.close} disabled={busy === "confirm"} aria-label={t("fermer_5ab4ec64")} onClick={close}>×</button></header>
      <div className={css.content} aria-busy={busy !== null}>
        <p>{t(manageOnly ? "daily_option_manage_intro" : "daily_option_intro")}</p>
        <p className={css.hint}>{t(manageOnly ? "daily_option_no_purchase" : "daily_option_settings_unchanged")}</p>
        {unavailable ? <><p role={contractNotEditable ? "status" : "alert"} className={contractNotEditable ? css.hint : css.error}>{t(contractNotEditable ? "daily_option_contract_not_editable" : "daily_option_error")}</p><button type="button" disabled={busy !== null} onClick={() => void request("load")}>{t("daily_option_check")}</button></>
          : !state ? <p role="status">{t("daily_option_loading")}</p>
          : !state.eligible && !state.hasSubscriptionItem ? <p role="status">{t(manageOnly ? "daily_option_no_existing" : "daily_option_premium_only")}</p>
          : quote ? <section className={css.quote}>
            <h3 ref={quoteHeading} tabIndex={-1}>{t(quote.enabled ? "daily_option_review_title" : "daily_option_stop_title")}</h3>
            <dl>
              {quote.enabled ? <div><dt>{t("daily_option_monthly")}</dt><dd>{t("daily_option_ex_tax_monthly", { price: money(quote.monthlyAmountExTaxCents) })}</dd></div> : null}
              <div><dt>{t("daily_option_due_now")}</dt><dd>{money(quote.amountDueCents)}</dd></div>
              {quote.enabled && quote.renewalAt ? <div><dt>{t("daily_option_renewal")}</dt><dd>{date(quote.renewalAt)}</dd></div> : null}
              {!quote.enabled && state.active && quote.paidUntil && Date.parse(quote.paidUntil) > Date.now() ? <div><dt>{t("daily_option_paid_until")}</dt><dd>{date(quote.paidUntil)}</dd></div> : null}
            </dl>
            <p className={css.hint}>{t(quote.enabled ? "daily_option_consent" : state.active ? "daily_option_stop_consent" : "daily_option_stop_no_access")}</p>
            <div className={css.actions}><button type="button" className={css.primary} disabled={busy !== null} onClick={() => void request("confirm")}>{t(quote.enabled ? "daily_option_confirm" : "daily_option_confirm_stop")}</button>
              <button type="button" disabled={busy !== null} onClick={() => setQuote(null)}>{t("annuler_49ba3292")}</button></div>
          </section>
          : waiting ? <section className={css.status}><p role="status">{t("daily_option_pending")}</p>
            {!manageOnly && state.eligible && state.paymentUrl ? <a href={invoice(state.paymentUrl)!} target="_blank" rel="noopener noreferrer">{t("daily_option_pay")}</a> : null}
            <button type="button" disabled={busy !== null} onClick={() => void request("load")}>{t("daily_option_check")}</button></section>
          : <section className={css.status}>
            <p className={css.price}>{t("daily_option_ex_tax_monthly", { price: money(state.monthlyAmountExTaxCents) })}</p>
            <p role="status">{t(state.hasSubscriptionItem && !state.active ? "daily_option_needs_attention" : state.status === "canceling" ? "daily_option_canceling" : state.active ? "daily_option_active" : "daily_option_inactive")}</p>
            {state.active && state.paidUntil ? <p>{t("daily_option_paid_until_value", { date: date(state.paidUntil) })}</p> : null}
            {state.willRenew && state.renewalAt ? <p>{t("daily_option_renewal_value", { date: date(state.renewalAt) })}</p> : null}
            {state.canStop && state.hasSubscriptionItem ? <button type="button" disabled={busy !== null} onClick={() => void request("quote", false)}>{t("daily_option_stop")}</button>
              : !manageOnly && state.canManage && state.eligible && !state.active && !state.hasSubscriptionItem ? <button type="button" disabled={busy !== null} onClick={() => void request("quote", true)}>{t("daily_option_review")}</button>
              : !state.canManage && (state.hasSubscriptionItem || state.eligible) ? <p className={css.hint}>{t("daily_option_owner_only")}</p> : null}
            {state.active ? <button type="button" disabled={busy !== null} onClick={() => void request("load")}>{t("daily_option_check")}</button> : null}
          </section>}
      </div>
    </dialog>}
  </>;
}
