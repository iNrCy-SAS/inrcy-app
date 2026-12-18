import { isChannelReleased } from "@/lib/socialChannelRelease";
import { isMetaChannelPilotEnabledForActorAndAccount } from "@/lib/metaChannelRolloutServer";
import { withoutThreadsData } from "@/lib/stats/metaPilotData";
import { NextResponse } from "next/server";
import { requireUser } from "@/lib/requireUser";
import { jsonUserFacingError } from "@/lib/apiUserFacingErrors";
import {
  normalizeInrBadgeShareSettings,
  resolveInrBadgeAppointmentSettings,
  sanitizeInrBadgeAppointmentSettingsPayload,
  sanitizeInrBadgeShareSettingsPayload,
} from "@/lib/inrBadgeSettings";
import { getDashboardEditionForAccountId, getDashboardEditionForAuthUser } from "@/lib/dashboardEditionServer";
import { parseInrBadgeLinks } from "@/lib/inrBadgeLinks";
import { effectiveInrBadgeShareSettings } from "@/lib/inrBadgeEditionPolicy";
import { hasPremiumDashboardAccess, isStandardDashboardEdition, type DashboardEdition } from "@/lib/dashboardEdition";
import {
  normalizeInrBadgeThemeSettings,
  sanitizeInrBadgeThemeSettingsPayload,
} from "@/lib/inrBadgeTheme";

function safeObj(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : {};
}
const UUID = /^[a-f0-9]{8}-[a-f0-9]{4}-[1-5][a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i;
function validThemeSnapshot(value: unknown) {
  const raw = safeObj(value), normalized = normalizeInrBadgeThemeSettings(value);
  if (Object.keys(raw).length !== 2 || raw.id !== normalized.id || !Object.hasOwn(raw, "identityColors")) return false;
  if (raw.identityColors === null) return normalized.identityColors === null;
  const colors = safeObj(raw.identityColors);
  return Object.keys(colors).length === 3 && (["primary", "secondary", "accent"] as const).every(key => typeof colors[key] === "string" && /^#[0-9a-f]{6}$/i.test(String(colors[key])) && String(colors[key]).toUpperCase() === normalized.identityColors?.[key]);
}
const themeConflict = () => NextResponse.json({ ok: false, code: "badge_theme_scope_changed", error: "Le compte, la session ou les réglages du Badge ont changé. Relisez-les avant de réessayer." }, { status: 409 });

const linksConflict = () => NextResponse.json({ ok: false, code: "badge_links_scope_changed", error: "Le compte ou les liens ont changé. Rechargez les liens avant de réessayer." }, { status: 409 });
const invalidLinks = () => NextResponse.json({ ok: false, code: "invalid_badge_links", error: "Vérifiez les liens supplémentaires." }, { status: 400 });
const LINK_FIELDS = ["extraLinks", "expectedExtraLinks", "expectedLinksAccountId", "expectedLinksActorId"];
type Settings = Record<string, unknown>;
type BadgeDb = Awaited<ReturnType<typeof requireUser>>["supabase"];

async function badgeEditions(authUserId: string, activeUserId: string) {
  const [dashboardEdition, accountEdition] = await Promise.all([
    getDashboardEditionForAuthUser(authUserId),
    getDashboardEditionForAccountId(activeUserId),
  ]);
  return { dashboardEdition, extraLinksAllowed: hasPremiumDashboardAccess(dashboardEdition) && hasPremiumDashboardAccess(accountEdition) };
}

async function socialAccess(supabase: BadgeDb, activeUserId: string, authUserId: string, dashboardEdition: DashboardEdition) {
  const [metaPilotEnabled, premiumSocialEnabled, xChannelAccess, snapchatAccess] = await Promise.all([
    isMetaChannelPilotEnabledForActorAndAccount(supabase, activeUserId),
    hasPremiumDashboardAccess(dashboardEdition) &&
      import("@/lib/premiumSocialAccess").then(({ hasPremiumSocialAccess }) => hasPremiumSocialAccess(activeUserId, [], authUserId)).catch(() => false),
    import("@/lib/xChannelAccess").then(({ hasXChannelAccess }) => hasXChannelAccess(activeUserId, authUserId)).catch(() => false),
    hasPremiumDashboardAccess(dashboardEdition) &&
      import("@/lib/premiumSocialAccess").then(({ hasSnapchatAccess }) => hasSnapchatAccess(activeUserId, authUserId)).catch(() => false),
  ]);
  return { metaPilotEnabled, premiumSocialEnabled, xChannelAccess, snapchatAccess };
}

export async function GET() {
  const { supabase, errorResponse, activeUserId, authUserId } = await requireUser();
  if (errorResponse) return errorResponse;
  const { dashboardEdition, extraLinksAllowed } = await badgeEditions(authUserId, activeUserId);
  const [access, { data, error }] = await Promise.all([
    socialAccess(supabase, activeUserId, authUserId, dashboardEdition),
    supabase.from("pro_tools_configs").select("settings").eq("user_id", activeUserId).maybeSingle(),
  ]);
  const { metaPilotEnabled, premiumSocialEnabled, xChannelAccess, snapchatAccess } = access;

  if (error) return jsonUserFacingError(error, { status: 500 });

  const rootSettings = safeObj(data?.settings);
  const storedShareSettings = normalizeInrBadgeShareSettings(rootSettings.inrBadgeShareSettings);
  return NextResponse.json({
    ok: true,
    accountId: activeUserId,
    actorAuthUserId: authUserId,
    extraLinksAllowed,
    extraLinks: extraLinksAllowed ? parseInrBadgeLinks(rootSettings.inrBadgeLinks) ?? [] : [],
    settings: withoutThreadsData(effectiveInrBadgeShareSettings(storedShareSettings, dashboardEdition), metaPilotEnabled, premiumSocialEnabled, xChannelAccess, snapchatAccess),
    theme: normalizeInrBadgeThemeSettings(rootSettings.inrBadgeTheme),
    appointmentSettings: resolveInrBadgeAppointmentSettings(rootSettings),
    selectedMailAccountId: isStandardDashboardEdition(dashboardEdition)
      ? ""
      : typeof rootSettings.inrBadgeMailAccountId === "string"
        ? rootSettings.inrBadgeMailAccountId
        : "",
  });
}

export async function PATCH(req: Request) {
  const { supabase, errorResponse, activeUserId, authUserId } = await requireUser();
  if (errorResponse) return errorResponse;

  const body = await req.json().catch(() => ({}));
  const input = safeObj(body);
  const editingLinks = LINK_FIELDS.some(key => Object.hasOwn(input, key));
  if (editingLinks) {
    if (typeof input.expectedLinksAccountId !== "string" || !UUID.test(input.expectedLinksAccountId) ||
        typeof input.expectedLinksActorId !== "string" || !UUID.test(input.expectedLinksActorId) ||
        input.expectedLinksAccountId !== activeUserId || input.expectedLinksActorId !== authUserId ||
        !Object.hasOwn(input, "expectedExtraLinks") || req.signal.aborted) return linksConflict();
    if (Object.keys(input).some(key => !LINK_FIELDS.includes(key))) return invalidLinks();
  }
  const guarded = ["expectedAccountId", "expectedActorUserId", "expectedTheme"].some(key => Object.hasOwn(input, key));
  if (guarded && (typeof input.expectedAccountId !== "string" || !UUID.test(input.expectedAccountId) || typeof input.expectedActorUserId !== "string" || !UUID.test(input.expectedActorUserId) || input.expectedAccountId !== activeUserId || input.expectedActorUserId !== authUserId || !validThemeSnapshot(input.expectedTheme) || !Object.hasOwn(input, "theme") || req.signal.aborted)) return themeConflict();
  if (!editingLinks && !["settings", "theme", "appointmentSettings", "selectedMailAccountId"].some(key => Object.hasOwn(input, key))) {
    return NextResponse.json({ ok: false, code: "invalid_badge_settings", error: "Réglages du Badge invalides." }, { status: 400 });
  }
  const { dashboardEdition, extraLinksAllowed } = await badgeEditions(authUserId, activeUserId);

  // The BEFORE UPDATE trigger on pro_tools_configs advances updated_at for every
  // write. Compare that revision atomically without sending private JSON in a URL.
  async function save(prepare: (current: Settings) => { settings: Settings; response: Settings } | null) {
    const conflict = editingLinks ? linksConflict : themeConflict;
    // Legacy autosaves can merge their changes into a fresh row after a race.
    // Explicit snapshots must instead report the conflict to the editor.
    const attempts = guarded || editingLinks ? 1 : 3;
    for (let attempt = 0; attempt < attempts; attempt++) {
      if (req.signal.aborted) return conflict();
      const { data: current, error } = await supabase.from("pro_tools_configs")
        .select("settings,updated_at").eq("user_id", activeUserId).maybeSingle();
      if (error) return jsonUserFacingError(error, { status: 500 });

      if (current?.settings != null && safeObj(current.settings) !== current.settings) return conflict();
      const next = prepare(safeObj(current?.settings));
      if (!next || req.signal.aborted) return conflict();
      const table = supabase.from("pro_tools_configs");
      const update = current ? table.update({ settings: next.settings }).eq("user_id", activeUserId) : null;
      const persisted = update && current
        ? await (current.updated_at === null ? update.is("updated_at", null) : update.eq("updated_at", current.updated_at)).select("user_id").maybeSingle()
        : await table.insert({ user_id: activeUserId, settings: next.settings }).select("user_id").maybeSingle();
      if (persisted.error) {
        if (persisted.error.code === "23505") continue;
        return jsonUserFacingError(persisted.error, { status: 500 });
      }
      if (persisted.data) return NextResponse.json({
        ok: true, accountId: activeUserId, actorAuthUserId: authUserId, extraLinksAllowed, ...next.response,
      });
    }
    return conflict();
  }

  if (editingLinks) {
    if (!extraLinksAllowed) return NextResponse.json({ ok: false, code: "PREMIUM_REQUIRED", error: "Les liens supplémentaires sont réservés à iNrCy Premium." }, { status: 403 });
    const extraLinks = parseInrBadgeLinks(input.extraLinks);
    const expected = parseInrBadgeLinks(input.expectedExtraLinks);
    if (!extraLinks || !expected) return invalidLinks();
    return save(current => {
      const previous = parseInrBadgeLinks(current.inrBadgeLinks ?? []);
      if (!previous || JSON.stringify(previous) !== JSON.stringify(expected)) return null;
      return { settings: { ...current, inrBadgeLinks: extraLinks }, response: { extraLinks } };
    });
  }

  const { metaPilotEnabled, premiumSocialEnabled, xChannelAccess, snapchatAccess } = await socialAccess(supabase, activeUserId, authUserId, dashboardEdition);
  return save(currentSettings => {
    const hasShareSettings = Object.prototype.hasOwnProperty.call(input, "settings");
    const hasAppointmentSettings = Object.prototype.hasOwnProperty.call(input, "appointmentSettings");
    const hasSelectedMailAccountId = Object.prototype.hasOwnProperty.call(input, "selectedMailAccountId");
    const hasTheme = Object.prototype.hasOwnProperty.call(input, "theme");
    const currentShareSettings = normalizeInrBadgeShareSettings(currentSettings.inrBadgeShareSettings);
    const requestedShareSettings = hasShareSettings
      ? sanitizeInrBadgeShareSettingsPayload(input.settings)
      : currentShareSettings;
    if (!metaPilotEnabled) requestedShareSettings.threads = currentShareSettings.threads;
    if (!xChannelAccess || typeof safeObj(input.settings).x !== "boolean") requestedShareSettings.x = currentShareSettings.x;
    // Older full-form clients do not include these switches. Never reset a hidden choice.
    for (const channel of ["bluesky", "snapchat", "dailymotion"] as const) {
      if ((channel !== "bluesky" && !premiumSocialEnabled) || !isChannelReleased(channel, snapchatAccess) || typeof safeObj(input.settings)[channel] !== "boolean") {
        requestedShareSettings[channel] = currentShareSettings[channel];
      }
    }
    const nextShareSettings = isStandardDashboardEdition(dashboardEdition)
      ? { ...requestedShareSettings, appointment: currentShareSettings.appointment }
      : requestedShareSettings;
    const currentAppointmentSettings = resolveInrBadgeAppointmentSettings(currentSettings);
    const nextAppointmentSettings = isStandardDashboardEdition(dashboardEdition)
      ? currentAppointmentSettings
      : hasAppointmentSettings
        ? sanitizeInrBadgeAppointmentSettingsPayload(input.appointmentSettings)
        : currentAppointmentSettings;
    const currentTheme = normalizeInrBadgeThemeSettings(currentSettings.inrBadgeTheme);
    if (guarded && JSON.stringify(normalizeInrBadgeThemeSettings(input.expectedTheme)) !== JSON.stringify(currentTheme)) return null;
    const nextTheme = hasTheme
      ? sanitizeInrBadgeThemeSettingsPayload(input.theme)
      : currentTheme;

    const currentInrCalendar = safeObj(currentSettings.inrcalendar);
    const currentSelectedMailAccountId = typeof currentSettings.inrBadgeMailAccountId === "string"
      ? currentSettings.inrBadgeMailAccountId
      : "";
    const nextSelectedMailAccountId = isStandardDashboardEdition(dashboardEdition)
      ? currentSelectedMailAccountId
      : hasSelectedMailAccountId
        ? String(input.selectedMailAccountId || "").trim()
        : currentSelectedMailAccountId;

    const storedShareSettings: Partial<typeof nextShareSettings> = { ...nextShareSettings };
    // Never create a hidden preference on an unrelated save, including during a rollout pause.
    const previous = safeObj(currentSettings.inrBadgeShareSettings);
    if (!xChannelAccess && typeof previous.x !== "boolean") delete storedShareSettings.x;
    for (const channel of ["bluesky", "snapchat", "dailymotion"] as const) {
      if (((channel !== "bluesky" && !premiumSocialEnabled) || !isChannelReleased(channel, snapchatAccess)) && typeof previous[channel] !== "boolean") delete storedShareSettings[channel];
    }

    const nextSettings = {
      ...currentSettings,
      inrBadgeShareSettings: storedShareSettings,
      inrBadgeTheme: nextTheme,
      inrBadgeAppointmentSettings: nextAppointmentSettings,
      inrBadgeMailAccountId: nextSelectedMailAccountId,
      inrcalendar: {
        ...currentInrCalendar,
        appointment_settings: nextAppointmentSettings,
      },
    };

    return {
      settings: nextSettings,
      response: {
        extraLinks: extraLinksAllowed ? parseInrBadgeLinks(currentSettings.inrBadgeLinks) ?? [] : [],
        settings: withoutThreadsData(effectiveInrBadgeShareSettings(nextShareSettings, dashboardEdition), metaPilotEnabled, premiumSocialEnabled, xChannelAccess, snapchatAccess),
        theme: nextTheme,
        appointmentSettings: nextAppointmentSettings,
        selectedMailAccountId: isStandardDashboardEdition(dashboardEdition) ? "" : nextSelectedMailAccountId,
      },
    };
  });
}
