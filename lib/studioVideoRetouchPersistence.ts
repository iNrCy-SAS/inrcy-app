import type { BoosterVideoTransformedVariant } from "./boosterVideoTransforms.ts";

export type StudioVideoRetouchCopyScope = {
  actorUserId: string;
  accountId: string;
  /** File identity or the original owned media/path, never a generated URL. */
  sourceIdentity: object | string;
  sourceName: string;
  sourceMediaId?: string | null;
  channel: string;
  format: string;
  adaptationMode: string;
  isCurrent: () => boolean;
};
type CopyAttempt = {
  scope: Omit<StudioVideoRetouchCopyScope, "isCurrent">;
  variant: BoosterVideoTransformedVariant;
  originalMediaId: string | null;
  mediaId?: string;
};
type SourceUploadAttempt = {
  actorUserId: string; accountId: string; sourceIdentity: object | string; sourceName: string;
  item?: Record<string, unknown>;
};
/** Local to one mounted Studio. No global, cross-account or browser storage. */
export type StudioVideoRetouchRecoveryState = { attempts: CopyAttempt[]; sourceUploads?: SourceUploadAttempt[]; busy?: boolean };
const MAX_COPY_RECEIPTS = 32;
type RecoveryOptions = StudioVideoRetouchCopyScope & { recovery: StudioVideoRetouchRecoveryState };
type CopyOptions = RecoveryOptions & { variants: BoosterVideoTransformedVariant[]; originalMediaId?: string };
type UploadOptions = {
  accountId: string;
  title: string; source: string; width: number | null; height: number | null;
  durationSeconds: number | null; tags: string[]; metadata: Record<string, unknown>;
};
type Ports = {
  fetch: typeof fetch;
  upload: (file: File, options: UploadOptions) => Promise<Record<string, unknown>>;
};

async function boundedRead<T>(milliseconds: number, operation: (signal: AbortSignal) => Promise<T>): Promise<T> {
  const controller = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([operation(controller.signal), new Promise<never>((_, reject) => {
      timer = setTimeout(() => { controller.abort(); reject(new Error("La lecture du média a dépassé le délai prévu. Aucun nouvel import n’a été relancé.")); }, milliseconds);
    })]);
  } finally { clearTimeout(timer); }
}

function assertScope(options: RecoveryOptions) {
  if (!options.isCurrent()) throw new Error("La vidéo ou le compte a changé. La suite de l’enregistrement a été arrêtée.");
  if (!options.actorUserId || !options.accountId || !options.sourceIdentity) throw new Error("Le compte et la vidéo doivent être identifiés avant l’enregistrement.");
}

function matchingAttempt(options: RecoveryOptions) {
  return options.recovery.attempts.find(({ scope }) => scope.actorUserId === options.actorUserId
    && scope.accountId === options.accountId && scope.sourceIdentity === options.sourceIdentity
    && scope.sourceMediaId === options.sourceMediaId && scope.sourceName === options.sourceName
    && scope.channel === options.channel && scope.format === options.format && scope.adaptationMode === options.adaptationMode);
}

async function verifyCopy(options: RecoveryOptions, ports: Pick<Ports, "fetch">, attempt: CopyAttempt) {
  assertScope(options);
  const id = attempt.mediaId;
  // An interrupted upload may already have committed. Never create another copy
  // merely because its acknowledgement was lost.
  if (!id) throw new Error("L’import de cette retouche n’a pas été confirmé. Vérifiez la médiathèque avant de créer une autre copie.");
  const { verifiedResponse, payload } = await boundedRead(15_000, async signal => {
    const verifiedResponse = await ports.fetch(`/api/media-library/items?id=${encodeURIComponent(id)}`, { cache: "no-store", signal });
    const payload = await verifiedResponse.json().catch(() => null);
    return { verifiedResponse, payload };
  });
  assertScope(options);
  const saved = payload?.items?.find((value: Record<string, unknown>) => value.id === id);
  const metadata = saved?.media_metadata;
  if (!verifiedResponse.ok || !saved || saved.user_id !== options.accountId || saved.media_type !== "video" || saved.is_active === false
    || Number(saved.size_bytes) !== attempt.variant.size || metadata?.studio_action !== "retouch_video"
    || metadata?.source_media_id !== attempt.originalMediaId || metadata?.source_name !== options.sourceName
    || metadata?.channel !== options.channel || metadata?.format !== options.format || metadata?.adaptation_mode !== options.adaptationMode
    || metadata?.transformation_signature !== attempt.variant.signature) throw new Error("La copie a été transmise, mais sa présence exacte dans Mes médias n’a pas pu être vérifiée.");
  return saved as Record<string, unknown> & { id: string };
}

/** Resume confirmation before preparing or uploading the source again. */
export async function recoverStudioVideoRetouch(options: RecoveryOptions, ports: Pick<Ports, "fetch">) {
  assertScope(options);
  if (options.recovery.busy) throw new Error("L’enregistrement de cette retouche est déjà en cours.");
  const attempt = matchingAttempt(options);
  return attempt ? verifyCopy(options, ports, attempt) : null;
}

/** Local files need an owned source before transformation. Preserve that ACK
 * too, so a failed copy confirmation never imports the original file again. */
export async function prepareStudioVideoRetouchSource(options: RecoveryOptions, upload: () => Promise<Record<string, unknown>>) {
  assertScope(options);
  const uploads = options.recovery.sourceUploads ||= [];
  const previous = uploads.find(value => value.actorUserId === options.actorUserId && value.accountId === options.accountId
    && value.sourceIdentity === options.sourceIdentity && value.sourceName === options.sourceName);
  if (previous) {
    if (!previous.item) throw new Error("L’import de cette vidéo source n’a pas été confirmé. Vérifiez la médiathèque avant de créer une autre copie.");
    return previous.item;
  }
  if (uploads.length >= MAX_COPY_RECEIPTS) throw new Error("Terminez la vérification des copies de cette session avant un nouvel enregistrement.");
  const attempt: SourceUploadAttempt = { actorUserId: options.actorUserId, accountId: options.accountId,
    sourceIdentity: options.sourceIdentity, sourceName: options.sourceName };
  uploads.push(attempt);
  const item = await upload();
  if (typeof item.id !== "string" || !item.id || !(item.storage_path || item.storagePath)
    || item.user_id !== undefined && item.user_id !== options.accountId) throw new Error("La vidéo source importée n’a pas été identifiée dans Mes médias.");
  attempt.item = { ...item };
  assertScope(options);
  return attempt.item;
}

/** A transformation alone is not a library save. Persist the actual generated
 * bytes as a separate native item, then read that owned item back. Never replace
 * or delete the original, and never announce success from an upload URL alone. */
export async function persistStudioVideoRetouch(options: CopyOptions, ports: Ports) {
  const assertCurrent = () => assertScope(options);
  assertCurrent();
  if (options.recovery.busy) throw new Error("L’enregistrement de cette retouche est déjà en cours.");
  const variant = options.variants.find(value => value.channel === options.channel
    && value.format === options.format && value.adaptationMode === options.adaptationMode
    && value.contentType === "video/mp4" && value.storagePath && value.publicUrl
    && Number.isSafeInteger(value.size) && value.size > 0);
  if (!variant) throw new Error("Aucune variante correspondant au format demandé n’a été produite. L’original est conservé.");
  const previous = matchingAttempt(options);
  if (previous) {
    if (previous.variant.signature !== variant.signature || previous.variant.storagePath !== variant.storagePath
      || previous.variant.size !== variant.size || options.originalMediaId && options.originalMediaId !== previous.originalMediaId) throw new Error("La variante préparée a changé. La copie précédente doit être vérifiée avant tout nouvel import.");
    return verifyCopy(options, ports, previous);
  }
  if (options.recovery.attempts.length >= MAX_COPY_RECEIPTS) throw new Error("Terminez la vérification des copies de cette session avant un nouvel enregistrement.");
  options.recovery.busy = true;
  try {
    const blob = await boundedRead(120_000, async signal => {
      const response = await ports.fetch(variant.publicUrl, { cache: "no-store", signal });
      assertCurrent();
      if (!response.ok) throw new Error("La copie vidéo préparée n’est pas disponible.");
      return response.blob();
    });
    assertCurrent();
    if (blob.size !== variant.size || blob.type.split(";")[0] !== "video/mp4") throw new Error("La copie vidéo reçue ne correspond pas à la variante préparée.");
    const baseName = options.sourceName.replace(/\.[^.]+$/, "").slice(0, 140) || "video-inrstudio";
    const file = new File([blob], `${baseName}-retouche-${options.format}.mp4`, { type: "video/mp4" });
    const scope = {
      actorUserId: options.actorUserId, accountId: options.accountId, sourceIdentity: options.sourceIdentity,
      sourceName: options.sourceName, sourceMediaId: options.sourceMediaId,
      channel: options.channel, format: options.format, adaptationMode: options.adaptationMode,
    };
    const attempt: CopyAttempt = { scope, variant: { ...variant, target: { ...variant.target } }, originalMediaId: options.originalMediaId || options.sourceMediaId || null };
    options.recovery.attempts.push(attempt);
    const item = await ports.upload(file, {
      accountId: options.accountId,
      title: `${baseName} — retouche ${options.format}`, source: "studio_video_retouch",
      width: variant.width || variant.target.width, height: variant.height || variant.target.height,
      durationSeconds: variant.duration, tags: ["inrstudio", "retouche-video"],
      metadata: { studio_action: "retouch_video", source_media_id: attempt.originalMediaId,
        source_name: options.sourceName, channel: options.channel, format: options.format,
        adaptation_mode: options.adaptationMode, transformation_signature: variant.signature },
    });
    const id = item.id;
    if (typeof id !== "string" || !/^[a-f0-9]{8}-[a-f0-9]{4}-[1-5][a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i.test(id) || id === attempt.originalMediaId) throw new Error("La nouvelle copie n’a pas été identifiée dans Mes médias.");
    // Save the receipt even if the scope changed while its upload was finishing.
    // It can only be reused by its original actor/account/source identity.
    attempt.mediaId = id;
    assertCurrent();
    return await verifyCopy(options, ports, attempt);
  } finally { options.recovery.busy = false; }
}
