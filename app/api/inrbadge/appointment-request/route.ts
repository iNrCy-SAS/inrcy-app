import { NextResponse } from "next/server";
import { optionalEnv } from "@/lib/env";
import { normalizeCalendarSubject } from "@/lib/clientCommunication";
import { getInrBadgeProfessionalTexts } from "@/lib/inrBadgeProfessionalTexts";
import { extractInrBadgeUserIdFromSlug } from "@/lib/inrBadge";
import { getInrBadgeAppointmentDaySlots, normalizeInrBadgeShareSettings, resolveInrBadgeAppointmentSettings } from "@/lib/inrBadgeSettings";
import { supabaseAdmin } from "@/lib/supabaseAdmin";
import { sendTxMail } from "@/lib/txMailer";
import { upsertCrmContactWithoutDuplicate } from "@/lib/crmContactDedupe";
import { recordInrBadgeEvent } from "@/lib/inrBadgeAnalytics";
import { getDashboardEditionForAccountId } from "@/lib/dashboardEditionServer";
import { canUseInrBadgeAppointments } from "@/lib/inrBadgeEditionPolicy";
import { hasPremiumDashboardAccess } from "@/lib/dashboardEdition";
import { enforceRateLimit, getClientIp } from "@/lib/rateLimit";
import { insertNotificationOnce } from "@/lib/notificationWriter";
import { getNativeChannelPublicationEligibility } from "@/lib/inrSearchEligibility";

type RequestBody = {
  slug?: string;
  start?: string;
  end?: string;
  name?: string;
  company?: string;
  email?: string;
  phone?: string;
  message?: string;
  website?: string;
};

function clean(value: unknown) {
  return String(value ?? "").trim();
}

function safeObj(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : {};
}

function bad(error: string, status = 400) {
  return NextResponse.json({ ok: false, error }, { status });
}

function isEmail(value: string) {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value);
}

function fmtDate(iso: string, locale: string) {
  return new Intl.DateTimeFormat(locale, {
    weekday: "long",
    day: "numeric",
    month: "long",
    year: "numeric",
    timeZone: "Europe/Paris",
  }).format(new Date(iso));
}

function fmtTime(iso: string, locale: string) {
  return new Intl.DateTimeFormat(locale, {
    hour: "2-digit",
    minute: "2-digit",
    timeZone: "Europe/Paris",
  }).format(new Date(iso));
}

function parseMinutes(value: string) {
  const [h, m] = value.split(":").map((item) => Number(item));
  return (Number.isFinite(h) ? h : 0) * 60 + (Number.isFinite(m) ? m : 0);
}

function timeInParisParts(date: Date) {
  const parts = new Intl.DateTimeFormat("fr-FR", {
    timeZone: "Europe/Paris",
    weekday: "short",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  }).formatToParts(date);
  const hour = Number(parts.find((part) => part.type === "hour")?.value || "0");
  const minute = Number(parts.find((part) => part.type === "minute")?.value || "0");
  const weekdayLabel = String(parts.find((part) => part.type === "weekday")?.value || "").toLowerCase();
  const weekdayMap: Record<string, number> = { dim: 0, lun: 1, mar: 2, mer: 3, jeu: 4, ven: 5, sam: 6 };
  return { minutes: hour * 60 + minute, weekday: weekdayMap[weekdayLabel.slice(0, 3)] ?? date.getDay() };
}


function getBaseUrl(req: Request) {
  return String(
    process.env.NEXT_PUBLIC_APP_URL ||
    process.env.NEXT_PUBLIC_INRBADGE_BASE_URL ||
    process.env.NEXT_PUBLIC_SITE_URL ||
    new URL(req.url).origin ||
    "https://app.inrcy.com"
  ).replace(/\/+$/, "");
}

function hasSmtpConfig() {
  return Boolean(optionalEnv("TX_SMTP_HOST") && optionalEnv("TX_SMTP_PORT") && optionalEnv("TX_SMTP_USER") && optionalEnv("TX_SMTP_PASS"));
}

function escapeHtml(value: unknown) {
  return String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function isRejectedAgendaEvent(row: unknown) {
  const meta = safeObj((row as Record<string, unknown> | null)?.meta);
  return String(meta.status || "").toLowerCase() === "rejected";
}

export async function POST(req: Request) {
  const body = (await req.json().catch(() => ({}))) as RequestBody;
  const slug = clean(body.slug);
  const userId = extractInrBadgeUserIdFromSlug(slug);
  if (!userId) return bad("Badge introuvable", 404);
  if (clean(body.website)) return NextResponse.json({ ok: true });

  const rateLimited = await enforceRateLimit({
    name: "inrbadge_public_appointment",
    identifier: `${getClientIp(req)}:${userId}`,
    limit: 6,
    fallbackLimit: 2,
    window: "1 h",
  });
  if (rateLimited) return rateLimited;

  const access = await getNativeChannelPublicationEligibility(userId);
  if (!access.inrbadge.allowed && !access.inr_directory.allowed) return bad("Badge introuvable", 404);

  const dashboardEdition = await getDashboardEditionForAccountId(userId);
  if (!hasPremiumDashboardAccess(dashboardEdition)) {
    return bad("La prise de RDV est réservée à iNrCy Premium", 403);
  }

  const start = new Date(clean(body.start));
  const end = new Date(clean(body.end));
  if (!Number.isFinite(start.getTime()) || !Number.isFinite(end.getTime()) || end <= start) return bad("Créneau invalide");

  const clientName = clean(body.name);
  const clientCompany = clean(body.company);
  const clientEmail = clean(body.email).toLowerCase();
  const clientPhone = clean(body.phone);
  const message = clean(body.message);
  if (!clientName) return bad("Nom obligatoire");
  if (!isEmail(clientEmail)) return bad("Email invalide");

  const [profileRes, toolsRes, languageRes] = await Promise.all([
    supabaseAdmin
      .from("profiles")
      .select("company_legal_name,contact_email,first_name,phone")
      .eq("user_id", userId)
      .maybeSingle(),
    supabaseAdmin
      .from("pro_tools_configs")
      .select("settings")
      .eq("user_id", userId)
      .maybeSingle(),
    supabaseAdmin
      .from("business_profiles")
      .select("app_language")
      .eq("user_id", userId)
      .maybeSingle(),
  ]);
  const copy = getInrBadgeProfessionalTexts(languageRes.data?.app_language);

  if (profileRes.error || !profileRes.data) return bad("Professionnel introuvable", 404);
  const rootSettings = safeObj((toolsRes.data as { settings?: unknown } | null)?.settings);
  const shareSettings = normalizeInrBadgeShareSettings(rootSettings.inrBadgeShareSettings);
  const appointmentSettings = resolveInrBadgeAppointmentSettings(rootSettings);
  if (!canUseInrBadgeAppointments(dashboardEdition, shareSettings)) {
    return bad("La prise de RDV n'est pas activée", 403);
  }

  const durationMinutes = Math.round((end.getTime() - start.getTime()) / 60000);

  const minDate = new Date(Date.now() + appointmentSettings.minNoticeHours * 60 * 60 * 1000);
  if (start < minDate) return bad("Ce créneau n'est plus disponible");

  const paris = timeInParisParts(start);
  const daySlots = getInrBadgeAppointmentDaySlots(appointmentSettings, paris.weekday);
  if (!daySlots.length) return bad("Ce jour n'est pas ouvert à la réservation");

  const matchingSlot = daySlots.find((slot) => {
    const startMinutes = parseMinutes(slot.startTime);
    const endMinutes = parseMinutes(slot.endTime);
    return (
      durationMinutes === slot.durationMinutes &&
      paris.minutes >= startMinutes &&
      paris.minutes + durationMinutes <= endMinutes &&
      (paris.minutes - startMinutes) % slot.durationMinutes === 0
    );
  });

  if (!matchingSlot) return bad("Ce créneau n'est pas proposé");

  const { data: conflicts, error: conflictsError } = await supabaseAdmin
    .from("agenda_events")
    .select("id,meta")
    .eq("user_id", userId)
    .lt("start_at", end.toISOString())
    .gt("end_at", start.toISOString())
    .limit(20);

  if (conflictsError) return bad("Impossible de vérifier les disponibilités", 500);
  if ((conflicts || []).some((item) => !isRejectedAgendaEvent(item))) return bad("Ce créneau vient d'être réservé. Choisissez un autre horaire.");

  const profile = profileRes.data as Record<string, unknown>;
  const company = clean(profile.company_legal_name) || copy.company;
  const proEmail = clean(profile.contact_email) || clean((await supabaseAdmin.auth.admin.getUserById(userId).catch(() => null))?.data?.user?.email);
  if (!proEmail) return bad("Email professionnel introuvable", 500);

  const appointmentNotes = [
    `${copy.source} : iNrCalendar`,
    copy.appointmentChannel,
    `${copy.slot} : ${start.toISOString()} → ${end.toISOString()}`,
    message ? `${copy.message} : ${message}` : "",
  ].filter(Boolean).join("\n");

  let crmResult;
  try {
    crmResult = await upsertCrmContactWithoutDuplicate(supabaseAdmin, {
      userId,
      firstName: "",
      lastName: clientName,
      companyName: clientCompany,
      email: clientEmail,
      phone: clientPhone,
      notes: appointmentNotes,
      category: clientCompany ? "professionnel" : "particulier",
      contactType: "prospect",
      important: false,
      source: "inrcalendar",
    });
  } catch (crmError) {
    console.error("[inrbadge-appointment-request] crm upsert failed", crmError);
    return bad("Impossible d’enregistrer la demande de RDV", 500);
  }

  const pendingMeta = {
    kind: "agenda",
    source: "inrbadge",
    status: "pending",
    contact: {
      crm_contact_id: crmResult?.id || undefined,
      display_name: clientName,
      first_name: "",
      last_name: clientName,
      company_name: clientCompany || undefined,
      email: clientEmail,
      phone: clientPhone,
      address: "",
      category: clientCompany ? "professionnel" : "particulier",
      contact_type: "prospect",
    },
    intervention: {
      status: "à valider",
    },
    inrBadgeAppointmentRequest: {
      slug,
      crmContactId: crmResult?.id || undefined,
      clientName,
      clientCompany,
      clientEmail,
      clientPhone,
      message,
      requestedAt: new Date().toISOString(),
    },
  };

  const { data: pendingRequest, error: pendingInsertError } = await supabaseAdmin
    .from("agenda_events")
    .insert({
      user_id: userId,
      title: `RDV iNr'Badge - ${clientName}`,
      description: message ? `Demande depuis iNr'Badge\n\n${message}` : "Demande depuis iNr'Badge",
      location: null,
      start_at: start.toISOString(),
      end_at: end.toISOString(),
      all_day: false,
      meta: pendingMeta,
    })
    .select("id")
    .single();

  if (pendingInsertError || !pendingRequest?.id) {
    console.error("[inrbadge-appointment-request] pending request insert failed", pendingInsertError);
    return bad("Impossible d’enregistrer la demande de RDV", 500);
  }

  const requestId = String(pendingRequest.id);
  const baseUrl = getBaseUrl(req);
  const acceptUrl = `${baseUrl}/dashboard/agenda?request=${encodeURIComponent(requestId)}`;
  const dateLabel = fmtDate(start.toISOString(), copy.locale);
  const timeLabel = `${fmtTime(start.toISOString(), copy.locale)} → ${fmtTime(end.toISOString(), copy.locale)}`;

  const subject = normalizeCalendarSubject(`${copy.appointmentSubject} - ${clientName}`);
  const text = [
    copy.appointmentIntro(company),
    "",
    `${copy.client} : ${clientName}`,
    clientCompany ? `${copy.business} : ${clientCompany}` : "",
    `${copy.email} : ${clientEmail}`,
    clientPhone ? `${copy.phone} : ${clientPhone}` : "",
    `${copy.date} : ${dateLabel}`,
    `${copy.time} : ${timeLabel}`,
    message ? `${copy.message} : ${message}` : "",
    "",
    `${copy.appointmentAction} : ${acceptUrl}`,
    "",
    copy.appointmentFooter,
  ].filter(Boolean).join("\n");

  const html = `<!doctype html><html lang="${copy.lang}"><body style="margin:0;padding:0;background:#041126;font-family:Arial,Helvetica,sans-serif;color:#e7eefc;">
  <div style="max-width:640px;margin:0 auto;padding:28px 14px;">
    <div style="border-radius:26px;background:linear-gradient(135deg,#0b2450,#071736 58%,#2c1f6a);border:1px solid rgba(120,143,190,.24);padding:26px;">
      <div style="color:#93c5fd;font-weight:800;font-size:13px;letter-spacing:.04em;">iNr'Badge → iNr'Calendar</div>
      <h1 style="margin:16px 0 8px;color:#fff;font-size:28px;line-height:1.15;">${copy.appointmentHeading}</h1>
      <p style="margin:0 0 18px;line-height:1.6;">${copy.appointmentHtmlIntro}</p>
      <div style="background:#0d1630;border:1px solid rgba(148,163,184,.16);border-radius:20px;padding:18px;margin:18px 0;">
        <p><strong>${copy.client} :</strong> ${escapeHtml(clientName)}</p>
        ${clientCompany ? `<p><strong>${copy.business} :</strong> ${escapeHtml(clientCompany)}</p>` : ""}
        <p><strong>${copy.email} :</strong> ${escapeHtml(clientEmail)}</p>
        ${clientPhone ? `<p><strong>${copy.phone} :</strong> ${escapeHtml(clientPhone)}</p>` : ""}
        <p><strong>${copy.date} :</strong> ${escapeHtml(dateLabel)}</p>
        <p><strong>${copy.time} :</strong> ${escapeHtml(timeLabel)}</p>
        ${message ? `<p><strong>${copy.message} :</strong><br />${escapeHtml(message).replace(/\n/g, "<br />")}</p>` : ""}
      </div>
      <a href="${escapeHtml(acceptUrl)}" style="display:inline-block;background:#8b5cf6;color:#fff;text-decoration:none;font-weight:900;border-radius:999px;padding:13px 18px;">${copy.appointmentAction}</a>
      <p style="color:#97a6c5;font-size:12px;line-height:1.6;margin-top:18px;">${copy.appointmentHtmlFooter}</p>
    </div>
  </div>
</body></html>`;

  let mailSent = false;
  if (hasSmtpConfig()) {
    await sendTxMail({ to: proEmail, subject, text, html }).then(() => { mailSent = true; }).catch((error) => {
      console.error("[inrbadge-appointment-request] mail failed", error);
    });
  }

  await recordInrBadgeEvent(supabaseAdmin, {
    userId,
    slug,
    eventType: "appointment_request",
    actionKey: "appointment",
    source: "badge",
    referrer: req.headers.get("referer") || "",
    metadata: { requestId, crmContactId: crmResult?.id || null, start: start.toISOString(), end: end.toISOString() },
  });

  try {
    await insertNotificationOnce({
      user_id: userId,
      category: "information",
      kind: "inrbadge_appointment_request",
      title: copy.appointmentSubject,
      body: copy.appointmentBody(clientName, dateLabel, fmtTime(start.toISOString(), copy.locale)),
      cta_label: copy.appointmentCta,
      cta_url: `/dashboard/agenda?request=${encodeURIComponent(requestId)}`,
      dedupe_key: `inrbadge_rdv:${requestId}`,
      meta: { source: "inrbadge", requestId, clientName, clientCompany, clientEmail, clientPhone, start: start.toISOString(), end: end.toISOString(), mailSent },
    });
  } catch (notificationError) {
    console.warn("[inrbadge-appointment-request] notification insert failed", notificationError);
  }

  return NextResponse.json({ ok: true, mailSent, requestId });
}
