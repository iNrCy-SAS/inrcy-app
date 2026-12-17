"use client";

import { useState } from "react";
import { useTranslations } from "next-intl";
import { getActiveBrowserUserId } from "@/lib/browserAccountCache";
import {
  BADGE_LINK_GROUPS, MAX_BADGE_LINKS, MAX_BADGE_LINK_LABEL, MAX_BADGE_LINK_URL,
  inrBadgeLinkIconSrc, parseInrBadgeLinks, type InrBadgeLink, type InrBadgeLinkIcon,
} from "@/lib/inrBadgeLinks";
import styles from "./InrBadgeLinksEditor.module.css";

export type BadgeLinksResponse = {
  ok?: boolean;
  accountId?: string;
  actorAuthUserId?: string;
  extraLinksAllowed?: boolean;
  extraLinks?: unknown;
};

type Props = {
  accountId: string;
  actorId: string;
  response: BadgeLinksResponse | null;
  loading: boolean;
  busy: boolean;
  trackSave: (save: () => Promise<void>) => Promise<void>;
  onResult: (data: BadgeLinksResponse) => void;
};

type Draft = { index: number; link: InrBadgeLink };
type Notice = "invalid" | "duplicate" | "error" | "conflict" | "saved";
type IconGroup = keyof typeof BADGE_LINK_GROUPS;
const iconGroups = Object.keys(BADGE_LINK_GROUPS) as IconGroup[];
const linksPerPage = 2;

export default function InrBadgeLinksEditor({ accountId, actorId, response, loading, busy, trackSave, onResult }: Props) {
  const t = useTranslations("settings");
  const [draft, setDraft] = useState<Draft | null>(null);
  const [deleting, setDeleting] = useState<number | null>(null);
  const [notice, setNotice] = useState<Notice | null>(null);
  const [saving, setSaving] = useState(false);
  const [group, setGroup] = useState<IconGroup>("popular");
  const [page, setPage] = useState(0);

  function readLinks(data: BadgeLinksResponse | null) {
    return accountId && actorId && data?.ok && data.extraLinksAllowed === true &&
      data.accountId === accountId && data.actorAuthUserId === actorId ? parseInrBadgeLinks(data.extraLinks) : null;
  }

  const links = readLinks(response);
  const disabled = busy || saving;
  function iconName(icon: InrBadgeLinkIcon): string {
    if (icon === "whatsapp") return "WhatsApp";
    if (icon === "telegram") return "Telegram";
    if (icon === "globe") return t("site_web_7e78af33");
    if (icon === "link") return t("badge_links_url");
    return t(`badge_links_${icon === "wallet" ? "wallet_icon" : icon}`);
  }

  function reset() {
    setNotice(null);
    setDraft(null);
    setDeleting(null);
  }

  async function request(next?: InrBadgeLink[]) {
    if (disabled || !accountId || !actorId) return;
    if (getActiveBrowserUserId() !== accountId) { setNotice("conflict"); return; }
    setSaving(true);
    setNotice(null);
    try {
      const result = await fetch("/api/inrbadge/settings", {
        cache: "no-store", credentials: "include",
        ...(next ? {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ extraLinks: next, expectedExtraLinks: links, expectedLinksAccountId: accountId, expectedLinksActorId: actorId }),
        } : {}),
      });
      if (result.status === 409 || result.status === 403) { setNotice("conflict"); return; }
      if (!result.ok) throw new Error();
      const data: BadgeLinksResponse = await result.json();
      const saved = readLinks(data);
      if (getActiveBrowserUserId() !== accountId || !saved || (next && JSON.stringify(saved) !== JSON.stringify(next))) {
        setNotice("conflict");
        return;
      }
      onResult(data);
      if (draft && next) setPage(Math.floor(draft.index / linksPerPage));
      else setPage(current => Math.min(current, Math.max(0, Math.ceil(saved.length / linksPerPage) - 1)));
      reset();
      if (next) setNotice("saved");
    } catch {
      setNotice("error");
    } finally {
      setSaving(false);
    }
  }

  function save(items: InrBadgeLink[]) {
    const next = parseInrBadgeLinks(items);
    if (!next) {
      setNotice(items.every(item => parseInrBadgeLinks([item])) ? "duplicate" : "invalid");
      return;
    }
    void trackSave(() => request(next));
  }

  const retry = <button type="button" className={styles.secondary} disabled={disabled} onClick={() => void request()}>
    {t("badge_links_reload")}
  </button>;

  if (loading) return <span className={styles.status} role="status">{t("chargement_01cba1df")}</span>;
  if (!links) return <div className={styles.actions}><span role="alert">{t("badge_links_unavailable")}</span>{retry}</div>;

  const editing = draft?.link;
  const pageCount = Math.ceil(links.length / linksPerPage);
  const locked = disabled || notice === "conflict";
  return (
    <div className={styles.panel}>
      {!draft && links.map((link, index) => Math.floor(index / linksPerPage) === page && (
        <div className={styles.row} key={link.url}>
          <img width="38" height="38" src={inrBadgeLinkIconSrc(link.icon)} alt="" />
          <div className={styles.identity}>
            <strong dir="auto">{link.label}</strong>
            <span dir="ltr" title={link.url}>{link.url}</span>
          </div>
          {deleting === index ? (
            <div className={styles.actions}>
              <strong>{t("badge_links_remove")}</strong>
              <button type="button" className={styles.secondary} disabled={disabled} onClick={reset}>{t("annuler_49ba3292")}</button>
              <button type="button" className={styles.remove} disabled={locked}
                onClick={() => save(links.filter((_, i) => i !== index))}>{t("supprimer_1acfc1c7")}</button>
            </div>
          ) : (
            <div className={styles.actions}>
              <label className={styles.toggle}>
                <input type="checkbox" checked={link.enabled} aria-label={t("badge_links_visible") + " · " + link.label}
                  disabled={locked || !!draft || deleting !== null}
                  onChange={() => save(links.map((item, i) => i === index ? { ...item, enabled: !item.enabled } : item))} />
                {t("badge_links_visible")}
              </label>
              <button type="button" className={styles.secondary} disabled={locked || !!draft || deleting !== null}
                onClick={() => {
                  reset();
                  setGroup(iconGroups.find(key => BADGE_LINK_GROUPS[key].some(icon => icon === link.icon)) ?? "popular");
                  setDraft({ index, link });
                }}>{t("badge_links_edit")}</button>
              <button type="button" className={styles.remove} disabled={locked || !!draft || deleting !== null}
                aria-label={t("supprimer_1acfc1c7") + " · " + link.label}
                onClick={() => { reset(); setDeleting(index); }}>
                <svg aria-hidden="true" viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
                  <path d="M3 6h18M9 6V3h6v3m4 0-1 15H6L5 6m5 4v7m4-7v7"/>
                </svg>
              </button>
            </div>
          )}
        </div>
      ))}
      {draft && editing ? (
        <form className={styles.editor} onSubmit={event => {
          event.preventDefault();
          if (locked) return;
          const items = [...links];
          items[draft.index] = draft.link;
          save(items);
        }}>
          <label className={styles.category}>
            {t("badge_links_group")}
            <select value={group} disabled={locked} onChange={event => setGroup(event.target.value as IconGroup)}>
              {iconGroups.map(key => <option key={key} value={key}>{t(`badge_links_${key}`)}</option>)}
            </select>
            <img width="30" height="30" src={inrBadgeLinkIconSrc(editing.icon)} alt={iconName(editing.icon)} />
          </label>
          <fieldset className={styles.icons} disabled={locked}>
            <legend>{t("badge_links_icon")}</legend>
            {BADGE_LINK_GROUPS[group].map(icon => (
              <label key={icon} title={iconName(icon)}>
                <input type="radio" name="badge-link-icon" aria-label={iconName(icon)} checked={editing.icon === icon}
                  onChange={() => {
                    const label = !editing.label || editing.label === iconName(editing.icon) ? iconName(icon) : editing.label;
                    setDraft({ ...draft, link: { ...editing, icon, label } });
                    setNotice(null);
                  }} />
                <img width="32" height="32" src={inrBadgeLinkIconSrc(icon)} alt="" />
              </label>
            ))}
          </fieldset>
          <div className={styles.fields}>
            <label>{t("badge_links_label")}
              <input required disabled={locked} maxLength={MAX_BADGE_LINK_LABEL} value={editing.label}
                onChange={event => setDraft({ ...draft, link: { ...editing, label: event.target.value } })} />
            </label>
            <label>{editing.icon === "whatsapp" ? t("badge_links_whatsapp") : t("badge_links_url")}
              <input required disabled={locked} inputMode="url" autoCapitalize="none" spellCheck={false} dir="ltr"
                placeholder={editing.icon === "whatsapp" ? "https://wa.me/33612345678" : editing.icon === "telegram" ? "https://t.me/…" : "https://…"}
                maxLength={MAX_BADGE_LINK_URL} value={editing.url}
                onChange={event => setDraft({ ...draft, link: { ...editing, url: event.target.value } })} />
            </label>
          </div>
          <div className={styles.actions}>
            <label className={styles.toggle}>
              <input type="checkbox" disabled={locked} checked={editing.enabled}
                onChange={event => setDraft({ ...draft, link: { ...editing, enabled: event.target.checked } })} />
              {t("badge_links_visible")}
            </label>
            <button type="button" className={styles.secondary} disabled={disabled} onClick={reset}>{t("annuler_49ba3292")}</button>
            <button type="submit" className={styles.primary} disabled={locked}>{t("enregistrer_le_lien_147106ab")}</button>
          </div>
        </form>
      ) : (
        <div className={styles.actions}>
          <button type="button" className={styles.primary} disabled={locked || deleting !== null || links.length >= MAX_BADGE_LINKS}
            onClick={() => { reset(); setGroup("popular"); setDraft({ index: links.length, link: { icon: "whatsapp", label: iconName("whatsapp"), url: "", enabled: true } }); }}>
            <span aria-hidden="true">＋</span> {t("badge_links_add")}
          </button>
          <span className={styles.status}>{links.length} / {MAX_BADGE_LINKS}</span>
          {pageCount > 1 && <div className={styles.pages}>
            <button type="button" className={styles.secondary} disabled={locked || deleting !== null || !page}
              aria-label={t("badge_links_previous")} onClick={() => setPage(page - 1)}>‹</button>
            <span>{page + 1} / {pageCount}</span>
            <button type="button" className={styles.secondary} disabled={locked || deleting !== null || page + 1 >= pageCount}
              aria-label={t("badge_links_next")} onClick={() => setPage(page + 1)}>›</button>
          </div>}
        </div>
      )}
      {saving || notice === "saved" ? <span className={styles.status} role="status">
        {saving ? t("enregistrement_e7d5f232") : t("badge_links_saved")}
      </span> : notice ? (
        <div role="alert" className={styles.alert}>
          {t(`badge_links_${notice}`)}
          {notice === "conflict" && retry}
        </div>
      ) : null}
    </div>
  );
}
