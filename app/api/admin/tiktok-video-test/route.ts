import { createHash } from "node:crypto";
import { requireAdminApi } from "@/lib/adminSecurity";
import { requireUser } from "@/lib/requireUser";
import { supabaseAdmin } from "@/lib/supabaseAdmin";
import { asRecord } from "@/lib/tsSafe";
import { getOrganicTiktokAccessToken } from "@/lib/tiktokTokenRefresh";
import { buildPrivateVideoUrl } from "@/lib/tiktokPrivateVideoMedia";
import { verifyPrivateVideoUrl } from "@/lib/tiktokPrivateVideoPreflight";
import {
  tiktokDirectPostPrivateVideoLink, fetchTiktokPublishStatus, type TiktokPublishStatus,
} from "@/lib/tiktokPublish";

export const runtime = "nodejs";
export const maxDuration = 90;

const path = "/api/admin/tiktok-video-test";
const origin = "https://app.inrcy.com";
const scope = "tiktok_private_video_test";
const locks = "execution_idempotency_locks";
const settings = {
  privacyLevel: "SELF_ONLY", commercialContent: "self", aiContent: true, musicUsageConfirmed: true,
  allowComments: false, allowDuo: false, allowStitch: false, photoAutoMusic: false,
} as const;

function escapeHtml(text: string) {
  return text.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;").replaceAll('"', "&quot;");
}

function page(body: string, status = 200) {
  return new Response(`<!doctype html><html lang="fr"><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
    <title>iNrCy · Essai privé TikTok</title>
    <style>body{color:#eef5ff;background:#0a1326;font:17px/1.6 system-ui;margin:9vh auto;max-width:40rem;padding:1rem}
    button{display:block;color:white;background:#234dbd;padding:.8rem 1rem;border:0;border-radius:.7rem;font:inherit;cursor:pointer;margin-top:1rem}
    blockquote{margin:1rem 0;padding:1rem;background:#172746;border-radius:.7rem}a{color:#97ceff}</style>
    <main><h1>Essai privé TikTok</h1>${body}</main></html>`, { status, headers: {
      "Content-Type": "text/html; charset=utf-8", "Cache-Control": "private, no-store",
      "Content-Security-Policy": "default-src 'none'; style-src 'unsafe-inline'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'",
      // With no-referrer, Chromium sends Origin: null on our same-origin form POST.
      "Referrer-Policy": "same-origin", "X-Robots-Tag": "noindex, nofollow",
    } });
}
const unavailable = () => page("Aucun essai autorisé pour cet établissement.", 403);

function showTest(id: string, username: string, caption: string, phase: string, status?: TiktokPublishStatus, note = "") {
  const action = phase === "ready" ? `<label><input type="checkbox" required name="confirm" value="yes">
    Je confirme les droits sur la vidéo et j’accepte les <a href="https://www.tiktok.com/legal/page/row/terms-of-service/en" target="_blank" rel="noopener noreferrer">conditions TikTok</a>,
    les <a href="https://www.tiktok.com/community-guidelines/en/" target="_blank" rel="noopener noreferrer">règles communautaires</a> et les
    <a href="https://www.tiktok.com/legal/page/global/music-usage-confirmation/en" target="_blank" rel="noopener noreferrer">règles musicales</a>.</label>
    <button name="action" value="send">Publier une copie privée par lien</button>` :
    phase === "accepted" ? '<button name="action" value="status">Vérifier le statut</button>' :
      "<p>Essai déjà engagé. Aucun nouvel envoi possible.</p>";
  return page(`<p><strong>${escapeHtml(username)}</strong> · Moi uniquement · Ma marque · Créé par IA</p>
    <blockquote>${escapeHtml(caption)}</blockquote>
    <p>Vidéo d’origine · Commentaires, duo et collage désactivés</p>
    <p role="status">${escapeHtml(note)} ${escapeHtml(String(status?.status ?? ""))}
    ${status?.downloadedBytes != null ? " · " + Number(status.downloadedBytes) + " octets téléchargés" : ""}</p>
    <form method="post" action="${path}"><input type="hidden" name="test" value="${escapeHtml(id)}">${action}</form>`);
}

// Provisioned out of band by the operator. Neither an admin session nor a browser
// parameter alone can opt a customer, a source publication or a new file in.
async function handle(request: Request) {
  const admin = await requireAdminApi();
  if (!admin.ok) return admin.response;
  const { activeUserId: userId, authUserId, errorResponse } = await requireUser();
  if (errorResponse) return errorResponse;
  const post = request.method === "POST";
  if (!userId || !authUserId || new URL(request.url).origin !== origin ||
      (post && (request.headers.get("origin") !== origin ||
      request.headers.get("content-type")?.split(";")[0] !== "application/x-www-form-urlencoded"))) return unavailable();

  const { data: lock, error } = await supabaseAdmin.from(locks)
    .select("id,user_id,idempotency_key,metadata,result,expires_at")
    .eq("user_id", userId).eq("scope", scope).eq("status", "running")
    .gt("expires_at", new Date().toISOString()).maybeSingle();
  const meta = asRecord(lock?.metadata);
  const state = asRecord(lock?.result);
  if (error || !lock || lock.user_id !== userId || meta.actorId !== authUserId ||
      !(Date.parse(lock.expires_at) > Date.now()) || typeof meta.username !== "string" ||
      typeof meta.mediaId !== "string" || typeof meta.sha256 !== "string") return unavailable();

  const sourceId = lock.idempotency_key;
  const [event, publication, media] = await Promise.all([
    supabaseAdmin.from("app_events").select("payload").eq("user_id", userId).eq("id", sourceId)
      .eq("module", "booster").eq("type", "publish").maybeSingle(),
    supabaseAdmin.from("publications").select("video_path,video_size,video_duration_seconds,content")
      .eq("user_id", userId).eq("id", sourceId).eq("media_type", "video").maybeSingle(),
    supabaseAdmin.from("pro_media_library").select("storage_path,size_bytes,content_hash_sha256")
      .eq("user_id", userId).eq("id", meta.mediaId).eq("is_active", true).maybeSingle(),
  ]);
  const payload = asRecord(event.data?.payload);
  const original = asRecord(asRecord(payload.results).tiktok);
  const diag = asRecord(original.diagnostics);
  const options = asRecord(diag.publicationSettings);
  const video = media.data;
  const postData = publication.data;
  if (event.error || publication.error || media.error || !video || !postData ||
      video.storage_path !== postData.video_path || video.size_bytes !== postData.video_size ||
      video.content_hash_sha256 !== meta.sha256 || !postData.content ||
      createHash("sha256").update(postData.content).digest("hex") !== meta.captionHash ||
      JSON.stringify(payload.attemptedChannels) !== '["tiktok"]' || original.cancelled ||
      original.username !== meta.username || !String(original.external_id).startsWith("v_pub_file~") ||
      diag.transfer !== "FILE_UPLOAD" || diag.privacyLevel !== "SELF_ONLY" ||
      Object.entries(settings).some(([key, value]) => options[key] !== value)) return unavailable();

  const render = (phase: string, status?: TiktokPublishStatus, note?: string) =>
    showTest(lock.id, String(meta.username), postData.content, phase, status, note);
  if (!post) return render(String(state.phase));
  const form = await request.formData();
  const send = form.get("action") === "send";
  const keys = send ? ["action", "test", "confirm"] : ["action", "test"];
  if ([...form.keys()].length !== keys.length || keys.some(key => form.getAll(key).length !== 1) ||
      form.get("test") !== lock.id || (send
    ? state.phase !== "ready" || form.get("confirm") !== "yes"
    : form.get("action") !== "status" || state.phase !== "accepted" || !state.publishId)) return unavailable();

  const { data: connection, error: connectionError } = await supabaseAdmin.from("integrations")
    .select("id,status,resource_id,access_token_enc,refresh_token_enc,expires_at")
    .eq("user_id", userId).eq("provider", "tiktok").eq("source", "tiktok").eq("product", "tiktok").maybeSingle();
  if (connectionError || !connection || !["connected", "account_connected"].includes(connection.status)) return unavailable();
  const accessToken = await getOrganicTiktokAccessToken({ supabase: supabaseAdmin, userId, snapshot: connection, skewSeconds: 120 });
  if (!accessToken) return unavailable();

  const save = async (expected: string, result: Record<string, unknown>) => {
    const { data, error: writeError } = await supabaseAdmin.from(locks).update({ result })
      .eq("id", lock.id).eq("user_id", userId).eq("scope", scope).eq("status", "running")
      .eq("result->>phase", expected).gt("expires_at", new Date().toISOString()).select("id").maybeSingle();
    if (writeError || data?.id !== lock.id) throw new Error("private_test_claim_failed");
  };

  let publishId = String(state.publishId || "");
  let status: TiktokPublishStatus | null | undefined;
  if (send) {
    const input = { userId, mediaId: meta.mediaId, sizeBytes: Number(video.size_bytes), sha256: meta.sha256 };
    const videoUrl = buildPrivateVideoUrl(input);
    try {
      await verifyPrivateVideoUrl(videoUrl, input);
    } catch (reason) {
      const stage = reason instanceof Error && /^tiktok_private_video_preflight_[a-z_]+$/.test(reason.message)
        ? reason.message : "preflight";
      return page("Lien indisponible. Aucun envoi effectué. " + stage, 422);
    }
    // A race, timeout or lost INIT response must never produce a second POST.
    await save("ready", { phase: "sending" });
    const result = await tiktokDirectPostPrivateVideoLink({
      accessToken, videoUrl, title: postData.content, publicationSettings: settings,
      videoDurationSeconds: Number(postData.video_duration_seconds), expectedUsername: meta.username,
      onAccepted: async (id) => {
        publishId = id;
        await save("sending", { phase: "accepted", publishId });
      },
    });
    if (!result.publishId) {
      const code = String(asRecord(result.raw).code || "unconfirmed");
      await save("sending", { phase: "unconfirmed", code });
      return render("unconfirmed", undefined, (result.error ?? "Essai non confirmé.") + " " + code);
    }
    status = result.status;
  } else {
    status = await fetchTiktokPublishStatus(accessToken, publishId, "video");
  }
  if (status) {
    const phase = status.complete || status.failed ? "finished" : "accepted";
    const reason = asRecord(asRecord(status.raw).data).fail_reason ?? status.providerErrorCode;
    const code = typeof reason === "string" && /^[a-z0-9_]{1,80}$/i.test(reason) ? reason : null;
    await save("accepted", { phase, publishId, status: status.status, downloadedBytes: status.downloadedBytes,
      checkedAt: new Date().toISOString(), code });
    return render(phase, status, code ?? "");
  }
  return render("accepted", undefined, "Réponse incomplète. Vérifiez le suivi avant toute autre action.");
}

export async function GET(request: Request) {
  try {
    return await handle(request);
  } catch {
    return page("Vérification indisponible.", 503);
  }
}

export const POST = GET;
