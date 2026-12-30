import { publicationScheduleParts } from "@/lib/publicationScheduleTime";
import { useLocale, useTranslations } from "next-intl";
import { useInrAssistantLocalInterface } from "../../_hooks/useInrAssistantLocalInterface";
import { parseInrAssistantPlanningDaySelection, parseInrAssistantPlanningFilterSelection, parseInrAssistantPlanningItemSelection } from "@/lib/inrAssistantHistoryUiSelection";
import { agentPublicationHistoryWindow } from "@/lib/inrAgentPublicationHistory";
import {
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ComponentProps,
} from "react";
import MediaLibraryPickerModal from "../../_components/MediaLibraryPickerModal";
import styles from "../agent.module.css";
import { channelOptions } from "../_lib/agent.config";
import {
  mailAccountLabel,
  mailAccountSecondaryLabel,
  recipientDisplayName,
  recipientMetaLine,
} from "../_lib/agent.campaign-preview";
import type {
  AgentMailAccount,
  AgentPreparedAction,
  AutomationKey,
  CampaignAttachmentRef,
  CampaignMailPreview,
  CampaignRecipientPreview,
  ChannelKey,
  ScheduleListItem,
  ScheduledActionEditSession,
} from "../_lib/agent.types";

type AgentTranslator = (key: any) => string;

const AGENT_CHANNEL_MESSAGE_KEYS: Partial<Record<ChannelKey, string>> = {

  siteWeb: "site_web_7e78af33",
  mails: "mails_8d79d3a8",
};

function localizedAgentChannelLabel(
  channel: ChannelKey,
  translate: AgentTranslator
) {
  const messageKey = AGENT_CHANNEL_MESSAGE_KEYS[channel];
  return messageKey
    ? translate(messageKey)
    : channelOptions[channel]?.name || channel;
}

function localizedRecipientMetaLine(
  recipient: CampaignRecipientPreview,
  translate: AgentTranslator
) {
  const label = recipientMetaLine(recipient);
  if (label === "Destinataire libre") {
    return translate("destinataire_libre_27f79223");
  }
  if (label === "Destinataire") return translate("destinataire_56579042");
  return label;
}

function formatLocalizedAttachmentSize(value: number, locale: string) {
  const bytes = Number(value || 0);
  if (!Number.isFinite(bytes) || bytes <= 0) return "";
  const unit =
    bytes < 1024 ? "byte" : bytes < 1024 * 1024 ? "kilobyte" : "megabyte";
  const amount =
    unit === "byte"
      ? Math.round(bytes)
      : unit === "kilobyte"
      ? Math.round(bytes / 1024)
      : Number(
          (bytes / 1024 / 1024).toFixed(bytes >= 10 * 1024 * 1024 ? 0 : 1)
        );
  return new Intl.NumberFormat(locale, {
    style: "unit",
    unit,
    unitDisplay: "short",
    maximumFractionDigits: 1,
  }).format(amount);
}

type CampaignDraftConfirmModalProps = {
  open: boolean;
  isPublishView: boolean;
  campaignMailPreview: CampaignMailPreview | null;
  selectedAutomationKey: AutomationKey;
  previewNavigationChannels: ChannelKey[];
  selectedConfigChannels: ChannelKey[];
  publishContentKind: string;
  saveState: "idle" | "saving";
  onClose: () => void;
  onSavePublish: () => void;
  onSaveCampaign: () => void;
};

export function CampaignDraftConfirmModal({
  open,
  isPublishView,
  campaignMailPreview,
  selectedAutomationKey,
  previewNavigationChannels,
  selectedConfigChannels,
  publishContentKind,
  saveState,
  onClose,
  onSavePublish,
  onSaveCampaign,
}: CampaignDraftConfirmModalProps) {
  const i18nT = useTranslations("agent");
  if (!open || (!campaignMailPreview && !isPublishView)) return null;

  return (
    <div
      className={styles.modalBackdrop}
      role="presentation"
      onClick={() => saveState !== "saving" && onClose()}
    >
      <section
        className={`${styles.settingsModal} ${styles.campaignDraftModal}`}
        role="dialog"
        aria-modal="true"
        aria-label={i18nT(
          isPublishView
            ? "draft_save_publication_aria"
            : "draft_save_campaign_aria"
        )}
        onClick={(event) => event.stopPropagation()}
      >
        <button
          type="button"
          className={styles.modalClose}
          onClick={onClose}
          aria-label={i18nT("fermer_5ab4ec64")}
          disabled={saveState === "saving"}
        >
          ×
        </button>
        <p className={styles.modalEyebrow}>
          {i18nT("brouillon_inrsend_38854c1c")}
        </p>
        <h2>
          {isPublishView
            ? i18nT("enregistrer_cette_publication_1116f936")
            : i18nT("enregistrer_cette_campagne_c80acd9a")}
        </h2>
        <div className={styles.campaignDraftNotice}>
          <span aria-hidden>💾</span>
          <div>
            <strong>
              {isPublishView
                ? i18nT("la_publication_va_etre_enregistree_en_154b5bc3")
                : i18nT("la_campagne_va_etre_enregistree_en_3c545443")}
            </strong>
            <p>
              {isPublishView
                ? i18nT("vous_pourrez_la_retrouver_plus_tard_c2acfbd6")
                : i18nT("vous_pourrez_la_retrouver_plus_tard_93d2f550", {
                    value0: ` ${i18nT(
                      selectedAutomationKey === "loyalty"
                        ? "fideliser_8fa9e4f1"
                        : "propulser_2de43942"
                    )}`,
                  })}
            </p>
          </div>
        </div>
        <div className={styles.campaignDraftSummary}>
          {isPublishView ? (
            <>
              <small>{i18nT("canaux_27cb4473")}</small>
              <strong>
                {(previewNavigationChannels.length
                  ? previewNavigationChannels
                  : selectedConfigChannels
                )
                  .map((channel) => localizedAgentChannelLabel(channel, i18nT))
                  .join(" / ") || "—"}
              </strong>
              <small>{i18nT("contenu_f3cb82af")}</small>
              <strong>
                {publishContentKind || i18nT("publication_e00441c4")}
              </strong>
            </>
          ) : (
            <>
              <small>{i18nT("objet_3de621c5")}</small>
              <strong>{campaignMailPreview?.subject || "—"}</strong>
              <small>{i18nT("destinataires_prevus_8f9d87d7")}</small>
              <strong>
                {campaignMailPreview?.recipientsCount || 0}{" "}
                {i18nT("contact_1a73af9e")}{" "}
                {(campaignMailPreview?.recipientsCount || 0) > 1 ? "s" : ""}
              </strong>
            </>
          )}
        </div>
        <div className={styles.modalActions}>
          <button
            type="button"
            onClick={onClose}
            disabled={saveState === "saving"}
          >
            {i18nT("annuler_49ba3292")}{" "}
          </button>
          <button
            type="button"
            onClick={isPublishView ? onSavePublish : onSaveCampaign}
            disabled={saveState === "saving"}
          >
            {saveState === "saving"
              ? i18nT("enregistrement_9bf1058a")
              : i18nT("enregistrer_en_brouillon_d0c5a1eb")}
          </button>
        </div>
      </section>
    </div>
  );
}

type PublishEditChoiceModalProps = {
  open: boolean;
  isPublishView: boolean;
  hasPreparedAction: boolean;
  mediaName?: string;
  onClose: () => void;
  onOpenText: () => void;
  onOpenMedia: () => void;
  activeEditor?: "text" | "media" | null;
};

export function PublishEditChoiceModal({
  open,
  isPublishView,
  hasPreparedAction,
  mediaName,
  onClose,
  onOpenText,
  onOpenMedia,
  activeEditor = null,
}: PublishEditChoiceModalProps) {
  const i18nT = useTranslations("agent");
  const choice = { open, activeEditor };
  useInrAssistantLocalInterface("planning_edit_choice", choice, {
    close: { invoke: () => onClose(), matches: snapshot => !(snapshot as typeof choice).open, allowUnmount: true },
    select: {
      invoke: value => {
        if (!open) throw new Error("Planning editor choice is not open");
        if (value === "text") onOpenText(); else if (value === "media") onOpenMedia(); else throw new Error("Unavailable planning editor");
      },
      matches: (snapshot, value) => { const current = snapshot as typeof choice; return !current.open && current.activeEditor === value; },
    },
  }, isPublishView && hasPreparedAction, !open, open ? 1 : 0);
  if (!open || !isPublishView || !hasPreparedAction) return null;
  return (
    <div className={styles.modalBackdrop} role="presentation" onClick={onClose}>
      <section
        className={`${styles.settingsModal} ${styles.campaignEditModal}`}
        role="dialog"
        aria-modal="true"
        aria-label={i18nT("modifier_la_publication_295870a4")}
        onClick={(event) => event.stopPropagation()}
      >
        <button
          type="button"
          className={styles.modalClose}
          onClick={onClose}
          aria-label={i18nT("fermer_5ab4ec64")}
        >
          ×
        </button>
        <p className={styles.modalEyebrow}>
          {i18nT("publication_inr_agent_62b957d7")}
        </p>
        <h2>{i18nT("modifier_la_publication_295870a4")}</h2>
        <div className={styles.campaignEditGrid}>
          <button type="button" onClick={onOpenText}>
            <strong>{i18nT("contenu_f3cb82af")}</strong>
            <small>{i18nT("modifier_le_titre_le_texte_le_325c7a96")}</small>
          </button>
          <button type="button" onClick={onOpenMedia}>
            <strong>{i18nT("media_d8a313d3")}</strong>
            <small>
              {mediaName
                ? i18nT("media_actuel_value_36aa9a80", { value0: mediaName })
                : i18nT("ajouter_remplacer_ou_adapter_l_image_042b8754")}
            </small>
          </button>
        </div>
      </section>
    </div>
  );
}

type CampaignEditChoiceModalProps = {
  open: boolean;
  preview: CampaignMailPreview | null;
  attachmentCount: number;
  onClose: () => void;
  onOpenText: () => void;
  onOpenAttachments: () => void;
  onOpenRecipients: () => void;
  onOpenMailAccount: () => void;
};

export function CampaignEditChoiceModal({
  open,
  preview,
  attachmentCount,
  onClose,
  onOpenText,
  onOpenAttachments,
  onOpenRecipients,
  onOpenMailAccount,
}: CampaignEditChoiceModalProps) {
  const i18nT = useTranslations("agent");
  if (!open || !preview) return null;
  return (
    <div className={styles.modalBackdrop} role="presentation" onClick={onClose}>
      <section
        className={`${styles.settingsModal} ${styles.campaignEditModal}`}
        role="dialog"
        aria-modal="true"
        aria-label={i18nT("modifier_la_campagne_cb246f76")}
        onClick={(event) => event.stopPropagation()}
      >
        <button
          type="button"
          className={styles.modalClose}
          onClick={onClose}
          aria-label={i18nT("fermer_5ab4ec64")}
        >
          ×
        </button>
        <p className={styles.modalEyebrow}>
          {i18nT("campagne_inr_agent_fa7db334")}
        </p>
        <h2>{i18nT("modifier_la_campagne_cb246f76")}</h2>
        <div className={styles.campaignEditGrid}>
          <button type="button" onClick={onOpenText}>
            <strong>{i18nT("texte_du_mail_47e3722c")}</strong>
            <small>{i18nT("modifier_l_objet_et_le_corps_6c600d4a")}</small>
          </button>
          <button type="button" onClick={onOpenAttachments}>
            <strong>{i18nT("piece_jointe_2ecefd2c")}</strong>
            <small>
              {attachmentCount > 0
                ? i18nT("value_fichier_value_34309747", {
                    value0: attachmentCount,
                    value1: attachmentCount > 1 ? "s" : "",
                  })
                : i18nT("ajouter_ou_remplacer_un_fichier_20caa78d")}
            </small>
          </button>
          <button type="button" onClick={onOpenRecipients}>
            <strong>{i18nT("destinataires_crm_beffd723")}</strong>
            <small>
              {preview.recipientsCount} {i18nT("contact_1a73af9e")}
              {preview.recipientsCount > 1 ? "s" : ""} {i18nT("prevu_37c9337b")}{" "}
              {preview.recipientsCount > 1 ? "s" : ""}
              {i18nT("voir_la_liste_6f48769b")}{" "}
            </small>
          </button>
          <button type="button" onClick={onOpenMailAccount}>
            <strong>{i18nT("boite_d_envoi_8af123c1")}</strong>
            <small>{preview.mailAccountLabel}</small>
          </button>
        </div>
      </section>
    </div>
  );
}

type RecipientsPreviewModalProps = {
  open: boolean;
  preview: CampaignMailPreview | null;
  recipients: CampaignRecipientPreview[];
  onClose: () => void;
  onEdit: () => void;
};

export function RecipientsPreviewModal({
  open,
  preview,
  recipients,
  onClose,
  onEdit,
}: RecipientsPreviewModalProps) {
  const i18nT = useTranslations("agent");
  if (!open || !preview) return null;
  return (
    <div data-inrcy-tool-overlay className={styles.modalBackdrop} role="presentation" onClick={onClose}>
      <section data-inrcy-tool-dialog
        className={`${styles.settingsModal} ${styles.agentListModal}`}
        role="dialog"
        aria-modal="true"
        aria-label={i18nT("destinataires_prevus_8f9d87d7")}
        onClick={(event) => event.stopPropagation()}
      >
        <button
          type="button"
          className={styles.modalClose}
          onClick={onClose}
          aria-label={i18nT("fermer_5ab4ec64")}
        >
          ×
        </button>
        <p className={styles.modalEyebrow}>{i18nT("destinataires_51610ad7")}</p>
        <h2>
          {recipients.length} {i18nT("contact_1a73af9e")}
          {recipients.length > 1 ? "s" : ""} {i18nT("prevu_37c9337b")}
          {recipients.length > 1 ? "s" : ""}
        </h2>
        <div className={styles.agentListScroll}>
          {recipients.length > 0 ? (
            recipients.map((recipient) => (
              <article
                key={recipient.email}
                className={`${styles.agentListRow} ${styles.agentRecipientRow}`}
              >
                <span className={styles.agentListContent}>
                  <strong className={styles.agentRecipientMain}>
                    <span>{recipientDisplayName(recipient)}</span>
                    <em>— {recipient.email}</em>
                  </strong>
                  <small>{localizedRecipientMetaLine(recipient, i18nT)}</small>
                </span>
              </article>
            ))
          ) : (
            <p className={styles.campaignEditHint}>
              {i18nT("aucun_destinataire_n_est_prevu_pour_65410721")}
            </p>
          )}
        </div>
        <div className={styles.modalActions}>
          <button type="button" onClick={onClose}>
            {i18nT("fermer_5ab4ec64")}
          </button>
          <button type="button" onClick={onEdit}>
            {i18nT("modifier_les_destinataires_3a589ae7")}
          </button>
        </div>
      </section>
    </div>
  );
}

type MailAccountEditModalProps = {
  open: boolean;
  preview: CampaignMailPreview | null;
  accounts: AgentMailAccount[];
  loading: boolean;
  selectedAccountId: string;
  saveState: "idle" | "saving";
  onSelect: (accountId: string) => void;
  onClose: () => void;
  onSave: () => void;
};

export function MailAccountEditModal({
  open,
  preview,
  accounts,
  loading,
  selectedAccountId,
  saveState,
  onSelect,
  onClose,
  onSave,
}: MailAccountEditModalProps) {
  const i18nT = useTranslations("agent");
  if (!open || !preview) return null;
  return (
    <div data-inrcy-tool-overlay className={styles.modalBackdrop} role="presentation" onClick={onClose}>
      <section data-inrcy-tool-dialog
        className={`${styles.settingsModal} ${styles.agentListModal}`}
        role="dialog"
        aria-modal="true"
        aria-label={i18nT("modifier_la_boite_d_envoi_a79d173b")}
        onClick={(event) => event.stopPropagation()}
      >
        <button
          type="button"
          className={styles.modalClose}
          onClick={onClose}
          aria-label={i18nT("fermer_5ab4ec64")}
        >
          ×
        </button>
        <p className={styles.modalEyebrow}>{i18nT("boite_d_envoi_8af123c1")}</p>
        <h2>{i18nT("choisir_la_boite_mail_8804ac3f")}</h2>
        <div className={styles.agentListScroll}>
          {loading ? (
            <p className={styles.campaignEditHint}>
              {i18nT("chargement_des_boites_connectees_0e870b3a")}
            </p>
          ) : accounts.length > 0 ? (
            accounts.map((account) => {
              const usable =
                account.status === "connected" &&
                account.connection_status !== "needs_update" &&
                !account.requires_update;
              return (
                <label
                  key={account.id}
                  className={`${styles.agentListRow} ${
                    styles.agentSelectableRow
                  } ${!usable ? styles.agentDisabledRow : ""}`}
                >
                  <input
                    type="radio"
                    name="agent-mail-account"
                    checked={selectedAccountId === account.id}
                    disabled={!usable}
                    onChange={() => onSelect(account.id)}
                  />
                  <span className={styles.agentListAvatar} aria-hidden>
                    ✉
                  </span>
                  <span className={styles.agentListContent}>
                    <strong>{mailAccountLabel(account)}</strong>
                    <small>
                      {mailAccountSecondaryLabel(account)}
                      {usable
                        ? i18nT("connectee_fea289b7")
                        : i18nT("a_reconnecter_45087b6f")}
                    </small>
                  </span>
                  <span className={styles.agentListTag}>
                    {usable
                      ? i18nT("ok_9ce3bd42")
                      : i18nT("a_corriger_4e4cde57")}
                  </span>
                </label>
              );
            })
          ) : (
            <p className={styles.campaignEditHint}>
              {i18nT("aucune_boite_mail_connectee_connecte_une_98952f86")}
            </p>
          )}
        </div>
        <div className={styles.modalActions}>
          <button
            type="button"
            onClick={onClose}
            disabled={saveState === "saving"}
          >
            {i18nT("annuler_49ba3292")}
          </button>
          <button
            type="button"
            onClick={onSave}
            disabled={saveState === "saving" || !selectedAccountId}
          >
            {saveState === "saving"
              ? i18nT("enregistrement_9bf1058a")
              : i18nT("utiliser_cette_boite_38fae254")}
          </button>
        </div>
      </section>
    </div>
  );
}

type AttachmentModalProps = {
  open: boolean;
  preview: CampaignMailPreview | null;
  attachments: CampaignAttachmentRef[];
  uploadState: "idle" | "saving";
  libraryPickerOpen: boolean;
  onClose: () => void;
  onFilesSelected: (files: FileList | null) => void;
  onOpenLibrary: () => void;
  onCloseLibrary: () => void;
  onConfirmLibrary: ComponentProps<typeof MediaLibraryPickerModal>["onConfirm"];
  maxAttachmentBytes: number;
  onOpenOptimizer: ComponentProps<
    typeof MediaLibraryPickerModal
  >["onOpenOptimizer"];
  onOversizedMedia: ComponentProps<
    typeof MediaLibraryPickerModal
  >["onOversizedMedia"];
  onRemove: (path: string) => void;
};

export function AttachmentModal({
  open,
  preview,
  attachments,
  uploadState,
  libraryPickerOpen,
  onClose,
  onFilesSelected,
  onOpenLibrary,
  onCloseLibrary,
  onConfirmLibrary,
  maxAttachmentBytes,
  onOpenOptimizer,
  onOversizedMedia,
  onRemove,
}: AttachmentModalProps) {
  const locale = useLocale();
  const i18nT = useTranslations("agent");
  if (!open || !preview) return null;
  return (
    <div data-inrcy-tool-overlay className={styles.modalBackdrop} role="presentation" onClick={onClose}>
      <section data-inrcy-tool-dialog
        className={`${styles.settingsModal} ${styles.attachmentModal}`}
        role="dialog"
        aria-modal="true"
        aria-label={i18nT("piece_jointe_2ecefd2c")}
        onClick={(event) => event.stopPropagation()}
      >
        <button
          type="button"
          className={styles.modalClose}
          onClick={onClose}
          aria-label={i18nT("fermer_5ab4ec64")}
        >
          ×
        </button>
        <p className={styles.modalEyebrow}>{i18nT("piece_jointe_2ecefd2c")}</p>
        <h2>
          {attachments.length > 0
            ? i18nT("pieces_jointes_98d89a25")
            : i18nT("ajouter_une_piece_jointe_fec460dc")}
        </h2>
        <div className={styles.attachmentUploadBox}>
          <input
            id="agent-campaign-attachment"
            type="file"
            multiple
            onChange={(event) => {
              onFilesSelected(event.currentTarget.files);
              event.currentTarget.value = "";
            }}
            disabled={uploadState === "saving"}
          />
          <div className={styles.campaignAttachmentActionButtons}>
            <label htmlFor="agent-campaign-attachment">
              <span aria-hidden>📎</span>
              {uploadState === "saving"
                ? i18nT("preparation_2c6b897e")
                : i18nT("joindre_2ee36407")}
            </label>
            <button
              type="button"
              onClick={onOpenLibrary}
              disabled={uploadState === "saving"}
            >
              <span aria-hidden>🖼️</span>
              {i18nT("mediatheque_e4fa8e31")}{" "}
            </button>
          </div>
          <small>{i18nT("20_mo_maximum_par_fichier_les_bc9d123e")}</small>
        </div>

        <MediaLibraryPickerModal
          open={libraryPickerOpen}
          title={i18nT("joindre_depuis_la_mediatheque_132a0a6b")}
          subtitle={i18nT("attachment_library_subtitle")}
          accept="all"
          multiple
          maxSelection={10}
          maxImageBytes={maxAttachmentBytes}
          maxVideoBytes={maxAttachmentBytes}
          confirmLabel={i18nT("joindre_2ee36407")}
          selectedHint={i18nT("choisissez_les_medias_a_joindre_a_58b1d39a")}
          onOpenOptimizer={onOpenOptimizer}
          onOversizedMedia={onOversizedMedia}
          onClose={onCloseLibrary}
          onConfirm={onConfirmLibrary}
        />
        {attachments.length > 0 ? (
          <div className={styles.attachmentList}>
            {attachments.map((attachment) => (
              <div
                key={`${attachment.bucket}-${attachment.path}`}
                className={styles.attachmentListRow}
              >
                <span aria-hidden>📄</span>
                <strong>{attachment.name}</strong>
                <small>
                  {attachment.type || i18nT("document_e214b8a2")}
                  {attachment.size
                    ? ` · ${formatLocalizedAttachmentSize(
                        attachment.size,
                        locale
                      )}`
                    : ""}
                </small>
                <button
                  type="button"
                  onClick={() => onRemove(attachment.path)}
                  disabled={uploadState === "saving"}
                >
                  {i18nT("supprimer_1acfc1c7")}{" "}
                </button>
              </div>
            ))}
          </div>
        ) : (
          <p className={styles.campaignEditHint}>
            {i18nT("aucune_piece_jointe_n_est_prevue_cf88fd9f")}
          </p>
        )}
      </section>
    </div>
  );
}

type ScheduleCalendarGroup = {
  key: string;
  dayKey: string;
  primary: ScheduleListItem;
  channelLabels: string[];
  planningWarnings: string[];
  itemCount: number;
};

type ScheduleFilterKey = "publications" | "stats" | "campaigns";

const DEFAULT_SCHEDULE_FILTERS: Record<ScheduleFilterKey, boolean> = {
  publications: true,
  stats: true,
  campaigns: true,
};

function scheduleFilterKey(item: ScheduleListItem): ScheduleFilterKey {
  if (item.automationKey === "stats") return "stats";
  if (item.automationKey === "grow" || item.automationKey === "loyalty") {
    return "campaigns";
  }
  if (item.automationKey === "publish") return "publications";

  const searchable = [
    item.action,
    item.typeLabel,
    item.channelLabel,
    ...item.channelLabels,
  ]
    .join(" ")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase();
  if (/\b(stat|statistique|bilan|rapport)\b/.test(searchable)) return "stats";
  if (/\b(campagne|mail|email|propulser|fideliser)\b/.test(searchable)) {
    return "campaigns";
  }
  return "publications";
}

function publicationCalendarParts(value: string | Date, timezone: string) {
  const local = publicationScheduleParts(value, timezone);
  const [hour, minute] = local.time.split(":").map(Number);
  return { ...local, hour, minute };
}

function scheduleItemLocalDate(item: ScheduleListItem) {
  if (item.scheduledAtIso) {
    const local = publicationScheduleParts(item.scheduledAtIso, item.timezone);
    if (local.date) { const [hour, minute] = local.time.split(":").map(Number); return new Date(local.year, local.month - 1, local.day, hour, minute); }
  }
  const dateParts = item.date.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/);
  const timeParts = item.time.match(/^(\d{1,2}):(\d{2})/);
  if (dateParts) {
    const parsed = new Date(
      Number(dateParts[3]),
      Number(dateParts[2]) - 1,
      Number(dateParts[1]),
      timeParts ? Number(timeParts[1]) : 12,
      timeParts ? Number(timeParts[2]) : 0
    );
    if (!Number.isNaN(parsed.getTime())) return parsed;
  }
  if (item.scheduledAtIso) {
    const parsed = new Date(item.scheduledAtIso);
    if (!Number.isNaN(parsed.getTime())) return parsed;
  }
  return null;
}

function scheduleDayKey(date: Date) {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(
    2,
    "0"
  )}-${String(date.getDate()).padStart(2, "0")}`;
}

function groupScheduleItems(items: ScheduleListItem[]) {
  const groups = new Map<string, ScheduleCalendarGroup>();
  items.forEach((item) => {
    const date = scheduleItemLocalDate(item);
    if (!date) return;
    const dayKey = scheduleDayKey(date);
    const groupKey = item.source === "history" ? item.id : [
      dayKey,
      item.time,
      item.action,
      item.typeLabel,
      item.originLabel,
      item.source,
      item.automationKey || "",
      item.statusKey || item.status,
      item.approvalState || "",
    ].join("|");
    const existing = groups.get(groupKey);
    if (existing) {
      existing.itemCount += 1;
      item.channelLabels.forEach((label) => {
        if (label && !existing.channelLabels.includes(label))
          existing.channelLabels.push(label);
      });
      for (const warning of item.planningWarnings ?? []) {
        if (!existing.planningWarnings.includes(warning)) existing.planningWarnings.push(warning);
      }
      return;
    }
    groups.set(groupKey, {
      key: groupKey,
      dayKey,
      primary: item,
      channelLabels: [...new Set(item.channelLabels.filter(Boolean))],
      planningWarnings: [...new Set(item.planningWarnings ?? [])],
      itemCount: 1,
    });
  });
  return [...groups.values()];
}

function scheduleApprovalState(item: ScheduleListItem) {
  if (item.statusKey === "refused") return "refused";
  if (item.approvalState) return item.approvalState;
  if (scheduleFilterKey(item) === "stats" || item.source === "manual") {
    return "approved";
  }
  return ["validated", "completed", "done"].includes(item.statusKey || "")
    ? "approved"
    : "pending";
}

type AgentScheduleModalProps = {
  open: boolean;
  timezone?: string;
  suspended?: boolean;
  items: ScheduleListItem[];
  mutationState: "idle" | "saving";
  loading?: boolean;
  readOnly?: boolean;
  inspectionOnly?: boolean;
  closeLabel?: string;
  showStats?: boolean;
  showCampaigns?: boolean;
  onClose: () => void;
  onOpenContent: (item: ScheduleListItem, canContinue?: () => boolean) => void;
  openedItemId?: string | null;
  onReschedule: (item: ScheduleListItem) => void;
  onDelete: (item: ScheduleListItem) => void;
};

export function AgentScheduleModal({
  open,
  timezone = "Europe/Paris",
  suspended = false,
  items,
  mutationState,
  loading = false,
  readOnly = false,
  inspectionOnly = false,
  closeLabel,
  showStats = true,
  showCampaigns = true,
  onClose,
  onOpenContent,
  openedItemId = null,
  onReschedule,
  onDelete,
}: AgentScheduleModalProps) {
  const i18nT = useTranslations("agent");
  const locale = useLocale();
  const backdropRef = useRef<HTMLDivElement | null>(null);
  const rescheduleTriggerRef = useRef<HTMLButtonElement | null>(null);
  const wasSuspendedRef = useRef(false);
  useLayoutEffect(() => {
    const returning = wasSuspendedRef.current && !suspended && open;
    wasSuspendedRef.current = suspended;
    if (!open) rescheduleTriggerRef.current = null;
    if (!returning) return;
    const target = rescheduleTriggerRef.current?.isConnected
      ? rescheduleTriggerRef.current
      : backdropRef.current?.querySelector<HTMLButtonElement>("button");
    target?.focus({ preventScroll: true });
  }, [open, suspended]);
  const [activeFilters, setActiveFilters] = useState(DEFAULT_SCHEDULE_FILTERS);
  const [filtersOpen, setFiltersOpen] = useState(false);
  const [disclosures, setDisclosures] = useState<Record<string, { actions?: boolean; channels?: boolean }>>({});
  const [nowTimestamp, setNowTimestamp] = useState(() => Date.now());
  const [activeDayCarouselIndexes, setActiveDayCarouselIndexes] = useState<
    Record<string, number>
  >({});
  const eligibleItems = useMemo(
    () => items.filter((item) => {
      const category = scheduleFilterKey(item);
      return (showStats || category !== "stats") &&
        (showCampaigns || category !== "campaigns");
    }),
    [items, showCampaigns, showStats]
  );
  const initialMonth = useMemo(() => {
    const currentParis = publicationCalendarParts(new Date(), timezone);
    const now = currentParis
      ? new Date(currentParis.year, currentParis.month - 1, currentParis.day, currentParis.hour, currentParis.minute)
      : new Date();
    const datedItems = eligibleItems
      .map(scheduleItemLocalDate)
      .filter((value): value is Date => Boolean(value))
      .sort((a, b) => a.getTime() - b.getTime());
    const firstUpcoming = datedItems.find(
      (date) => date.getTime() >= now.getTime() - 86_400_000
    );
    const anchor = firstUpcoming || now;
    return new Date(anchor.getFullYear(), anchor.getMonth(), 1);
  }, [eligibleItems, timezone]);
  const [visibleMonth, setVisibleMonth] = useState(initialMonth);
  const wasOpenRef = useRef(false);
  const visibleMonthItems = useMemo(() => {
    const year = visibleMonth.getFullYear();
    const month = visibleMonth.getMonth();
    const historyStart = publicationCalendarParts(agentPublicationHistoryWindow(new Date(nowTimestamp)).from, timezone);
    const historyStartMonth = historyStart ? historyStart.year * 12 + historyStart.month - 1 : -Infinity;
    return eligibleItems.filter((item) => {
      const date = scheduleItemLocalDate(item);
      return Boolean(
        date &&
          date.getFullYear() * 12 + date.getMonth() >= historyStartMonth &&
          date.getFullYear() === year &&
          date.getMonth() === month
      );
    });
  }, [eligibleItems, nowTimestamp, visibleMonth, timezone]);
  const filterCounts = useMemo(
    () => ({
      publications: groupScheduleItems(
        visibleMonthItems.filter(
          (item) => scheduleFilterKey(item) === "publications"
        )
      ).length,
      stats: groupScheduleItems(
        visibleMonthItems.filter((item) => scheduleFilterKey(item) === "stats")
      ).length,
      campaigns: groupScheduleItems(
        visibleMonthItems.filter(
          (item) => scheduleFilterKey(item) === "campaigns"
        )
      ).length,
    }),
    [visibleMonthItems]
  );
  const filteredItems = useMemo(
    () =>
      visibleMonthItems.filter(
        (item) => (!showStats && !showCampaigns) || activeFilters[scheduleFilterKey(item)]
      ),
    [activeFilters, visibleMonthItems, showCampaigns, showStats]
  );
  const groupedItems = useMemo(
    () => groupScheduleItems(filteredItems),
    [filteredItems]
  );

  useEffect(() => {
    const justOpened = open && !wasOpenRef.current;
    wasOpenRef.current = open;
    if (!justOpened) return;
    setNowTimestamp(Date.now());
    setVisibleMonth(initialMonth);
    setActiveDayCarouselIndexes({});
    setFiltersOpen(false);
  }, [initialMonth, open]);

  const calendarModel = useMemo(() => {
    const groupsByDay = new Map<string, ScheduleCalendarGroup[]>();
    groupedItems.forEach((group) => {
      const list = groupsByDay.get(group.dayKey) || [];
      list.push(group);
      groupsByDay.set(group.dayKey, list);
    });
    groupsByDay.forEach((list) =>
      list.sort((a, b) => a.primary.time.localeCompare(b.primary.time))
    );
    const days = Array.from(groupsByDay.entries())
      .map(([dayKey, groups]) => {
        const primary = groups[0]?.primary;
        if (!primary) return null;
        const date = scheduleItemLocalDate(primary);
        return date ? { dayKey, date, groups } : null;
      })
      .filter(
        (
          day
        ): day is {
          dayKey: string;
          date: Date;
          groups: ScheduleCalendarGroup[];
        } => Boolean(day)
      )
      .sort((a, b) => a.date.getTime() - b.date.getTime());
    return {
      days,
      slots: [
        ...days,
        ...Array.from({ length: Math.max(0, 16 - days.length) }, () => null),
      ],
    };
  }, [groupedItems]);

  const monthLabel = new Intl.DateTimeFormat(locale, {
    month: "long",
    year: "numeric",
  }).format(visibleMonth);
  const hasCalendarOverflow = calendarModel.days.length > 16;
  const currentParis = publicationCalendarParts(new Date(), timezone);
  const todayKey = scheduleDayKey(currentParis
    ? new Date(currentParis.year, currentParis.month - 1, currentParis.day)
    : new Date());

  const scheduleFilters: Array<{
    key: ScheduleFilterKey;
    label: string;
  }> = [
    { key: "publications", label: i18nT("planning_filter_publications") },
    ...(showStats
      ? [{ key: "stats" as const, label: i18nT("planning_filter_stats") }]
      : []),
    ...(showCampaigns
      ? [{ key: "campaigns" as const, label: i18nT("planning_filter_campaigns") }]
      : []),
  ];

  const moveMonth = (offset: number) => {
    setVisibleMonth(
      (current) =>
        new Date(current.getFullYear(), current.getMonth() + offset, 1)
    );
    setActiveDayCarouselIndexes({});
  };
  const moveDayCarousel = (dayKey: string, offset: -1 | 1) => {
    const day = calendarModel.days.find(item => item.dayKey === dayKey);
    if (!day || day.groups.length < 2) return;
    setActiveDayCarouselIndexes(current => {
      const index = Math.min(Math.max(current[dayKey] ?? 0, 0), day.groups.length - 1);
      return { ...current, [dayKey]: (index + offset + day.groups.length) % day.groups.length };
    });
  };
  const monthKey = `${visibleMonth.getFullYear()}-${String(visibleMonth.getMonth() + 1).padStart(2, "0")}`;
  const daySnapshot = Object.fromEntries(calendarModel.days.map(day => [day.dayKey, {
    index: Math.min(Math.max(activeDayCarouselIndexes[day.dayKey] ?? 0, 0), Math.max(0, day.groups.length - 1)),
    groups: day.groups.map(group => group.primary.id),
  }]));
  const calendarSnapshot = { open, month: monthKey, days: daySnapshot };
  const visibleManualGroups = calendarModel.days.flatMap(day => {
    const index = daySnapshot[day.dayKey]?.index ?? 0, group = day.groups[index];
    return group?.primary.source === "manual" && group.primary.scheduledActionId ? [group] : [];
  });
  const itemSnapshot = { openedItemId, disclosures, open, month: monthKey };
  useInrAssistantLocalInterface("planning_item", itemSnapshot, { select: {
    invoke(value, stillCurrent) {
      const input = parseInrAssistantPlanningItemSelection(value), group = input && visibleManualGroups.find(group => group.primary.scheduledActionId === input.id);
      if (!open || !input || !group || !stillCurrent()) throw new Error("Planning item is not currently visible");
      if (input.action === "open_content") {
        if (inspectionOnly || readOnly) throw new Error("Planning item is read-only");
        onOpenContent(group.primary, stillCurrent);
      } else {
        if (input.action === "actions" && inspectionOnly || input.action === "channels" && group.channelLabels.length < 2) throw new Error("Planning disclosure is not available");
        setDisclosures(previous => ({ ...previous, [input.id]: { ...previous[input.id], [input.action]: input.open === true } }));
      }
    },
    matches(snapshot, value) {
      const input = parseInrAssistantPlanningItemSelection(value), state = snapshot as typeof itemSnapshot;
      return !!input && (input.action === "open_content" ? !state.open && state.openedItemId === input.id : state.open && state.month === monthKey && (state.disclosures[input.id]?.[input.action] ?? false) === input.open);
    },
  } }, !loading && (open && visibleManualGroups.length > 0 || !!openedItemId), !open || suspended || mutationState === "saving");
  const expectedMonth = (direction: -1 | 1) => {
    const date = new Date(visibleMonth.getFullYear(), visibleMonth.getMonth() + direction, 1);
    return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}`;
  };
  useInrAssistantLocalInterface("planning_calendar", calendarSnapshot, {
    previous: { invoke: () => moveMonth(-1), matches: snapshot => (snapshot as { month?: unknown } | undefined)?.month === expectedMonth(-1) },
    next: { invoke: () => moveMonth(1), matches: snapshot => (snapshot as { month?: unknown } | undefined)?.month === expectedMonth(1) },
    close: { invoke: onClose, matches: snapshot => (snapshot as { open?: unknown } | undefined)?.open === false, allowUnmount: true },
  }, open && !loading && !suspended, mutationState === "saving");
  useInrAssistantLocalInterface("planning_day", calendarSnapshot, {
    select: {
      invoke(value) {
        const selected = parseInrAssistantPlanningDaySelection(value);
        if (!selected || !daySnapshot[selected.day] || daySnapshot[selected.day].groups.length < 2) throw new Error("Unavailable planning day");
        moveDayCarousel(selected.day, selected.direction);
      },
      matches(snapshot, value) {
        const selected = parseInrAssistantPlanningDaySelection(value);
        if (!selected || !snapshot || typeof snapshot !== "object" || !("days" in snapshot) || (snapshot as { month?: unknown }).month !== monthKey) return false;
        const previous = daySnapshot[selected.day], current = (snapshot as { days: typeof daySnapshot }).days[selected.day];
        return Boolean(previous && current && previous.groups.length > 1 && JSON.stringify(current.groups) === JSON.stringify(previous.groups)
          && current.index === (previous.index + selected.direction + previous.groups.length) % previous.groups.length);
      },
    },
  }, open && !loading && !suspended && calendarModel.days.some(day => day.groups.length > 1), mutationState === "saving");
  useInrAssistantLocalInterface("planning_filters", { filtersOpen, activeFilters }, {
    open: { invoke: () => setFiltersOpen(true), matches: snapshot => (snapshot as { filtersOpen?: unknown } | undefined)?.filtersOpen === true },
    close: { invoke: () => setFiltersOpen(false), matches: snapshot => (snapshot as { filtersOpen?: unknown } | undefined)?.filtersOpen === false },
    select: {
      invoke(value) {
        const selected = parseInrAssistantPlanningFilterSelection(value);
        if (!selected || !filtersOpen || !scheduleFilters.some(filter => filter.key === selected.filter)) throw new Error("Unavailable planning filter");
        setActiveFilters(current => ({ ...current, [selected.filter]: selected.enabled }));
      },
      matches(snapshot, value) {
        const selected = parseInrAssistantPlanningFilterSelection(value);
        return Boolean(selected && (snapshot as { activeFilters?: Record<string, boolean> } | undefined)?.activeFilters?.[selected.filter] === selected.enabled);
      },
    },
  }, open && !loading && !suspended && scheduleFilters.length > 1, mutationState === "saving");

  if (!open) return null;
  return (
    <div data-inrcy-tool-overlay ref={backdropRef} className={styles.modalBackdrop} role="presentation" inert={suspended || undefined} aria-hidden={suspended || undefined} onClick={() => { if (!suspended) onClose(); }}>
      <section data-inrcy-tool-dialog
        className={`${styles.settingsModal} ${styles.scheduleModal}`}
        role="dialog"
        aria-modal="true"
        aria-label={i18nT("actions_programmees_77ae2684")}
        onClick={(event) => event.stopPropagation()}
      >
        <div className={styles.scheduleModalHeader}>
          <div className={styles.scheduleModalTitle}>
            <h2>{i18nT("actions_programmees_77ae2684")}</h2>
          </div>
          <div className={styles.scheduleHeaderPeriodControls}>
            <div className={styles.scheduleMonthNavigation}>
              <button
                type="button"
                onClick={() => moveMonth(-1)}
                aria-label={i18nT("mois_precedent")}
              >
                ‹
              </button>
              <strong>{monthLabel}</strong>
              <button
                type="button"
                onClick={() => moveMonth(1)}
                aria-label={i18nT("mois_suivant")}
              >
                ›
              </button>
            </div>
          </div>
          <div className={styles.scheduleModalHeaderActions}>
            <div
              className={styles.scheduleSummaryPill}
              aria-label={`${groupedItems.length} ${i18nT("planning_month_actions")}`}
            >
              <strong>{groupedItems.length}</strong>
              <span>{i18nT("planning_month_actions")}</span>
            </div>
            {scheduleFilters.length > 1 ? <div className={styles.scheduleFilterPopover}>
              <button
                type="button"
                className={styles.scheduleFilterMenuButton}
                onClick={() => setFiltersOpen((current) => !current)}
                aria-expanded={filtersOpen}
                aria-controls="inr-agent-schedule-filters"
                data-open={filtersOpen}
              >
                {i18nT("filtres_2a8e76e0")}
              </button>
              {filtersOpen ? (
                <div
                  id="inr-agent-schedule-filters"
                  className={styles.scheduleFilters}
                  role="group"
                  aria-label={i18nT("planning_filter_label")}
                >
                  {scheduleFilters.map((filter) => (
                    <label
                      key={filter.key}
                      className={styles.scheduleFilter}
                      data-filter={filter.key}
                      data-active={activeFilters[filter.key]}
                    >
                      <input
                        type="checkbox"
                        checked={activeFilters[filter.key]}
                        onChange={(event) => {
                          const checked = event.currentTarget.checked;
                          setActiveFilters((current) => ({
                            ...current,
                            [filter.key]: checked,
                          }));
                        }}
                      />
                      <span
                        className={styles.scheduleFilterCheck}
                        aria-hidden="true"
                      >
                        {activeFilters[filter.key] ? "✓" : ""}
                      </span>
                      <span
                        className={styles.scheduleFilterDot}
                        aria-hidden="true"
                      />
                      <strong>{filter.label}</strong>
                      <small>{filterCounts[filter.key]}</small>
                    </label>
                  ))}
                </div>
              ) : null}
            </div> : null}
            <button
              type="button"
              className={styles.scheduleCloseButton}
              onClick={onClose}
            >
              {closeLabel || i18nT("fermer_5ab4ec64")}
            </button>
          </div>
        </div>

        <section className={styles.scheduleSection}>
          {eligibleItems.length > 0 ? (
            <div className={styles.scheduleCalendarShell}>
              <div
                className={styles.scheduleCalendarViewport}
                data-overflow={hasCalendarOverflow}
              >
                {groupedItems.length > 0 ? (
                  <div
                    className={styles.scheduleCalendar}
                    role="list"
                    aria-label={i18nT("planning_0005027d")}
                    data-overflow={hasCalendarOverflow}
                  >
                    {calendarModel.slots.map((day, slotIndex) => {
                      if (!day) {
                        return (
                          <div
                            key={`schedule-empty-slot-${slotIndex}`}
                            className={styles.scheduleDayEmpty}
                            aria-hidden="true"
                          />
                        );
                      }
                      const { dayKey, date, groups: dayGroups } = day;
                      const activeDayCarouselIndex = Math.min(
                        Math.max(activeDayCarouselIndexes[dayKey] ?? 0, 0),
                        Math.max(dayGroups.length - 1, 0)
                      );
                      const activeDayItem =
                        dayGroups[activeDayCarouselIndex]?.primary ||
                        dayGroups[0]?.primary;
                      const hasDayCarousel = dayGroups.length > 1;
                      return (
                        <div
                          key={dayKey}
                          className={styles.scheduleDayCell}
                          data-today={dayKey === todayKey}
                          data-has-actions="true"
                          role="listitem"
                        >
                          <div className={styles.scheduleDayHeader}>
                            <span
                              className={styles.scheduleDayOrigin}
                              data-origin={
                                activeDayItem?.source === "manual"
                                  ? "manual"
                                  : "agent"
                              }
                              role="img"
                              aria-label={activeDayItem?.originLabel}
                              title={activeDayItem?.originLabel}
                            >
                              {activeDayItem?.source === "manual" ? (
                                <svg viewBox="0 0 24 24" aria-hidden="true">
                                  <circle cx="12" cy="12" r="8" />
                                  <path d="M12 7v5l3 2" />
                                </svg>
                              ) : null}
                            </span>
                            <strong className={styles.scheduleDayDate}>
                              {new Intl.DateTimeFormat(locale, {
                                weekday: "long",
                                day: "numeric",
                              }).format(date)}
                            </strong>
                            <div
                              className={styles.scheduleDayCarouselControls}
                              data-navigable={hasDayCarousel}
                              role="group"
                              aria-label={i18nT("planning_day_carousel")}
                            >
                              <button
                                type="button"
                                onClick={() => moveDayCarousel(dayKey, -1)}
                                disabled={!hasDayCarousel}
                                aria-label={i18nT("planning_previous_action")}
                              >
                                ‹
                              </button>
                              <small aria-live="polite">
                                {activeDayCarouselIndex + 1}/{dayGroups.length}
                              </small>
                              <button
                                type="button"
                                onClick={() => moveDayCarousel(dayKey, 1)}
                                disabled={!hasDayCarousel}
                                aria-label={i18nT("planning_next_action")}
                              >
                                ›
                              </button>
                            </div>
                          </div>
                          <div className={styles.scheduleDayActions}>
                            {dayGroups
                              .slice(
                                activeDayCarouselIndex,
                                activeDayCarouselIndex + 1
                              )
                              .map((group) => {
                              const item = group.primary;
                              const channelLabels =
                                group.channelLabels.length > 0
                                  ? group.channelLabels
                                  : [item.channelLabel || "—"];
                              const channels = channelLabels.join(" · ");
                              const category = scheduleFilterKey(item);
                              const cardTypeLabel =
                                category === "stats"
                                  ? `${i18nT("bilan_a80c4623")} ${i18nT("stats_be763e9a")}`
                                  : item.typeLabel;
                              const mediaLabel =
                                item.mediaKind === "mixed"
                                  ? `${i18nT("media_image")} + ${i18nT("media_video")}`
                                  : item.mediaKind === "video"
                                    ? i18nT("media_video")
                                    : item.mediaKind === "image"
                                      ? i18nT("media_image")
                                      : "";
                              const approvalState = scheduleApprovalState(item);
                              const approvalLabelKey =
                                approvalState === "approved"
                                  ? "planning_status_approved"
                                  : approvalState === "refused"
                                    ? "planning_status_refused"
                                    : "planning_status_pending";
                              const renderCalendarActions = () => inspectionOnly || item.source === "history" ? null : (
                                <>
                                  <button
                                    type="button"
                                    className={styles.scheduleIconButton}
                                    data-schedule-action="edit"
                                    onClick={() => onOpenContent(item)}
                                    disabled={
                                      mutationState === "saving" ||
                                      (item.source === "editorial" &&
                                        !item.contentReady)
                                    }
                                    aria-label={
                                      item.source === "editorial" &&
                                      !item.contentReady
                                        ? i18nT(
                                            "preparation_en_cours_28379fdb"
                                          )
                                        : i18nT("edit_content")
                                    }
                                    title={
                                      item.source === "editorial" &&
                                      !item.contentReady
                                        ? i18nT(
                                            "preparation_en_cours_28379fdb"
                                          )
                                        : i18nT("edit_content")
                                    }
                                  >
                                    <svg viewBox="0 0 24 24" aria-hidden="true">
                                      <path d="M4 20h4.2L19 9.2 14.8 5 4 15.8V20Z" />
                                      <path d="m13.8 6 4.2 4.2" />
                                    </svg>
                                    <span
                                      className={styles.scheduleIconButtonLabel}
                                    >
                                      {i18nT("edit_content")}
                                    </span>
                                  </button>
                                  <button
                                    type="button"
                                    className={styles.scheduleIconButton}
                                    data-schedule-action="reschedule"
                                    onClick={event => { rescheduleTriggerRef.current = event.currentTarget; onReschedule(item); }}
                                    disabled={
                                      !item.editable ||
                                      mutationState === "saving"
                                    }
                                    aria-label={i18nT(
                                      "modifier_la_programmation_2bdd7cdc"
                                    )}
                                    title={i18nT(
                                      "modifier_la_programmation_2bdd7cdc"
                                    )}
                                  >
                                    <svg viewBox="0 0 24 24" aria-hidden="true">
                                      <circle cx="12" cy="12" r="8" />
                                      <path d="M12 8v5l3 2" />
                                    </svg>
                                    <span
                                      className={styles.scheduleIconButtonLabel}
                                    >
                                      {i18nT(
                                        "modifier_la_programmation_2bdd7cdc"
                                      )}
                                    </span>
                                  </button>
                                  {!readOnly ? (
                                    <button
                                      type="button"
                                      className={`${styles.scheduleIconButton} ${styles.scheduleIconDanger}`}
                                      data-schedule-action="delete"
                                      onClick={() => onDelete(item)}
                                      disabled={mutationState === "saving"}
                                      aria-label={i18nT("supprimer_1acfc1c7")}
                                      title={i18nT("supprimer_1acfc1c7")}
                                    >
                                      <svg
                                        viewBox="0 0 24 24"
                                        aria-hidden="true"
                                      >
                                        <path d="M5 7h14" />
                                        <path d="M9 7V4h6v3" />
                                        <path d="m7 7 1 13h8l1-13" />
                                        <path d="M10 11v5M14 11v5" />
                                      </svg>
                                      <span
                                        className={
                                          styles.scheduleIconButtonLabel
                                        }
                                      >
                                        {i18nT("supprimer_1acfc1c7")}
                                      </span>
                                    </button>
                                  ) : null}
                                </>
                              );
                              return (
                                <article
                                  key={group.key}
                                  className={styles.scheduleCalendarCard}
                                  data-status={item.statusKey}
                                  data-category={category}
                                  data-approval={approvalState}
                                >
                                  <div
                                    className={
                                      styles.scheduleCalendarCardTopline
                                    }
                                  >
                                    <time>{item.time}</time>
                                    <span
                                      className={
                                        styles.scheduleCalendarCardType
                                      }
                                    >
                                      {cardTypeLabel}
                                    </span>
                                    <div
                                      className={
                                        styles.scheduleCalendarCardControls
                                      }
                                    >
                                      <span
                                        className={
                                          styles.scheduleCalendarCardDesktopActions
                                        }
                                      >
                                        {renderCalendarActions()}
                                      </span>
                                      {item.source !== "history" || item.approvalState ? (
                                        <span
                                          className={styles.scheduleApprovalIndicator}
                                          data-state={approvalState}
                                          role="img"
                                          aria-label={i18nT(approvalLabelKey)}
                                          title={i18nT(approvalLabelKey)}
                                        />
                                      ) : null}
                                    </div>
                                  </div>
                                  <strong
                                    className={styles.scheduleCalendarCardTheme}
                                    title={item.themeLabel || item.action}
                                  >
                                    {item.themeLabel || item.action}
                                  </strong>
                                  {item.contentTitle ? (
                                    <p
                                      className={styles.scheduleCalendarCardTitle}
                                      title={item.contentTitle}
                                    >
                                      {item.contentTitle}
                                    </p>
                                  ) : null}
                                  <div
                                    className={styles.scheduleCalendarCardMeta}
                                  >
                                    <div
                                      className={
                                        styles.scheduleCalendarMetaBadges
                                      }
                                    >
                                      {channelLabels.length > 1 ? (
                                        <details
                                          open={disclosures[item.scheduledActionId || item.id]?.channels ?? false}
                                          onToggle={event => { const expanded = event.currentTarget.open; setDisclosures(previous => ({ ...previous, [item.scheduledActionId || item.id]: { ...previous[item.scheduledActionId || item.id], channels: expanded } })); }}
                                          className={
                                            styles.scheduleCalendarChannels
                                          }
                                        >
                                          <summary title={channels}>
                                            <span>
                                              {channelLabels.length}{" "}
                                              {i18nT(
                                                "canaux_27cb4473"
                                              ).toLocaleLowerCase(locale)}
                                            </span>
                                            <span aria-hidden="true">⌄</span>
                                          </summary>
                                          <div>
                                            {channelLabels.map((label) => (
                                              <span key={label}>{label}</span>
                                            ))}
                                          </div>
                                        </details>
                                      ) : (
                                        <small title={channels}>{channels}</small>
                                      )}
                                      {mediaLabel ? (
                                        <span
                                          className={
                                            styles.scheduleCalendarMediaBadge
                                          }
                                          data-media={item.mediaKind}
                                        >
                                          {mediaLabel}
                                        </span>
                                      ) : null}
                                      <span className={styles.scheduleCalendarOriginBadge}>{item.originLabel}</span>
                                    </div>
                                    {item.source === "history" ? (
                                      <strong className={styles.scheduleHistoryStatus} data-status={item.statusKey}>
                                        {item.status}
                                      </strong>
                                    ) : null}
                                  </div>
                                  {group.planningWarnings.length > 0 ? (
                                    <div className={styles.schedulePlanningWarnings}>
                                      <strong>{i18nT("a_verifier_8f5f7255")}</strong>
                                      <ul>
                                        {group.planningWarnings.map(warning => <li key={warning}>{warning}</li>)}
                                      </ul>
                                    </div>
                                  ) : null}
                                  {inspectionOnly || item.source === "history" ? null : <details
                                    open={disclosures[item.scheduledActionId || item.id]?.actions ?? false}
                                    onToggle={event => { const expanded = event.currentTarget.open; setDisclosures(previous => ({ ...previous, [item.scheduledActionId || item.id]: { ...previous[item.scheduledActionId || item.id], actions: expanded } })); }}
                                    onKeyDown={event => {
                                      if (event.key !== "Escape") return;
                                      event.preventDefault();
                                      event.stopPropagation();
                                      setDisclosures(previous => ({ ...previous, [item.scheduledActionId || item.id]: { ...previous[item.scheduledActionId || item.id], actions: false } }));
                                      event.currentTarget.querySelector("summary")?.focus();
                                    }}
                                    className={styles.scheduleCalendarCardMobileActions}
                                  >
                                    <summary><span>{i18nT("planning_actions_menu")}</span></summary>
                                    <div role="group" aria-label={i18nT("planning_actions_menu")}>
                                      {renderCalendarActions()}
                                    </div>
                                  </details>}
                                </article>
                              );
                              })}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                ) : (
                  <p className={styles.scheduleFilteredEmpty}>
                    {i18nT("planning_filter_empty")}
                  </p>
                )}
              </div>
            </div>
          ) : (
            <p className={styles.scheduleEmpty}>
              {loading
                ? i18nT("synchronisation_60a2d2da")
                : i18nT("aucune_action_programmee_a_venir_a0bce831")}
            </p>
          )}
        </section>
      </section>
    </div>
  );
}

type ValidationChoiceModalProps = {
  open: boolean;
  selectedPreparedAction: AgentPreparedAction | null;
  scheduledEditSession: ScheduledActionEditSession | null;
  mutationState: "idle" | "saving";
  onClose: () => void;
  onRunNow: () => void;
  onSchedule: () => void;
};

export function ValidationChoiceModal({
  open,
  selectedPreparedAction,
  scheduledEditSession,
  mutationState,
  onClose,
  onRunNow,
  onSchedule,
}: ValidationChoiceModalProps) {
  const i18nT = useTranslations("agent");
  if (!open || !selectedPreparedAction) return null;
  return (
    <div
      className={styles.modalBackdrop}
      role="presentation"
      onClick={() => mutationState !== "saving" && onClose()}
    >
      <section
        className={`${styles.settingsModal} ${styles.validationChoiceModal}`}
        role="dialog"
        aria-modal="true"
        aria-label={i18nT("valider_l_action_inr_agent_be980832")}
        onClick={(event) => event.stopPropagation()}
      >
        <button
          type="button"
          className={styles.modalClose}
          onClick={onClose}
          disabled={mutationState === "saving"}
          aria-label={i18nT("fermer_5ab4ec64")}
        >
          ×
        </button>
        <p className={styles.modalEyebrow}>{i18nT("validation_dd74d182")}</p>
        <h2>
          {scheduledEditSession
            ? i18nT("que_faire_de_cette_action_programmee_6ed6ff22")
            : selectedPreparedAction.automationKey === "publish"
            ? i18nT("publier_cette_action_333559e3")
            : i18nT("envoyer_cette_campagne_fe09ca14")}
        </h2>
        <p className={styles.modalHint}>
          {scheduledEditSession
            ? i18nT("vous_pouvez_lancer_maintenant_ce_contenu_8c5a8a4d")
            : i18nT("l_action_est_prete_vous_pouvez_91507571")}
        </p>
        <div className={styles.validationChoiceGrid}>
          <button
            type="button"
            className={styles.validationChoiceCard}
            onClick={onRunNow}
            disabled={mutationState === "saving"}
          >
            <span aria-hidden>⚡</span>
            <strong>
              {scheduledEditSession
                ? i18nT("lancer_maintenant_7bd5005e")
                : selectedPreparedAction.automationKey === "publish"
                ? i18nT("publier_maintenant_b99ae0df")
                : i18nT("envoyer_maintenant_54fbd09c")}
            </strong>
            <small>
              {scheduledEditSession
                ? i18nT("inr_agent_execute_l_action_immediatement_eae4b203")
                : i18nT("inr_agent_execute_l_action_immediatement_9dc25e33")}
            </small>
          </button>
          <button
            type="button"
            className={styles.validationChoiceCard}
            onClick={onSchedule}
            disabled={mutationState === "saving"}
          >
            <span aria-hidden>🕒</span>
            <strong>
              {scheduledEditSession
                ? i18nT("programmer_f704a30b")
                : selectedPreparedAction.automationKey === "publish"
                ? i18nT("programmer_la_publication_a364ade3")
                : i18nT("programmer_l_envoi_1c7213bd")}
            </strong>
            <small>
              {i18nT("les_informations_actuelles_sont_preremplies_c8604211")}
            </small>
          </button>
        </div>
      </section>
    </div>
  );
}
