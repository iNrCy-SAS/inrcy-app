import "server-only";
import { NextResponse } from "next/server";
import { hasAccountAccountingAccess } from "@/lib/accountingAccess";
import { getActiveSubscriptionAccountIds } from "@/lib/accountSubscriptionAccess";
import { canAccountUseStorageReference } from "@/lib/storageDeliveryPolicy";
import { parseMailAttachmentRefs, type MailAttachmentRef } from "@/lib/mailAttachmentRefs";

type MailMetadata = {
  type?: unknown;
  folder?: unknown;
  sourceDocSaveId?: unknown;
  sourceDocType?: unknown;
  sourceDocNumber?: unknown;
  fileRole?: unknown;
  attachments?: readonly MailAttachmentRef[];
};

export function commercialMailMetadata(row: Record<string, unknown>): MailMetadata {
  return {
    type: row.type, folder: row.folder, sourceDocSaveId: row.source_doc_save_id,
    sourceDocType: row.source_doc_type, sourceDocNumber: row.source_doc_number,
    attachments: parseMailAttachmentRefs(row.attachments),
  };
}

/** Match iNrCy's document metadata only. Ordinary email and user PDFs remain available. */
export function isCommercialMail({ type, folder, sourceDocSaveId, sourceDocType, sourceDocNumber, fileRole, attachments }: MailMetadata) {
  return [type, folder, sourceDocType, fileRole].some(value =>
    /^(?:devis|factures?|invoice_pdf|quote_pdf)$/i.test(String(value ?? "").trim())
  ) || Boolean(String(sourceDocSaveId ?? "").trim() || String(sourceDocNumber ?? "").trim())
    || Boolean(attachments?.some(({ bucket, path }) =>
      bucket === "inrbox_attachments" && /^\/*[^/]+\/(?:devis|factures?)\//i.test(path)
    ));
}

export async function hasActiveCommercialAccess(activeUserId: string) {
  return await hasAccountAccountingAccess(activeUserId) && (await getActiveSubscriptionAccountIds([activeUserId])).has(activeUserId);
}

export async function canUseCommercialMail(activeUserId: string, metadata: MailMetadata) {
  if (metadata.attachments?.some(({ bucket, path }) =>
    bucket === "inrbox_attachments" && !canAccountUseStorageReference(bucket, path, activeUserId)
  )) return false;
  return !isCommercialMail(metadata) || await hasActiveCommercialAccess(activeUserId);
}

export async function commercialMailDenied(activeUserId: string, metadata: MailMetadata) {
  if (await canUseCommercialMail(activeUserId, metadata)) return null;
  return NextResponse.json({ error: "Accès aux devis et factures requis.", code: "accounting_access_required" }, { status: 403 });
}
