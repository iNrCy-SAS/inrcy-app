"use client";
import { useState } from "react";
import { useTranslations } from "next-intl";
import type { SiteDomainLaunch } from "@/lib/sites/domainLaunchContracts";
import css from "./SiteQuickCreate.module.css";

const statusKey: Record<SiteDomainLaunch["status"], string> = {
  needs_verification: "domainLaunchVerification", needs_registration: "domainLaunchRegistration", needs_configuration: "domainLaunchConfiguration",
  waiting_dns: "domainLaunchDns", waiting_tls: "domainLaunchTls", preparing: "domainLaunchPreparing", live: "domainLaunchLive", needs_attention: "domainLaunchAttention",
};
export default function SiteDomainLaunchStatus({ launch, matchesPreview, busy, launchAllowed, onContinue, onChooseDomain }: {
  launch: SiteDomainLaunch; matchesPreview: boolean; busy: boolean; launchAllowed: boolean; onContinue: () => void; onChooseDomain: () => void;
}) {
  const t = useTranslations("dashboard.siteWorkspace"), [index, setIndex] = useState(0), [copied, setCopied] = useState<string | null>(null);
  const records = [...(launch.verification ? [launch.verification] : []), ...launch.instructions].filter((record, i, all) => all.findIndex(other => other.type === record.type && other.name === record.name && other.value === record.value) === i);
  const position = Math.min(index, Math.max(0, records.length - 1)), record = records[position];
  const copy = async (value: string) => { try { await navigator.clipboard.writeText(value); setCopied(value); } catch { setCopied(null); } };
  return <aside className={css.domainStatus} data-site-domain-status={launch.status} role="status">
    <strong>{t(statusKey[launch.status])}</strong><p>{launch.domain}</p>
    {launch.live && !matchesPreview ? <p>{t("domainLaunchDraftDiffers")}</p> : null}
    {launch.live && matchesPreview ? <a className={css.primary} href={launch.publicUrl} target="_blank" rel="noopener noreferrer">{t("domainLaunchOpen")} ↗</a>
      : launch.status === "needs_registration" ? <button className={css.secondary} type="button" disabled={busy} onClick={onChooseDomain}>{t("domainOpen")} →</button>
      : <button className={css.secondary} type="button" disabled={busy || !launchAllowed} onClick={onContinue}>{t(launch.live ? "quickPublish" : "domainLaunchContinue")}</button>}
    {!launchAllowed && !launch.live ? <p>{t("domainLaunchUnavailable")}</p> : null}
    {record && !launch.live ? <details className={css.domainRecords}><summary>{t("domainLaunchRecords")}</summary><div>
      <strong>{record.type}</strong><dl><dt>{t("domainLaunchRecordName")}</dt><dd><code>{record.name}</code><button type="button" onClick={() => void copy(record.name)}>{t(copied === record.name ? "domainLaunchCopied" : "domainLaunchCopy")}</button></dd>
        <dt>{t("domainLaunchRecordValue")}</dt><dd><code>{record.value}</code><button type="button" onClick={() => void copy(record.value)}>{t(copied === record.value ? "domainLaunchCopied" : "domainLaunchCopy")}</button></dd></dl>
      {records.length > 1 ? <nav aria-label={t("domainLaunchRecords")}><button type="button" disabled={position === 0} onClick={() => setIndex(position - 1)} aria-label={t("domainLaunchPrevious")}>←</button><span>{position + 1} / {records.length}</span><button type="button" disabled={position >= records.length - 1} onClick={() => setIndex(position + 1)} aria-label={t("domainLaunchNext")}>→</button></nav> : null}
    </div></details> : null}
  </aside>;
}
