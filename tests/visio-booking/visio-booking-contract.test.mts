import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { IntlMessageFormat } from "intl-messageformat";

function read(path: string) {
  return readFileSync(path, "utf8");
}

test("l'inscription renvoie un jeton de réservation sans second appel WordPress", () => {
  const signup = read("app/api/public/trial-signup/route.ts");
  const plugin = read("ops/wordpress-visio-booking/inrcy-visio-booking.php");
  assert.match(signup, /createVisioBookingToken/);
  assert.match(signup, /booking_token:\s*bookingToken/);
  assert.match(plugin, /http_api_debug/);
  assert.doesNotMatch(plugin, /wp_remote_post\s*\(/);
});

test("le nouveau OAuth visio reste séparé de l'ancien connecteur iNrCalendar supprimé", () => {
  const oldStart = read("app/api/integrations/google-calendar/start/route.ts");
  const start = read("app/api/admin/visio-booking/google/start/route.ts");
  assert.match(oldStart, /status:\s*410/);
  assert.match(start, /VISIO_BOOKING_GOOGLE_SCOPES/);
  assert.match(start, /createVisioBookingOAuthState/);
  assert.match(start, /state:\s*oauthState/);
  assert.doesNotMatch(start, /makeOAuthState/);
  assert.doesNotMatch(start, /\/api\/integrations\/google-calendar/);
});

test("la réservation autorise les chevauchements tout en équilibrant l'équipe", () => {
  const backend = read("lib/visioBookingGoogle.ts");
  const policy = read("lib/visioBookingPolicy.ts");
  const eventPolicy = read("lib/visioBookingEventPolicy.ts");
  const lifecycle = read("lib/visioAppointmentLifecycle.ts");
  const availability = backend.slice(
    backend.indexOf("export async function getVisioAvailability"),
    backend.indexOf("function bookingEventId"),
  );
  assert.doesNotMatch(backend, /VISIO_BOOKING_MAX_CONCURRENT/);
  assert.doesNotMatch(availability, /readFreeBusy|listAllBookingEvents/);
  assert.match(backend, /listAllBookingEvents\(loadRangeStart, loadRangeEnd\)/);
  assert.match(backend, /bookingCountAtStartByMember:\s*countEventsAtStartByMember/);
  assert.match(policy, /freeMembers\.length > 0 \? freeMembers : input\.members/);
  assert.match(backend, /conferenceDataVersion=1&sendUpdates=all/);
  assert.match(backend, /conferenceSolutionKey:\s*\{ type: "hangoutsMeet" \}/);
  assert.match(backend, /assignedMemberId/);
  assert.match(backend, /INRCY_VISIO_SHARED_CALENDAR_ID/);
  assert.match(lifecycle, /appointment_scheduled_direct:\s*"9"/);
  assert.match(lifecycle, /appointment_scheduled_from_signup:\s*"7"/);
  assert.match(backend, /PUBLIC_BOOKING_ASSIGNEE\s*=\s*"Équipe iNrCy"/);
  assert.match(eventPolicy, /summary:\s*`Inscription iNrCy - \$\{professionalLabel\}`/);
  assert.match(eventPolicy, /`E-mail : \$\{safe\.email \|\| "—"\}`/);
  assert.match(backend, /guestsCanSeeOtherGuests:\s*false/);
  assert.match(backend, /reminders:\s*\{[\s\S]*?useDefault:\s*false,[\s\S]*?overrides:\s*\[\]/);
  assert.doesNotMatch(backend, /Rendez-vous attribué à : \$\{input\.member\.name\}/);
  assert.match(backend, /removePendingSignupRemindersForProspect/);
  assert.match(backend, /pendingSignupReminderProspectUserId/);
});

test("l'inscription crée directement le rappel agenda sans dépendre de Gmail", () => {
  const signup = read("app/api/public/trial-signup/route.ts");
  assert.match(signup, /ensurePendingSignupCalendarReminder\(\{/);
  assert.match(signup, /trial_signup_calendar_reminder_deferred/);
  assert.match(
    signup,
    /ensurePendingSignupCalendarReminder\(\{[\s\S]*?createdAt:\s*nowIso,[\s\S]*?\}\)\.catch/,
  );
});

test("une inscription crée un rendez-vous depuis une adresse iNrCy propre puis un miroir partagé", () => {
  const backend = read("lib/visioBookingGoogle.ts");
  const mirror = read("lib/visioCalendarMirrorPolicy.ts");
  const eventPolicy = read("lib/visioBookingEventPolicy.ts");
  const creation = backend.slice(
    backend.indexOf("async function createGoogleBookingEvent"),
    backend.indexOf("async function convertPendingSignupToScheduledAppointment"),
  );
  assert.match(
    creation,
    /encodeCalendarId\(publicCalendarId\)[\s\S]*?conferenceDataVersion=1&sendUpdates=all/,
  );
  assert.match(creation, /findPendingSignupReminder\(input\.claims\)/);
  assert.doesNotMatch(creation, /PRIVATE_BOOKING_SINGLE_EVENT_KEY/);
  assert.match(creation, /PRIVATE_BOOKING_PUBLIC_VALUE/);
  assert.match(
    creation,
    /const bookingOrigin: VisioAppointmentOrigin = "signup_with_appointment"/,
  );
  assert.match(creation, /email:\s*prospect\.email/);
  assert.match(creation, /teamMembers:\s*\[\]/);
  assert.match(creation, /\.\.\.publicContent/);
  assert.match(creation, /buildSingleAssigneeVisioAttendees/);
  assert.doesNotMatch(
    backend.slice(backend.indexOf("export async function bookVisioSlot")),
    /sendUpdates=all/,
  );
  assert.match(eventPolicy, /member\.id !== input\.assignedMemberId/);
  assert.match(creation, /bookingCompanionEventId/);
  assert.match(creation, /createMissingBookingCompanion/);
  assert.match(creation, /ensureDirectBookingSharedMirror/);
  assert.match(backend, /getExistingBooking\(eventId, claims\)/);
  assert.match(backend, /for \(const member of getVisioTeamMembers\(\)\)/);
  assert.doesNotMatch(creation, /syncManagedCalendarReplicas\(event\)/);
  assert.match(backend, /PRIVATE_CALENDAR_REPLICA_KEY/);
  assert.match(backend, /PRIVATE_LOGICAL_APPOINTMENT_KEY/);
  assert.match(
    backend,
    /const sharedEvent = await getCalendarEvent\(getVisioSharedCalendarId\(\), eventId\)/,
  );
  assert.match(backend, /acquireBookingLock\(`identity:\$\{eventId\}`\)/);
  assert.match(backend, /acquireBookingLock\(`slot:\$\{start\.toISOString\(\)\}`\)/);
  assert.match(backend, /BOOKING_LOCK_TTL_SECONDS\s*=\s*120/);
  assert.match(backend, /REDIS_COMPARE_DELETE_SCRIPT/);
  assert.match(backend, /visio_booking_cancelled/);
  assert.match(backend, /properties\.bookingNonce !== claims\.nonce/);
  assert.doesNotMatch(mirror, /attendees\s*:/);
  assert.doesNotMatch(mirror, /conferenceSolutionKey/);
  assert.match(backend, /canonical\.conferenceData/);
  const deliveryCall = creation.indexOf("await ensureBookingDeliveriesForEvent");
  const meetWait = creation.indexOf("await waitForMeetConference");
  const alertIntent = creation.indexOf("prepareVisioBookingInternalAlert");
  const confirmationIntent = creation.indexOf("prepareVisioBookingConfirmation");
  const googleMutation = creation.indexOf("event = await googleCalendarRequest");
  assert.ok(alertIntent >= 0 && alertIntent < googleMutation);
  assert.ok(confirmationIntent >= 0 && confirmationIntent < googleMutation);
  assert.ok(meetWait >= 0 && meetWait < deliveryCall);
  assert.match(creation, /catch \(error\) \{[\s\S]*?ensureBookingInternalAlertForEvent[\s\S]*?throw error/);
  assert.doesNotMatch(creation, /createdMasterEvent|sendMonitoringMail/);
  const booking = backend.slice(backend.indexOf("export async function bookVisioSlot"));
  assert.ok((booking.match(/ensureBookingDeliveriesForEvent/g) || []).length >= 3);
});

test("chaque reprise de réservation répare le miroir partagé avant de finaliser", () => {
  const backend = read("lib/visioBookingGoogle.ts");
  const creation = backend.slice(
    backend.indexOf("async function createGoogleBookingEvent"),
    backend.indexOf("async function convertPendingSignupToScheduledAppointment"),
  );
  const booking = backend.slice(
    backend.indexOf("export async function bookVisioSlot"),
    backend.indexOf("function normalizedCalendarId"),
  );

  assert.match(
    backend,
    /async function ensureDirectBookingSharedMirror\s*\(/,
    "la réparation du miroir doit être centralisée et idempotente",
  );
  const sharedMirrorRepair = backend.slice(
    backend.indexOf("async function ensureDirectBookingSharedMirror"),
    backend.indexOf("async function waitForMeetConference"),
  );
  assert.match(
    sharedMirrorRepair,
    /await cancelDuplicateAppointmentMirrors\([\s\S]*?return confirmedMirror/,
    "la confirmation doit supprimer immédiatement les anciennes copies automatiques",
  );
  assert.match(
    creation,
    /await ensureDirectBookingSharedMirror\([\s\S]*?await ensureBookingDeliveriesForEvent/,
    "une nouvelle réservation doit confirmer son miroir avant les livraisons",
  );
  assert.doesNotMatch(
    creation,
    /ensureDirectBookingSharedMirror\([\s\S]*?\)\.catch\(/,
    "une erreur de miroir ne doit plus être avalée après la création du master public",
  );

  const existingPath = booking.slice(
    booking.indexOf("if (existing)"),
    booking.indexOf("const slotLock"),
  );
  const existingAfterLockPath = booking.slice(
    booking.indexOf("if (existingAfterLock)"),
    booking.indexOf("const spacingEnd"),
  );
  const racePath = booking.slice(
    booking.indexOf("const racedEvent"),
    booking.indexOf("throw error", booking.indexOf("const racedEvent")),
  );

  for (const [label, source] of [
    ["existing", existingPath],
    ["existingAfterLock", existingAfterLockPath],
    ["race", racePath],
  ] as const) {
    const repair = source.indexOf("await ensureDirectBookingSharedMirror");
    const finalize = source.indexOf("finalizeBookedVisio");
    assert.ok(
      repair >= 0 && finalize >= 0 && repair < finalize,
      `${label}: le miroir partagé doit être réparé avant le nettoyage du rappel orange`,
    );
  }
});

test("le calendrier partagé global est synchronisé par un cron protégé et idempotent", () => {
  const backend = read("lib/visioBookingGoogle.ts");
  const inrCalendarSync = read("lib/inrCalendarGoogleSync.ts");
  const route = read("app/api/cron/visio-calendar-sync/route.ts");
  const vercel = read("vercel.json");
  assert.match(route, /isAuthorizedCronRequest/);
  assert.match(route, /hasHeaderCredential/);
  assert.match(route, /status:\s*ok \? 200 : 503/);
  assert.match(route, /syncVisioTeamCalendarsToShared/);
  assert.match(route, /syncVisioSharedCalendarToInrCalendar/);
  assert.match(route, /ensureVisioCalendarWatches/);
  assert.match(route, /processVisioBookingInternalAlerts/);
  assert.match(route, /processVisioBookingConfirmations/);
  assert.match(route, /reconcileVisioBookingConfirmationIntents/);
  assert.match(vercel, /\/api\/cron\/visio-calendar-sync/);
  assert.match(vercel, /"schedule": "\*\/1 \* \* \* \*"/);
  const webhook = read("app/api/webhooks/google-calendar/route.ts");
  const watch = read("lib/visioCalendarWatch.ts");
  assert.match(webhook, /x-goog-channel-token/);
  assert.match(webhook, /after\(async/);
  assert.match(webhook, /resourceState === "sync"/);
  assert.match(webhook, /claimVisioCalendarWebhookSync/);
  assert.match(backend, /export \{[^}]*createVisioGoogleCalendarWatch[^}]*\} from "@\/lib\/visioGoogleCalendarClient"/);
  assert.match(read("lib/visioGoogleCalendarClient.ts"), /events\/watch/);
  assert.match(watch, /timingSafeEqual/);
  assert.match(backend, /inrcy:visio-booking:team-calendar-sync/);
  assert.match(backend, /sourceFingerprint/);
  assert.match(backend, /showDeleted:\s*true/);
  assert.match(backend, /cancelSharedCalendarEvent/);
  assert.match(backend, /cancelDuplicatePendingSignupReminders/);
  assert.match(backend, /preferredActiveAppointmentMirrors/);
  assert.match(backend, /reconcileSharedAppointmentDuplicates/);
  assert.match(backend, /canonicalAssignmentEvents/);
  assert.match(backend, /getVisioSharedCalendarAccess/);
  assert.match(inrCalendarSync, /INR_CALENDAR_GOOGLE_SOURCE/);
  assert.match(inrCalendarSync, /getVisioBookingIntegrationAccountId/);
  assert.match(inrCalendarSync, /\.from\("inrcy_accounts"\)/);
  assert.doesNotMatch(inrCalendarSync, /INRCY_ADMIN_USER_ID/);
  assert.match(inrCalendarSync, /\.upsert\(batch, \{ onConflict: "id", ignoreDuplicates: false \}\)/);
  assert.match(inrCalendarSync, /\.contains\("meta", \{ source: INR_CALENDAR_GOOGLE_SOURCE \}\)/);
  assert.match(inrCalendarSync, /staleIds/);
  assert.match(inrCalendarSync, /canonicalEvents/);
  assert.match(inrCalendarSync, /buildInrCalendarCanonicalEventId/);
  assert.match(inrCalendarSync, /deduplicated/);
});

test("un conflit d'id miroir déterministe se répare sans notification Google", () => {
  const backend = read("lib/visioBookingGoogle.ts");
  const upsert = backend.slice(
    backend.indexOf("async function upsertTeamMirrorEvent"),
    backend.indexOf("async function cancelSharedCalendarEvent"),
  );
  assert.match(upsert, /expectedMirrorEventId = teamMirrorEventIdForSource/);
  assert.match(upsert, /isRecoverableDeterministicTeamCalendarMirror/);
  assert.match(
    upsert,
    /!hasMatchingSourceMetadata && !isRecoverableDeterministicMirror/,
  );
  assert.match(
    upsert,
    /events\/\$\{encodeURIComponent\(mirrorEventId\)\}\?sendUpdates=none/,
  );
  assert.match(upsert, /const \{ conferenceData, \.\.\.coreBody \} = body/);
  assert.match(
    upsert,
    /attachConference[\s\S]*?conferenceDataVersion=1&sendUpdates=none/,
  );
  assert.match(upsert, /JSON\.stringify\(coreBody\)/);
  assert.doesNotMatch(upsert, /sendUpdates=all|attendees|createRequest|sendTxMail/);
});

test("une copie modifiée manuellement sort de toute automatisation agenda", () => {
  const backend = read("lib/visioBookingGoogle.ts");
  const upsert = backend.slice(
    backend.indexOf("async function upsertTeamMirrorEvent"),
    backend.indexOf("async function cancelSharedCalendarEvent"),
  );
  const cancel = backend.slice(
    backend.indexOf("async function cancelSharedCalendarEvent"),
    backend.indexOf("async function cancelDuplicatePendingSignupReminders"),
  );
  const sync = backend.slice(
    backend.indexOf("export async function syncVisioTeamCalendarsToShared"),
    backend.indexOf("async function readFreeBusy"),
  );
  const managedFanout = backend.slice(
    backend.indexOf("async function syncManagedCalendarReplicas"),
    backend.indexOf("async function reconcileManagedCalendarReplica"),
  );

  assert.match(
    upsert,
    /isTeamCalendarAutomationDetached\(input\.existing\)[\s\S]*?allowDetachedAdminAssignment[\s\S]*?return "unchanged" as const/,
  );
  assert.match(
    upsert,
    /detachedTeamCalendarAdminAssignmentPatch[\s\S]*?patchCalendarEventWithoutUpdates/,
  );
  assert.match(
    cancel,
    /isTeamCalendarAutomationDetached\(event\)[\s\S]*?return false[\s\S]*?hasTeamCalendarAutomationSnapshotDiverged\(event\)[\s\S]*?detachTeamCalendarAutomation\(event\)[\s\S]*?return false/,
  );
  assert.match(
    sync,
    /automationDecision === "manual_override"[\s\S]*?detachTeamCalendarAutomation\(existingMirror\)[\s\S]*?continue;[\s\S]*?automationDecision === "detached"[\s\S]*?continue;[\s\S]*?upsertTeamMirrorEvent/,
  );
  assert.match(
    sync,
    /legacyAssignedManualOverride[\s\S]*?detachTeamCalendarAutomation\(reminder\)[\s\S]*?continue;[\s\S]*?managedCanonicalByReplicaId/,
  );
  assert.match(
    managedFanout,
    /isTeamCalendarAutomationDetached\(canonical\)[\s\S]*?return canonical/,
  );
});

test("une réservation directe préserve un rappel détaché et réutilise son nouveau miroir", () => {
  const backend = read("lib/visioBookingGoogle.ts");
  const findExisting = backend.slice(
    backend.indexOf("async function findExistingDirectBookingSharedMirror"),
    backend.indexOf("async function ensureDirectBookingSharedMirror"),
  );
  const ensureMirror = backend.slice(
    backend.indexOf("async function ensureDirectBookingSharedMirror"),
    backend.indexOf("async function waitForMeetConference"),
  );

  assert.match(
    findExisting,
    /managedMirrorEventId[\s\S]*?isTeamCalendarAutomationDetached\(candidate\)[\s\S]*?continue/,
  );
  assert.match(
    ensureMirror,
    /managedMirrorEventId = teamMirrorEventIdForSource[\s\S]*?existingMirror\?\.id \|\| managedMirrorEventId/,
  );
  assert.match(
    ensureMirror,
    /findExistingDirectBookingSharedMirror\([\s\S]*?managedMirrorEventId/,
  );
  assert.match(
    backend,
    /preferredActiveAppointmentMirrors[\s\S]*?eventIsBooking !== currentIsBooking[\s\S]*?eventIsBooking[\s\S]*?eventIsDetached/,
  );
});

test("une réattribution Admin d'un ancien rendez-vous détaché reste limitée aux métadonnées", () => {
  const backend = read("lib/visioBookingGoogle.ts");
  const reassign = backend.slice(
    backend.indexOf("async function reassignAutomaticBooking"),
    backend.indexOf("async function reassignCalendarAppointment"),
  );
  const detachedBranch = reassign.slice(
    reassign.indexOf("if (isTeamCalendarAutomationDetached(input.mirror))"),
    reassign.indexOf("const updated = await patchCalendarEventWithoutUpdates"),
  );

  assert.match(
    detachedBranch,
    /detachedTeamCalendarAdminAssignmentPatch[\s\S]*?assignmentPatch/,
  );
  assert.doesNotMatch(
    detachedBranch,
    /\b(?:attendees|summary|description|start|end)\b/,
  );
});

test("les répliques inchangées sont regroupées sans perdre un canonique hors fenêtre", () => {
  const backend = read("lib/visioBookingGoogle.ts");
  const teamSync = backend.slice(
    backend.indexOf("export async function syncVisioTeamCalendarsToShared"),
    backend.indexOf("async function readFreeBusy"),
  );
  const replicaReconciliation = backend.slice(
    backend.indexOf("async function reconcileManagedCalendarReplica"),
    backend.indexOf("async function moveCalendarEventWithoutUpdates"),
  );
  assert.match(
    replicaReconciliation,
    /managedCanonicalById\.get\(canonicalEventId\)[\s\S]*?else \{[\s\S]*?canonicalFetches \+= 1;[\s\S]*?getCalendarEvent/,
  );
  const stableBranch = replicaReconciliation.match(
    /if \(decision === "stable"\) \{[\s\S]*?\n  \}/,
  )?.[0] || "";
  assert.match(stableBranch, /return "unchanged" as const/);
  assert.doesNotMatch(
    stableBranch,
    /getCalendarEvent|patchCalendarEvent|upsertManagedCalendarReplica|syncManagedCalendarReplicas/,
  );
  assert.match(
    teamSync,
    /!successfullyListedMemberIds\.has\(member\.id\)[\s\S]*?seenManagedReplicaKeys\.has\(managedReplicaKey\(member\.id, canonical\.id\)\)[\s\S]*?missingReplicaChecks \+= 1;[\s\S]*?const replicaId = calendarReplicaEventId\(canonical\)/,
  );
  assert.match(
    teamSync,
    /createManagedCalendarReplica\(canonical, member\)[\s\S]*?kind: "conflict"[\s\S]*?getCalendarEvent\(member\.calendarId, replicaId\)[\s\S]*?visio_calendar_replica_id_conflict[\s\S]*?reconcileManagedCalendarReplica\([\s\S]*?replicaForReconciliation,/,
  );
  assert.match(
    teamSync,
    /sourceEventsByMemberId\.set\(member\.id, sourceEvents\)[\s\S]*?canonicalIdsToLoad[\s\S]*?managedCanonicalByReplicaId\.set\(replicaId, canonical\)/,
  );
  assert.doesNotMatch(teamSync, /for \(const canonicalEventId[\s\S]*?syncManagedCalendarReplicas/);
  assert.match(
    replicaReconciliation,
    /managedCanonicalById\.set\(canonicalEventId, normalized\);[\s\S]*?fullySyncedManagedCanonicalIds\.add\(canonicalEventId\);/,
  );
  assert.match(
    teamSync,
    /logicalAppointmentId\(recoveredCanonical\) === logicalAppointmentId\(event\)[\s\S]*?managedCanonicalById\.set\(canonicalEventId, recoveredCanonical\)/,
  );
  const canonicalPreload = teamSync.indexOf("[...canonicalIdsToLoad].map");
  const postPreloadAlias = teamSync.indexOf(
    "failedManagedCanonicalIds.delete(canonicalEventId)",
    canonicalPreload,
  );
  const reconciliationPass = teamSync.indexOf(
    "for (const member of teamMembers)",
    postPreloadAlias,
  );
  assert.ok(canonicalPreload >= 0);
  assert.ok(postPreloadAlias > canonicalPreload);
  assert.ok(reconciliationPass > postPreloadAlias);
  assert.match(
    teamSync.slice(canonicalPreload, reconciliationPass),
    /managedCanonicalByReplicaId\.get\(event\.id\)[\s\S]*?logicalAppointmentId\(recoveredCanonical\) === logicalAppointmentId\(event\)[\s\S]*?managedCanonicalById\.set\(canonicalEventId, recoveredCanonical\);[\s\S]*?failedManagedCanonicalIds\.delete\(canonicalEventId\);/,
  );
  assert.match(
    teamSync,
    /catch \(error\) \{[\s\S]*?failedManagedCanonicalIds\.add\(canonicalEventId\);/,
  );
  assert.match(
    replicaReconciliation,
    /if \(failedManagedCanonicalIds\.has\(canonicalEventId\)\) \{[\s\S]*?return "skipped" as const;/,
  );
  assert.match(teamSync, /MANAGED_REPLICA_CREATE_CONCURRENCY/);
});

test("supprimer une inscription jaune la retire partout sans flux rose", () => {
  const backend = read("lib/visioBookingGoogle.ts");
  const lifecycle = read("lib/visioAppointmentLifecycle.ts");
  const teamSync = backend.slice(
    backend.indexOf("export async function syncVisioTeamCalendarsToShared"),
    backend.indexOf("async function readFreeBusy"),
  );
  const replicaReconciliation = backend.slice(
    backend.indexOf("async function reconcileManagedCalendarReplica"),
    backend.indexOf("async function moveCalendarEventWithoutUpdates"),
  );

  assert.match(
    backend,
    /async function cancelManagedPendingSignupEverywhere[\s\S]*?cancelCalendarEventWithoutUpdates\([\s\S]*?getVisioSharedCalendarId\(\)[\s\S]*?for \(const member of getVisioTeamMembers\(\)\)/,
  );
  assert.match(
    teamSync,
    /deletedReplicaCanonical[\s\S]*?currentStatus === "signup_pending"[\s\S]*?cancelManagedPendingSignupEverywhere[\s\S]*?result\[changed \? "cancelled" : "unchanged"\] \+= 1/,
  );
  assert.match(
    replicaReconciliation,
    /replicaStatus === "signup_pending"[\s\S]*?cancelManagedPendingSignupEverywhere[\s\S]*?return changed \? "cancelled" as const : "unchanged" as const/,
  );
  assert.match(
    teamSync,
    /lifecycleStatusForEvent\(event\) !== "signup_cancelled"[\s\S]*?cancelManagedPendingSignupEverywhere/,
  );
  assert.match(
    lifecycle,
    /case "signup_pending":[\s\S]*?return \[\];[\s\S]*?case "signup_cancelled":[\s\S]*?return \[\];/,
  );
});

test("les mutations agenda ont priorité sur les synchronisations automatiques", () => {
  const backend = read("lib/visioBookingGoogle.ts");
  const teamSync = backend.slice(
    backend.indexOf("export async function syncVisioTeamCalendarsToShared"),
    backend.indexOf("async function readFreeBusy"),
  );
  assert.match(backend, /TEAM_CALENDAR_MUTATION_LOCK_WAIT_MS = 250_000/);
  assert.match(backend, /TEAM_CALENDAR_MUTATION_LOCK_RETRY_MS = 1_000/);
  assert.match(backend, /TEAM_CALENDAR_MUTATION_PRIORITY_TTL_SECONDS = 300/);
  assert.match(
    backend,
    /function acquireTeamCalendarMutationLock\(\)[\s\S]*?acquireTeamCalendarMutationPriorityLock\(\)[\s\S]*?waitMs: TEAM_CALENDAR_MUTATION_LOCK_WAIT_MS,[\s\S]*?retryMs: TEAM_CALENDAR_MUTATION_LOCK_RETRY_MS,[\s\S]*?ignoreMutationPriority: true/,
  );
  assert.match(
    backend,
    /if \(!ignoreMutationPriority\)[\s\S]*?TEAM_CALENDAR_MUTATION_PRIORITY_KEY/,
  );
  assert.match(
    backend,
    /releaseTeamCalendarLockSafely\(mutationLock, "mutation"\)[\s\S]*?releaseTeamCalendarLockSafely\(priorityLock, "priority"\)/,
  );
  assert.match(teamSync, /acquireTeamCalendarSyncLock\(\)/);
  assert.doesNotMatch(teamSync, /acquireTeamCalendarMutationLock/);
  assert.equal(
    backend.match(/await acquireTeamCalendarMutationLock\(\)/g)?.length,
    3,
  );
});

test("le compte admin ouvre Google Agenda et les copies Google restent en lecture seule", () => {
  const page = read("app/dashboard/agenda/page.tsx");
  const client = read("app/dashboard/agenda/AgendaClient.tsx");
  const ui = read("app/dashboard/agenda/agenda.ui.tsx");
  const eventsRoute = read("app/api/calendar/events/route.ts");

  assert.match(page, /canOpenGoogleAgenda=\{role\.isAdmin\}/);
  assert.match(ui, /canOpenGoogleAgenda\s*\?\s*\(\s*<ResponsiveActionButton\s+desktopLabel=\{i18nT\("google_calendar"\)\}/);
  assert.match(ui, /title=\{i18nT\("open_google_calendar"\)\}/);
  for (const [locale, expectedLabel, expectedTitle, expectedAdminTitle] of [["fr-FR", "Google Agenda", "Ouvrir Google Agenda", "Admin — Attribution des rendez-vous"], ["en-GB", "Google Calendar", "Open Google Calendar", "Admin — Appointment assignment"]]) {
    const messages = JSON.parse(read(`messages/${locale}/agenda.json`));
    assert.equal(new IntlMessageFormat(messages.google_calendar, locale).format(), expectedLabel);
    assert.equal(new IntlMessageFormat(messages.open_google_calendar, locale).format(), expectedTitle);
    assert.equal(new IntlMessageFormat(messages.admin_appointment_assignment, locale).format(), expectedAdminTitle);
  }
  assert.match(ui, /canManageTeamAppointments\s*\?\s*\(\s*<button[\s\S]{0,300}?onClick=\{onOpenTeamAppointments\}\s+title=\{i18nT\("admin_appointment_assignment"\)\}/);
  assert.match(ui, /onClick=\{onOpenTeamAppointments\}/);
  assert.match(client, /https:\/\/calendar\.google\.com\/calendar\/u\/0\/r/);
  assert.match(client, /refreshGoogle/);
  assert.match(client, /isGoogleSyncedEvent\(event\)/);
  assert.match(eventsRoute, /Modifiez-le dans Google Agenda/);
  assert.match(eventsRoute, /Supprimez-le dans Google Agenda/);
});

test("la modale contient les deux choix et le parcours de confirmation", () => {
  const plugin = read("ops/wordpress-visio-booking/inrcy-visio-booking.php");
  const script = read("ops/wordpress-visio-booking/inrcy-visio-booking.js");
  const styles = read("ops/wordpress-visio-booking/inrcy-visio-booking.css");
  assert.match(plugin, /INRCY_VISIO_BOOKING_PUBLIC_OPTION/);
  assert.match(plugin, /inrcy_visio_booking_frontend_enabled/);
  assert.match(plugin, /inrcy_visio_test/);
  assert.match(plugin, /current_user_can\('manage_options'\)/);
  assert.match(script, /Réserver ma mise en route offerte/);
  assert.match(script, /Dès 4 h/);
  assert.doesNotMatch(script, /Dès demain/);
  assert.match(script, /Je choisirai plus tard/);
  assert.match(script, /Confirmer ce rendez-vous/);
  assert.match(script, /DAYS_PER_PAGE\s*=\s*6/);
  assert.match(script, /data-action="week-prev"/);
  assert.match(script, /data-action="week-next"/);
  assert.match(script, /Prévoyez <strong>30 à 45 minutes<\/strong>/);
  assert.match(script, /du lundi au samedi/);
  assert.match(script, /openBookingLinkFromHash/);
  assert.match(script, /inrcy-visio-reopen/);
  assert.match(script, /booking_completed/);
  assert.match(plugin, /trackingUrl.*visio-booking\/event/);
  assert.match(plugin, /logoUrl.*logo-inrcy-transparent\.png/);
  assert.match(plugin, /signupUrl.*home_url\('\/inscription\/'\)/);
  assert.match(plugin, /signupFormName.*INRCY_VISIO_BOOKING_FORM_NAME/);
  assert.match(script, /inrcy-visio-brand[^\n]+<span>iNrCy<\/span>/);
  assert.match(script, /rendez-vous aura lieu avec <strong>un membre de l’équipe iNrCy<\/strong>/);
  assert.match(script, /Bien préparer votre rendez-vous/);
  assert.match(script, /de préférence sur un ordinateur/);
  assert.match(script, /identifiants de vos canaux existants/);
  assert.match(script, /ne nous communiquez jamais vos mots de passe/);
  assert.doesNotMatch(script, /booking\.assignedTo/);
  assert.match(styles, /\.inrcy-visio-preparation\s*\{/);
  assert.match(styles, /grid-template-columns:\s*repeat\(6,\s*minmax\(0,\s*1fr\)\)/);
  assert.match(styles, /@media \(max-width: 620px\)[\s\S]*?grid-template-columns:\s*repeat\(3,\s*minmax\(0,\s*1fr\)\)/);
  assert.match(styles, /\.inrcy-visio-dialog\s*\{[\s\S]*?overflow:\s*hidden/);
  assert.match(
    styles,
    /@media \(max-width: 620px\)[\s\S]*?\.inrcy-visio-overlay\s*\{[\s\S]*?align-items:\s*center/,
  );
  assert.match(script, /submit_success\.inrcyVisioBooking/);
});

test("le bandeau de mise en route reste public sur tout le site et conserve le parcours agenda", () => {
  const plugin = read("ops/wordpress-visio-booking/inrcy-visio-booking.php");
  const script = read("ops/wordpress-visio-booking/inrcy-visio-booking.js");
  const styles = read("ops/wordpress-visio-booking/inrcy-visio-booking.css");

  assert.match(plugin, /add_action\('wp_enqueue_scripts', 'inrcy_visio_booking_enqueue_assets'/);
  assert.doesNotMatch(plugin, /is_page\s*\(/);
  assert.match(script, /showReopenButton\(\);/);
  assert.match(script, /Offerte • 30 à 45 min/);
  assert.match(script, /if \(currentToken\)[\s\S]*?openDialog\(currentToken, "reopen"\)/);
  assert.match(script, /goToSignup\(\)/);
  assert.match(script, /window\.location\.assign\(destination\.toString\(\)\)/);
  assert.match(script, /sessionStorage\.setItem\(BOOKING_TOKEN_STORAGE_KEY, token\)/);
  assert.match(script, /sessionStorage\.getItem\(BOOKING_TOKEN_STORAGE_KEY\)/);
  assert.match(script, /rememberCompletedBooking\(\)/);
  assert.match(script, /localStorage\.setItem\([\s\S]*BOOKING_COMPLETED_STORAGE_KEY/);
  assert.match(script, /showConfirmation\(booking\)[\s\S]*rememberCompletedBooking\(\)/);
  assert.match(styles, /\.inrcy-visio-reopen\s*\{[\s\S]*position:\s*fixed/);
});

test("le tunnel de réservation est suivi sans exposer les e-mails au navigateur", () => {
  const route = read("app/api/public/visio-booking/event/route.ts");
  const policy = read("lib/visioBookingFunnel.ts");
  const migration = read("supabase/migrations/20260917075100_visio_booking_funnel_events.sql");
  assert.match(route, /verifyVisioBookingToken/);
  assert.match(route, /rejectUntrustedVisioOrigin/);
  assert.match(policy, /prospect_user_id:\s*input\.claims\.sub/);
  assert.doesNotMatch(policy, /claims\.email/);
  assert.match(migration, /enable row level security/);
  assert.match(migration, /revoke all.*anon, authenticated/);
});

test("le même seuil de quatre heures protège la disponibilité et la confirmation", () => {
  const backend = read("lib/visioBookingGoogle.ts");
  const policy = read("lib/visioBookingPolicy.ts");
  assert.match(policy, /VISIO_BOOKING_MINIMUM_LEAD_HOURS\s*=\s*4/);
  assert.match(backend, /getVisioAvailability[\s\S]*?isAllowedVisioStart\(\{ start, now, horizonDays \}\)/);
  assert.match(backend, /bookVisioSlot[\s\S]*?isAllowedVisioStart\(\{ start, now, horizonDays \}\)/);
  assert.doesNotMatch(backend, /INRCY_VISIO_MINIMUM_LEAD_DAYS/);
});

test("l’attribution équipe est privée, auditée et silencieuse pour le professionnel", () => {
  const backend = read("lib/visioBookingGoogle.ts");
  const access = read("lib/visioTeamAccess.ts");
  const route = read("app/api/internal/visio-booking/appointments/route.ts");
  const resendRoute = read("app/api/internal/visio-booking/appointments/resend-link/route.ts");
  const page = read("app/equipe/agenda/TeamAgendaClient.tsx");
  const agenda = JSON.parse(read("messages/fr-FR/agenda.json"));
  const adminHome = read("app/dashboard/admin/page.tsx");

  assert.match(access, /getVisioTeamAllowedEmails/);
  assert.match(access, /ADMIN_USER_IDS/);
  assert.match(access, /profile\?\.role === "admin"/);
  assert.match(access, /Accès réservé à l’équipe iNrCy/);
  assert.match(route, /requireVisioTeamApi/);
  assert.match(route, /sec-fetch-site/);
  assert.match(route, /reassignVisioTeamAppointment/);
  assert.match(route, /rescheduleVisioTeamAppointment/);
  assert.match(route, /export async function PATCH/);
  assert.match(route, /newStartLocal/);
  assert.match(route, /appointmentIdentity/);
  assert.match(route, /appointmentStart/);
  assert.match(route, /syncVisioSharedCalendarToInrCalendar/);
  assert.match(resendRoute, /requireVisioTeamApi/);
  assert.match(resendRoute, /resendVisioBookingLink/);
  assert.match(resendRoute, /deliveryKey/);
  assert.match(resendRoute, /sec-fetch-site/);
  assert.match(route, /inrCalendarSynced/);
  assert.match(route, /syncInrCalendarAfterMutation\(\s*"reassignment",\s*result\.appointment\.start/);
  assert.match(route, /visio_team_assignment_not_confirmed/);
  assert.match(page, /payload\.appointment\.currentMemberId !== target\.id/);
  assert.match(page, /payload\.inrCalendarSynced === false/);
  assert.match(page, /void loadAppointments\(false, true\)/);
  assert.doesNotMatch(route, /pastDays:\s*7/);
  assert.match(route, /futureDays:\s*14/);
  assert.match(backend, /visioTeamAgendaWindow\(now, futureDays\)/);
  assert.match(route, /searchParams\.get\("refresh"\) === "1"/);
  assert.match(route, /refresh,/);
  assert.match(backend, /moveCalendarEventWithoutUpdates/);
  assert.match(backend, /identity: appointmentIdentity\(event\)/);
  assert.match(backend, /resolveActiveTeamAppointmentMirror/);
  assert.match(backend, /appointmentIdentity\(event\) !== identity/);
  assert.match(backend, /eventOrganizerMatchesMember\(event, member\)/);
  assert.match(backend, /appointmentIdentity\(event\) === referenceIdentity/);
  assert.match(backend, /findBookingCompanions/);
  assert.match(backend, /cancelCalendarEventWithoutUpdates/);
  assert.match(backend, /targetUsesPublicCalendar/);
  assert.match(backend, /memberUsesPublicCalendar/);
  assert.match(backend, /teamCalendarExternalAttendees/);
  assert.match(backend, /sourceCalendarIsOrganizer/);
  assert.match(backend, /sendUpdates:\s*"none"/);
  assert.match(backend, /publicOrganizerPreserved:\s*isBooking/);
  assert.match(backend, /notificationsSent:\s*false/);
  assert.match(backend, /type:\s*"appointment_reassigned"/);
  assert.match(backend, /type:\s*"appointment_rescheduled"/);
  assert.doesNotMatch(backend, /patchCalendarEventWithUpdates/);
  assert.match(backend, /sendUpdates=\$\{sendUpdates\}/);
  assert.match(backend, /buildTimedEventSchedule/);
  assert.match(backend, /previousEndMs - previousStartMs/);
  assert.match(backend, /rescheduleAutomaticBooking/);
  assert.match(backend, /rescheduleCalendarAppointment/);
  assert.match(backend, /convertPendingSignupToScheduledAppointment/);
  assert.match(backend, /"appointment_scheduled_from_signup"/);
  assert.match(backend, /resendVisioBookingLink/);
  assert.match(backend, /VISIO_BOOKING_MANUAL_RESEND_SCOPE/);
  assert.match(backend, /completeExecutionIdempotencyLockOrThrow/);
  assert.match(backend, /type:\s*"appointment_link_resent"/);
  assert.match(backend, /hasAutomaticGoogleCalendarReminders/);
  assert.match(page, /Jimmy|member\.name/);
  assert.match(page, /privacy: t\("team_privacy"\)/);
  assert.match(agenda.team_privacy, /Une invitation unique est envoyée/);
  assert.match(page, /resend: t\("team_resend"\)/);
  assert.match(agenda.team_resend, /Renvoyer le lien/);
  assert.match(page, /confirmInrcy/);
  assert.match(page, /resendPrompt: t\("team_resend_prompt"\)/);
  assert.match(agenda.team_resend_prompt, /aucun rappel automatique/i);
  assert.match(page, /period: t\("team_period"\)/);
  assert.match(agenda.team_period, /Aujourd’hui et les 14 prochains jours/);
  assert.match(page, /appointments\?refresh=1/);
  assert.doesNotMatch(page, /currentMemberId:\s*target\.id/);
  assert.match(page, /appointmentIdentity: appointment\.identity/);
  assert.match(page, /appointmentStart: appointment\.start/);
  assert.match(page, /type="datetime-local"/);
  assert.match(page, /changeDate: t\("team_change_date"\)/);
  assert.match(agenda.team_change_date, /Modifier date \/ heure/);
  assert.match(page, /duration: t\("team_duration"\)/);
  assert.match(agenda.team_duration, /Durée conservée/);
  assert.doesNotMatch(page, /window\.confirm/);
  assert.match(adminHome, /href:\s*"\/equipe\/agenda"/);
  assert.match(adminHome, /Attribution des rendez-vous/);
});
