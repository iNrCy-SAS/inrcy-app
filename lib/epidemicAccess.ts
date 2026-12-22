import "server-only";

import { supabaseAdmin } from "@/lib/supabaseAdmin";
import { EPIDEMIC_LICENSE, EPIDEMIC_LICENSE_URL, EpidemicError, epidemicModeFor, epidemicPeaks, epidemicStream, epidemicTrack, searchEpidemic } from "@/lib/epidemicSound";
import { requireUser } from "@/lib/requireUser";
import { hasActivePremiumSubscription } from "@/lib/premiumSocialAccess";
import { enforceRateLimit } from "@/lib/rateLimit";

async function accepted(account: string, actor?: string) {
  let query = supabaseAdmin.from("epidemic_music_licenses").select("actor_id")
    .eq("account_id", account).eq("license_version", EPIDEMIC_LICENSE);
  if (actor) query = query.eq("actor_id", actor);
  const { data, error } = await query.limit(1).maybeSingle();
  if (error) throw new EpidemicError(503, "epidemic_license_unavailable");
  return !!data;
}

function accessMode(account: string, actor = account) {
  const mode = epidemicModeFor(account);
  if (!actor || (account !== actor && (mode === "trial" || process.env.VERCEL_ENV === "preview"))) return null;
  return mode;
}

/** Preview workers need the account holder's own consent even on a shared database. */
export async function assertEpidemicLicense(account: string, actor?: string) {
  const signer = process.env.VERCEL_ENV === "preview" ? account : actor;
  if (accessMode(account, actor) !== "scale" || !await hasActivePremiumSubscription(account)) {
    throw new EpidemicError(403, "epidemic_access_required");
  }
  if (!await accepted(account, signer)) throw new EpidemicError(403, "epidemic_license_required");
}

async function currentAccess() {
  const auth = await requireUser();
  if (auth.errorResponse) throw new EpidemicError(401, "auth_required");
  const account = auth.activeUserId, actor = auth.authUserId;
  const mode = accessMode(account, actor);
  if (!mode) throw new EpidemicError(403, "epidemic_access_required");
  const locked = mode === "scale" && !await hasActivePremiumSubscription(account);
  return { account, actor, mode, locked };
}

export async function describeEpidemicAccess() {
  const { account, actor, mode, locked } = await currentAccess();
  if (locked) return { mode: "locked" as const };
  return {
    mode, accepted: mode === "trial" || await accepted(account, actor),
    ...(mode === "scale" ? { licenseVersion: EPIDEMIC_LICENSE } : {}),
    licenseUrl: mode === "trial" ? "https://developers.epidemicsound.com/policy/terms/conditions/" : EPIDEMIC_LICENSE_URL,
  };
}

export async function epidemicRoute(request: Request, preview?: string) {
  const headers = { "Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff" };
  try {
    const { account, actor, mode, locked } = await currentAccess();
    if (locked && (preview || request.method !== "GET")) throw new EpidemicError(403, "epidemic_access_required");
    const limited = await enforceRateLimit({
      name: preview ? "epidemic_preview" : "epidemic_library", identifier: account,
      limit: preview ? (mode === "trial" ? 6 : 20) : 50, window: "1 m", failClosed: true,
    });
    if (limited) return limited;
    const url = new URL(request.url);
    if (request.method === "POST") {
      if (mode !== "scale" || request.headers.get("origin") !== url.origin ||
          request.headers.get("content-type")?.split(";")[0] !== "application/json" ||
          Number(request.headers.get("content-length") || 0) > 1024) throw new EpidemicError(400, "epidemic_license_required");
      const choice = await request.json().catch(() => null);
      if (choice?.acceptEpidemic !== true || choice.licenseVersion !== EPIDEMIC_LICENSE) {
        throw new EpidemicError(400, "epidemic_license_required");
      }
      const { error } = await supabaseAdmin.from("epidemic_music_licenses").upsert({
        account_id: account, actor_id: actor, license_version: EPIDEMIC_LICENSE, license_url: EPIDEMIC_LICENSE_URL,
      }, { onConflict: "account_id,actor_id,license_version", ignoreDuplicates: true });
      if (error) throw new EpidemicError(503, "epidemic_license_unavailable");
      return Response.json({ ok: true }, { headers });
    }
    const canListen = !locked && (mode === "trial" || await accepted(account, actor));
    if (preview && !canListen) throw new EpidemicError(403, "epidemic_license_required");
    if (preview && url.searchParams.get("peaks") === "1") {
      return Response.json({ ok: true, peaks: await epidemicPeaks(account, preview) }, { headers });
    }
    if (preview) return Response.json({ ok: true, url: await epidemicStream(account, preview) }, { headers });
    const id = url.searchParams.get("id"), query = url.searchParams.get("q")?.trim() || "";
    const page = id ? { soundtracks: [(await epidemicTrack(account, id)).option], nextOffset: null }
      : await searchEpidemic(account, query, Number(url.searchParams.get("offset") || 0), {
        genre: url.searchParams.get("genre") || "", mood: url.searchParams.get("mood") || "",
        tempo: url.searchParams.get("tempo") || "", vocals: url.searchParams.get("vocals") || "",
        includeGenres: url.searchParams.get("includeGenres") === "1",
      });
    const soundtracks = canListen ? page.soundtracks : page.soundtracks.map(({ id, label, description, durationSeconds }) =>
      ({ id, label, description, durationSeconds }));
    return Response.json({ ok: true, soundtracks, nextOffset: page.nextOffset,
      ...("genres" in page ? { genres: page.genres, moods: page.moods } : {}) }, { headers });
  } catch (error) {
    const failure = error instanceof EpidemicError ? error : new EpidemicError(503, "epidemic_unavailable");
    return Response.json({ ok: false, code: failure.code }, { status: failure.status, headers });
  }
}
