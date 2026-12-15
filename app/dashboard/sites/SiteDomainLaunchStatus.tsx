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
  const t = useTranslations("dashboard.siteWorkspace"), [copied, setCopied] = useState<string | null>(null);
  const records = launch.verification ? [launch.verification] : launch.instructions;
  const copy = async (value: string) => { try { await navigator.clipboard.writeText(value); setCopied(value); } catch { setCopied(null); } };
  return <aside className={css.domainStatus} data-site-domain-status={launch.status} role="status">
    <strong>{t(statusKey[launch.status])}</strong><p>{launch.domain}</p>
    {!launch.live && records.length > 0 && <details className={css.domainRecords} open key={launch.status}>
      <summary>{t("domainLaunchRecords")}</summary>
      <p>{t(launch.verification ? "domainDnsVerification" : "domainDnsDestination")}</p>
      {records.map(record => <div key={record.type + record.name}>
        <strong>{record.type}</strong>
        <dl>{([["domainLaunchRecordName", record.name], ["domainLaunchRecordValue", record.value]] as const).map(([label, value]) =>
          <RecordField key={label} label={t(label)} value={value}
            action={t(copied === value ? "domainLaunchCopied" : "domainLaunchCopy")} onCopy={() => void copy(value)} />
        )}</dl>
      </div>)}
    </details>}
    {launch.live && !matchesPreview ? <p>{t("domainLaunchDraftDiffers")}</p> : null}
    {launch.live && matchesPreview ? <a className={css.primary} href={launch.publicUrl} target="_blank" rel="noopener noreferrer">{t("domainLaunchOpen")} ↗</a>
      : launch.status === "needs_registration" ? <button className={css.secondary} type="button" disabled={busy} onClick={onChooseDomain}>{t("domainOpen")} →</button>
      : <button className={css.secondary} type="button" disabled={busy || !launchAllowed} onClick={onContinue}>{t(launch.live ? "quickPublish" : "domainLaunchContinue")}</button>}
    {!launchAllowed && !launch.live ? <p>{t("domainLaunchUnavailable")}</p> : null}
  </aside>;
}

function RecordField({ label, value, action, onCopy }: { label: string; value: string; action: string; onCopy: () => void }) {
  return <><dt>{label}</dt><dd><code>{value}</code><button type="button" aria-label={`${action} · ${label} · ${value}`} onClick={onCopy}>{action}</button></dd></>;
}
