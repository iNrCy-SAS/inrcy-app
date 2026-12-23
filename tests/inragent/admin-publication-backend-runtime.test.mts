import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import ts from 'typescript';
import { runtimeModules } from './runtime-module-loader.mts';
import { sanitizeInrAgentAutomationSettings, sanitizeInrAgentSettings, automationSettingsToDbRow } from '../../lib/inrAgentSettings.ts';
import { buildInrAgentEditorialPlan } from '../../lib/inrAgentEditorialPlanning.ts';
import { inrAgentPublicationMediaAt } from '../../lib/inrAgentEditorialMediaPolicy.ts';
import * as policy from '../../lib/inrAgentAdminPublishPolicy.ts';
import { INR_AGENT_MEDIA_REFERENCES_KEY, inrAgentReferenceStoragePath, inrAgentReferencesSignature, type InrAgentMediaReferences } from '../../lib/inrAgentMediaReferences.ts';
import { selectInrAgentMediaEngine, readInrAgentMediaEngineSelection } from '../../lib/inrAgentMediaEngines.ts';
import { buildInrAgentMediaGenerationRequest } from '../../lib/inrAgentMediaRequest.ts';
import { resolveInrAgentMediaMix } from '../../lib/inrAgentMediaMix.ts';

// The fixture models arbitrary PostgREST rows and deliberately malformed JSON at its boundary.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Row = Record<string, any>;
const accountId = '11111111-1111-4111-8111-111111111111';
const actorId = '22222222-2222-4222-8222-222222222222';
const actionId = '33333333-3333-4333-8333-333333333333';
const optIn = { version: 1, id: '44444444-4444-4444-8444-444444444444', enabledAt: '2026-11-14T00:00:00.000Z' };
const marker = { version: 1, optInId: optIn.id, accountId, preparedAt: '2026-11-14T00:01:00.000Z' };
const publish = () => sanitizeInrAgentAutomationSettings('publish', { enabled: true, frequency: 'daily', validationMode: 'admin_automatic_publish',
  allowedChannels: ['facebook'], metadata: { adminPublishOptIn: structuredClone(optIn) } });
const source = () => ({ id: actionId, user_id: accountId, automation_key: 'publish', action_type: 'publication', target_tool: 'booster',
  status: 'scheduled', validation_required: false, execution_policy: 'automatic_after_settings', validated_at: null,
  payload: { adminAutomaticPublish: structuredClone(marker) }, metadata: { adminAutomaticPublish: structuredClone(marker) } });
const scheduled = () => ({ id: actionId, user_id: accountId, automation_key: 'publish', action_type: 'publication', target_tool: 'booster', source: 'automatic',
  title: 'Publication de test', summary: 'Fixture isolée', status: 'scheduled', scheduled_at: '2026-11-13T00:00:00.000Z', updated_at: new Date().toISOString(), attempt_count: 0,
  channels: ['facebook'], payload: { kind: 'manual_publish_schedule', sourceActionId: actionId, adminAutomaticPublish: structuredClone(marker),
    publishPayload: { source: 'inr_agent', channels: ['facebook'], postByChannel: { facebook: { title: 'Fixture', content: 'Contenu de test' } } } } });

function database(edition: 'basic' | 'standard' | 'premium' = 'basic') {
  const subscription = { edition };
  const tables: Record<string, Row[]> = {
    profiles: [{ user_id: accountId, role: 'admin' }, { user_id: actorId, role: 'admin' }],
    inr_agent_settings: [{ user_id: accountId, global_enabled: true, timezone: 'Europe/Paris', tone: 'professional' }],
    inr_agent_automation_settings: [automationSettingsToDbRow(accountId, 'publish', publish())],
    inr_agent_actions: [source()], inr_agent_scheduled_actions: [scheduled()],
  };
  const reads: string[] = [], writes: Array<{ table: string; patch: Row }> = [];
  const referenceFiles = new Map<string, Buffer>(), referenceDownloads: string[] = [];
  let onClaim: (() => void) | undefined;
  const contains = (actual: Row[string], expected: Row[string]): boolean => expected && typeof expected === 'object'
    ? actual != null && Object.entries(expected).every(([key, value]) => contains(actual[key], value)) : actual === expected;
  const client = {
    storage: { from(bucket: string) {
      assert.equal(bucket, 'inrcy-pro-media');
      return { download: async (path: string) => {
        referenceDownloads.push(path);
        const bytes = referenceFiles.get(path);
        return { data: bytes ? new Blob([Uint8Array.from(bytes)]) : null, error: null };
      } };
    } },
    from(table: string) {
      let patch: Row | undefined;
      let inserted: Row[] | undefined;
      let deleted = false;
      const filters: Array<(row: Row) => boolean> = [];
      const valueAt = (row: Row, key: string): Row[string] => key.includes('->')
        ? key.split(/->>?/).reduce((value, part) => value?.[part], row) ?? null : row[key];
      const run = (single = false) => {
        if (inserted) {
          for (const value of inserted) {
            const index = (tables[table] || []).findIndex(row => value.id && row.id === value.id);
            if (index >= 0) tables[table][index] = structuredClone(value);
            else (tables[table] ||= []).push(structuredClone(value));
          }
          writes.push({ table, patch: { inserted } });
          return { data: structuredClone(single ? inserted[0] : inserted), error: null };
        }
        const rows = (tables[table] || []).filter(row => filters.every(filter => filter(row)));
        if (deleted) { tables[table] = (tables[table] || []).filter(row => !rows.includes(row)); writes.push({ table, patch: { deleted: rows } }); }
        if (patch) {
          writes.push({ table, patch });
          for (const row of rows) Object.assign(row, structuredClone(patch));
          if (table === 'inr_agent_scheduled_actions' && patch.status === 'running') onClaim?.();
        } else reads.push(table);
        return { data: structuredClone(single ? rows[0] ?? null : rows), error: null };
      };
      const query = {
        select() { return this; }, order() { return this; }, limit() { return this; },
        update(value: Row) { patch = value; return this; },
        insert(value: Row | Row[]) { inserted = Array.isArray(value) ? value : [value]; return this; },
        upsert(value: Row | Row[]) { return this.insert(value); },
        delete() { deleted = true; return this; },
        eq(key: string, value: unknown) { filters.push(row => valueAt(row, key) === value); return this; },
        in(key: string, values: unknown[]) { filters.push(row => values.includes(valueAt(row, key))); return this; },
        is(key: string, value: unknown) { filters.push(row => (valueAt(row, key) ?? null) === value); return this; },
        not(key: string, operator: string, value: unknown) {
          filters.push(row => operator === 'in'
            ? !String(value).slice(1, -1).split(',').map(item => item.replaceAll('"', '')).includes(valueAt(row, key))
            : operator === 'cs' ? !contains(valueAt(row, key), typeof value === 'string' ? JSON.parse(value) : value) : valueAt(row, key) !== value); return this;
        },
        lt(key: string, value: Row[string]) { filters.push(row => row[key] < value); return this; },
        lte(key: string, value: Row[string]) { filters.push(row => row[key] <= value); return this; },
        gte(key: string, value: Row[string]) { filters.push(row => row[key] >= value); return this; },
        contains(key: string, value: Row[string]) { filters.push(row => contains(row[key], value)); return this; },
        async maybeSingle() { return run(true); }, async single() { return run(true); },
        then(resolve: (value: ReturnType<typeof run>) => unknown) { return Promise.resolve(run()).then(resolve); },
      };
      return query;
    },
    async rpc(name: string, args: Row) {
      if (name === 'inrcy_recover_publication_revisions') {
        assert.equal(args.p_limit, 100); assert.equal(typeof args.p_dry_run, 'boolean');
        return { data: { recovered: 0 }, error: null };
      }
      if (name === 'inrcy_inr_agent_publication_plan_rights') {
        assert.equal(args.p_user_id, accountId);
        return { data: [{ can_use_high_frequency: subscription.edition === 'premium',
          can_publish_without_validation: subscription.edition !== 'basic' }], error: null };
      }
      if (name === 'inrcy_patch_app_event_payload') {
        const event = (tables.app_events || []).find(row => row.id === args.p_event_id && row.user_id === args.p_user_id && row.type === args.p_event_type);
        if (!event) return { data: null, error: null };
        event.payload = { ...event.payload, ...structuredClone(args.p_patch) };
        writes.push({ table: 'app_events', patch: { payload: structuredClone(event.payload) } });
        return { data: structuredClone(event.payload), error: null };
      }
      assert.equal(name, 'inrcy_save_inr_agent_settings');
      tables.inr_agent_settings = [structuredClone(args.p_global)];
      tables.inr_agent_automation_settings = structuredClone(args.p_automations);
      writes.push({ table: 'settings-rpc', patch: args });
      return { data: null, error: null };
    },
  };
  return { client, subscription, tables, reads, writes, referenceFiles, referenceDownloads, onClaim(callback: () => void) { onClaim = callback; } };
}

function modules(db: ReturnType<typeof database>, extra: Record<string, unknown> = {}) {
  return runtimeModules({
    '@/lib/supabaseAdmin': { supabaseAdmin: db.client }, '@/lib/supabaseServer': {},
    'next/server': { NextResponse: { json: (value: unknown, init?: ResponseInit) => Response.json(value, init) }, after() {} },
    '@/lib/cronAuth': { isAuthorizedCronRequest: () => true, getAppOriginFromRequest: () => 'http://isolated.test', buildInternalCronHeaders: () => ({ 'Content-Type': 'application/json' }) },
    '@/lib/notificationWriter': { insertNotificationOnce: async () => ({ inserted: true }) },
    '@/lib/accountSubscriptionAccess': { getActiveSubscriptionAccountIds: async (ids: string[]) => new Set(ids) },
    '@/lib/dashboardEditionServer': { getDashboardEditionsForAccountIds: async (ids: string[]) => new Map(ids.map(id => [id, 'premium'])), getDashboardEditionForAuthUser: async () => 'premium' },
    ...extra,
  });
}

test('admin options preserve manual defaults and never reactivate legacy automatic_publish', () => {
  const defaults = sanitizeInrAgentSettings(null);
  assert.equal(defaults.globalEnabled, false); assert.equal(defaults.automations.publish.validationMode, 'notify_before_validation');
  assert.equal(defaults.automations.publish.frequency, 'weekly');
  assert.equal(sanitizeInrAgentAutomationSettings('publish', { validationMode: 'automatic_publish' as never }).validationMode, 'notify_before_validation');
  assert.equal(publish().validationMode, 'admin_automatic_publish');
  assert.equal(sanitizeInrAgentAutomationSettings('publish', { frequency: 'daily', validationMode: 'notify_before_validation' }).frequency, 'daily');
  for (const key of ['grow', 'loyalty', 'stats'] as const) {
    const sanitized = sanitizeInrAgentAutomationSettings(key, { frequency: 'daily', validationMode: 'admin_automatic_publish' });
    assert.notEqual(sanitized.frequency, 'daily'); assert.notEqual(sanitized.validationMode, 'admin_automatic_publish');
    for (const frequency of ['daily', 'five_times_weekly'] as const) {
      assert.notEqual(sanitizeInrAgentAutomationSettings(key, { frequency }).frequency, frequency);
      assert.deepEqual(policy.requestedInrAgentAdminOptions({ automations: { [key]: { frequency } } }), { highFrequency: true, automaticPublish: false, invalidModule: true });
    }
  }
  assert.equal(policy.requestedInrAgentAdminOptions({ frequency: 'five_times_weekly' }).highFrequency, true);
  assert.equal(policy.requestedInrAgentAdminOptions({ mode: 'admin_automatic_publish' }).automaticPublish, true);
});

test('five weekly slots keep their configured local weekdays and hours through the autumn clock change', () => {
  const scheduleSlots = [{ dayOfWeek: 0, time: '10:30' }, { dayOfWeek: 1, time: '07:00' }, { dayOfWeek: 2, time: '18:00' }, { dayOfWeek: 4, time: '12:30' }, { dayOfWeek: 6, time: '09:30' }];
  const local = new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/Paris', weekday: 'short', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
  for (const slots of [scheduleSlots, []]) {
    const automation = sanitizeInrAgentAutomationSettings('publish', { ...publish(), frequency: 'five_times_weekly', planningHorizonDays: 7, metadata: { scheduleSlots: slots } });
    const plan = buildInrAgentEditorialPlan({ automation, timezone: 'Europe/Paris', now: new Date('2026-10-19T00:00:00Z') });
    assert.deepEqual(plan.map(slot => local.format(new Date(slot.scheduledFor))), slots.length
      ? ['Mon 07:00', 'Tue 18:00', 'Thu 12:30', 'Sat 09:30', 'Sun 10:30'] : ['Mon 09:00', 'Tue 09:00', 'Wed 09:00', 'Thu 09:00', 'Fri 09:00']);
  }
});

for (const now of ['2026-03-25T00:00:00Z', '2026-10-21T00:00:00Z']) for (const horizon of [7, 15, 30] as const) {
  test(`daily makes one local 09:00 slot per day across DST ${now}, horizon ${horizon}`, () => {
    const automation = { ...publish(), planningHorizonDays: horizon, publicationMediaTypes: { singleImage: true as const, video: true, carousel: true },
      metadata: { scheduleSlots: [{ dayOfWeek: 2, time: '08:00' }, { dayOfWeek: 5, time: '13:00' }] } };
    const plan = buildInrAgentEditorialPlan({ automation, timezone: 'Europe/Paris', now: new Date(now) });
    assert.equal(plan.length, horizon); assert.equal(new Set(plan.map(slot => slot.slotKey)).size, horizon);
    const local = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Paris', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
    const dates = plan.map(slot => Object.fromEntries(local.formatToParts(new Date(slot.scheduledFor)).map(part => [part.type, part.value])));
    assert.equal(new Set(dates.map(parts => `${parts.year}-${parts.month}-${parts.day}`)).size, horizon);
    dates.forEach(parts => { assert.equal(parts.hour, '09'); assert.equal(parts.minute, '00'); });
    plan.forEach((slot, index) => {
      const parts = dates[index];
      const ordinal = Math.floor((Date.UTC(+parts.year, +parts.month - 1, +parts.day) - Date.UTC(2020, 0, 1)) / 86400000) + 1;
      assert.deepEqual({ mediaKind: slot.mediaKind, imageCount: slot.imageCount, ...(slot.videoDurationSeconds ? { videoDurationSeconds: slot.videoDurationSeconds } : {}) }, inrAgentPublicationMediaAt(ordinal, automation.publicationMediaTypes));
    });
    const later = buildInrAgentEditorialPlan({ automation, timezone: 'Europe/Paris', now: new Date(new Date(now).getTime() + 86400000) });
    for (const slot of later) { const prior = plan.find(candidate => candidate.slotKey === slot.slotKey); if (prior) assert.equal(slot.mediaKind, prior.mediaKind); }
  });
}

test('the same opt-in is checked fresh at each boundary; global OFF then ON never revives old provenance', async () => {
  const db = database(); const server = modules(db)<typeof import('../../lib/inrAgentAdminPublishServer.ts')>('lib/inrAgentAdminPublishServer.ts');
  const authorized = () => server.isInrAgentAdminScheduledPublicationAuthorized({ supabase: db.client, row: scheduled(), actorAuthUserId: actorId, isCron: false });
  assert.equal(await authorized(), true);
  for (const mutate of [
    () => { db.tables.profiles[0].role = 'user'; }, () => { db.tables.profiles[1].role = 'user'; },
    () => { db.tables.inr_agent_settings[0].global_enabled = false; }, () => { db.tables.inr_agent_automation_settings[0].enabled = false; },
    () => { db.tables.inr_agent_automation_settings[0].validation_mode = 'notify_before_validation'; },
    () => { db.tables.inr_agent_actions[0].metadata.adminAutomaticPublishManualReview = true; },
    () => { db.tables.inr_agent_actions[0].validated_at = '2026-11-14T00:02:00Z'; },
    () => { db.tables.inr_agent_actions[0].payload.adminAutomaticPublish.optInId = actorId; },
  ]) {
    const initial = structuredClone(db.tables); mutate(); assert.equal(await authorized(), false); Object.assign(db.tables, initial);
  }
  db.tables.inr_agent_settings[0].global_enabled = false; assert.equal(await authorized(), false);
  db.tables.inr_agent_settings[0].global_enabled = true;
  db.tables.inr_agent_automation_settings[0].metadata.adminPublishOptIn.id = actorId;
  assert.equal(await authorized(), false);
  assert.equal(policy.inrAgentAdminMarkerMatchesOptIn({ ...marker, preparedAt: '2026-11-13T00:00:00Z' }, optIn, accountId), false);
  assert.equal(policy.readInrAgentAdminAutomaticPublish({ ...marker, accountId: 'forged' }), null);
});

test('parking automatic content does not touch manually validated actions or jobs', async () => {
  const db = database(); const manualAction = { ...source(), id: actorId, execution_policy: 'manual_validation', validation_required: true, validated_at: '2026-11-13T12:00:00Z' };
  const manualJob = { ...scheduled(), id: actorId, source: 'manual' };
  db.tables.inr_agent_actions.push(structuredClone(manualAction)); db.tables.inr_agent_scheduled_actions.push(structuredClone(manualJob));
  const server = modules(db)<typeof import('../../lib/inrAgentAdminPublishServer.ts')>('lib/inrAgentAdminPublishServer.ts');
  await server.parkInrAgentAdminAutomaticPublications({ supabase: db.client, accountId, optInId: optIn.id });
  assert.equal(db.tables.inr_agent_actions[0].status, 'pending_validation'); assert.equal(db.tables.inr_agent_actions[0].validated_at, null);
  assert.equal(db.tables.inr_agent_scheduled_actions[0].status, 'cancelled');
  assert.deepEqual(db.tables.inr_agent_actions[1], manualAction); assert.deepEqual(db.tables.inr_agent_scheduled_actions[1], manualJob);
  const reads = db.reads.length;
  assert.equal(await server.isInrAgentAdminScheduledPublicationAuthorized({ supabase: db.client, row: manualJob, actorAuthUserId: 'ordinary-user', isCron: false }), true);
  assert.equal(db.reads.length, reads, 'manual jobs do not acquire the privileged automatic gate');
});

test('a temporary plan lookup failure leaves the automatic publication queued for another check', async () => {
  const db = database('premium');
  db.tables.profiles.forEach(row => { row.role = 'user'; });
  const worker = modules(db, { '@/lib/executionIdempotency': {}, '@/lib/mediaWorkspaceConsumption': {} })<typeof import('../../lib/inrAgentAdminPublishWorkerServer.ts')>('lib/inrAgentAdminPublishWorkerServer.ts');
  const result = await worker.guardInrAgentAdminBoosterPublication({
    supabase: { ...db.client, rpc: async () => ({ data: null, error: { message: 'temporary' } }) },
    accountId, isCron: true, body: { source: 'inr_agent', origin: { source: 'inr_agent', scheduledActionId: actionId } },
  });
  assert.equal(result.allowed, false);
  assert.equal(result.status, 503);
  assert.equal(db.tables.inr_agent_scheduled_actions[0].status, 'scheduled');
  assert.equal(db.writes.length, 0);
});

for (const revoke of ['before-selection', 'after-claim', 'none'] as const) test(`real scheduled cron blocks revocation ${revoke} before provider and preserves one-time dispatch`, async () => {
  const db = database();
  if (revoke === 'before-selection') db.tables.profiles[0].role = 'user';
  if (revoke === 'after-claim') db.onClaim(() => { db.tables.inr_agent_settings[0].global_enabled = false; });
  const route = modules(db)<typeof import('../../app/api/cron/inr-agent-scheduled-actions/route.ts')>('app/api/cron/inr-agent-scheduled-actions/route.ts');
  const calls: string[] = []; const originalFetch = globalThis.fetch;
  globalThis.fetch = async (url, init) => {
    calls.push(String(url)); assert.equal(String(url), 'http://isolated.test/api/booster/publish-now');
    const body = JSON.parse(String(init?.body));
    assert.ok(body.idempotencyKey); assert.equal(body.origin.source, 'inr_agent'); assert.equal(body.origin.scheduledActionId, actionId);
    return Response.json({ ok: true, accepted: true, queued: true, publicationId: 'fixture-publication' }, { status: 202 });
  };
  try {
    const response = await route.POST(new Request('http://isolated.test/api/cron/inr-agent-scheduled-actions'));
    assert.equal(response.status, 200); const payload = await response.json(); assert.equal(payload.editorialExpirationError, null);
    assert.equal(calls.length, revoke === 'none' ? 1 : 0, JSON.stringify(payload.results));
    assert.equal(db.tables.inr_agent_scheduled_actions[0].status, revoke === 'none' ? 'done' : 'cancelled');
    if (revoke !== 'none') assert.equal(db.tables.inr_agent_actions[0].status, 'pending_validation');
    await route.POST(new Request('http://isolated.test/api/cron/inr-agent-scheduled-actions'));
    assert.equal(calls.length, revoke === 'none' ? 1 : 0);
  } finally { globalThis.fetch = originalFetch; }
});

test('a lapsed plan cancels its automatic schedule once and preserves the content for manual review', async () => {
  const db = database('basic');
  db.tables.profiles.forEach(row => { row.role = 'user'; });
  const route = modules(db, {
    '@/lib/accountSubscriptionAccess': { getActiveSubscriptionAccountIds: async () => new Set() },
  })<typeof import('../../app/api/cron/inr-agent-scheduled-actions/route.ts')>('app/api/cron/inr-agent-scheduled-actions/route.ts');
  const request = (suffix = '') => route.POST(new Request('http://isolated.test/api/cron/inr-agent-scheduled-actions' + suffix));
  const publishedContent = structuredClone(db.tables.inr_agent_scheduled_actions[0].payload.publishPayload);

  const dryRun = await (await request('?dryRun=1')).json();
  assert.equal(dryRun.results[0].detail, 'automatic_authorization_revoked_dry_run');
  assert.equal(db.writes.length, 0);

  const first = await (await request()).json();
  assert.equal(first.results[0].detail, 'automatic_authorization_revoked');
  const job = db.tables.inr_agent_scheduled_actions[0];
  assert.equal(job.status, 'cancelled');
  assert.equal(job.attempt_count, 0);
  assert.deepEqual(job.payload.publishPayload, publishedContent);
  assert.equal(db.tables.inr_agent_actions[0].status, 'pending_validation');
  assert.equal(db.tables.inr_agent_actions[0].validation_required, true);
  assert.deepEqual((await (await request()).json()).results, []);
});

function settingsRoute(db: ReturnType<typeof database>, options: {
  impact?: boolean; firstCycle?: boolean; insufficientQuota?: boolean; reconciled?: string[];
  connectionFailure?: boolean; referenceStorage?: boolean; edition?: 'basic' | 'premium' | 'standard';
} = {}) {
  const connectionStates = Object.fromEntries(['site_web', 'gmb', 'facebook', 'instagram', 'linkedin', 'x', 'tiktok', 'youtube_shorts', 'pinterest', 'mails'].map(key => [key, { connected: true, requiresUpdate: false }]));
  return modules(db, {
    '@/lib/dashboardEditionServer': { getDashboardEditionForAuthUser: async () => options.edition ?? 'premium' },
    '@/lib/requireUser': { requireUser: async () => ({ authUserId: actorId, activeUserId: accountId }) },
    '@/lib/observability/withApi': { withApi: (handler: unknown) => handler },
    '@/lib/channelConnectionState': { getChannelConnectionStates: async () => {
      if (options.connectionFailure) throw new Error('Temporary connection lookup outage');
      return connectionStates;
    } },
    '@/lib/inrSearchProvisioning': { ensureSystemManagedInrSearch: async () => ({ inrSearch: { slug: 'fixture' } }) },
    '@/lib/inrSearchPublic': { getInrSearchPublicStatus: async () => ({ published: false }) },
    '@/lib/aiMediaGenerationQuota': { getAiMediaQuotaSnapshot: async () => {
      if (!options.insufficientQuota) throw new Error('No quota operation expected');
      return { image: { remaining: 0 }, video: { remaining: 0 } };
    } },
    '@/lib/inrAgentManualCreditAvailabilityServer': { getInrAgentManualPublishCreditAvailability: async () => ({ available: true }) },
    '@/lib/aiUsageQuota': { isAdminUserForAi: async () => false }, '@/lib/inrAgentMediaReferencesServer': options.referenceStorage
      ? runtimeModules()<typeof import('../../lib/inrAgentMediaReferencesServer.ts')>('lib/inrAgentMediaReferencesServer.ts')
      : { downloadInrAgentReferences: () => { throw new Error('No download expected'); } },
    '@/lib/inrAgentEditorialPlanServer': {
      analyzeInrAgentEditorialPlanChange: async ({ confirmPublicationSettings }: { confirmPublicationSettings?: boolean }) => ({
        requiresConfirmation: !!options.impact || confirmPublicationSettings === true,
        requiredImages: options.insufficientQuota ? 1 : 0, requiredVideos: 0, requiredVideoSeconds: 0,
        protectedUntil: options.firstCycle ? null : '2099-12-31T00:00:00Z',
      }),
      reconcileInrAgentEditorialPlan: async ({ automation }: { automation: ReturnType<typeof publish> }) => {
        options.reconciled?.push(automation.frequency);
        return { planned: 0 };
      },
    },
  })<typeof import('../../app/api/agent/settings/route.ts')>('app/api/agent/settings/route.ts');
}
const save = (route: ReturnType<typeof settingsRoute>, settings: unknown, extra = {}) => route.POST(new Request('http://isolated.test/api/agent/settings', {
  method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ settings, ...extra }),
}));

test('daily count writes reject malformed, conflicting and non-Premium requests before changing any setting', async () => {
  for (const raw of [
    { publicationsPerDay: 0 }, { publicationsPerDay: 4 }, { publicationsPerDay: '3' },
    { publicationsPerDay: 1, metadata: { publicationsPerDay: 3 } },
  ]) {
    const db = database('premium'), route = settingsRoute(db);
    const response = await save(route, { automations: { publish: { frequency: 'weekly', ...raw } } });
    assert.equal(response.status, 400);
    assert.equal((await response.json()).code, 'inr_agent_publications_per_day_invalid');
    assert.equal(db.writes.length, 0);
  }
  for (const edition of ['basic', 'standard', 'premium'] as const) for (const count of [2, 3]) for (const raw of [{ publicationsPerDay: count }, { metadata: { publicationsPerDay: count } }]) {
    if (edition === 'premium' && count === 2) continue;
    const db = database(edition); db.tables.profiles.forEach(row => { row.role = 'user'; });
    const response = await save(settingsRoute(db, { edition }), { automations: { publish: { frequency: 'weekly', ...raw } } });
    assert.equal(response.status, 403);
    assert.equal((await response.json()).code, 'INR_AGENT_ADMIN_OPTIONS_FORBIDDEN');
    assert.equal(db.writes.length, 0);
  }
});

test('Premium can save two distinct hours per publishing day; reloading and deferring retain the count', async () => {
  const db = database('premium'); db.tables.profiles.forEach(row => { row.role = 'user'; });
  const route = settingsRoute(db, { edition: 'premium', impact: true });
  const settings = publicationForm(); settings.automations.publish.validationMode = 'notify_before_validation';
  settings.automations.publish.publicationsPerDay = 2;
  settings.automations.publish.metadata = { ...settings.automations.publish.metadata, publicationsPerDay: 2,
    scheduleSlots: [{ dayOfWeek: 1, time: '08:00' }, { dayOfWeek: 1, time: '18:00' }] };
  const preview = await save(route, settings, { confirmPublicationSettings: true });
  assert.equal(preview.status, 409); assert.equal(db.writes.length, 0);
  assert.equal((await save(route, settings, { confirmPublicationSettings: true, editorialPlanApplyMode: 'next_cycle' })).status, 200);
  const active = db.tables.inr_agent_automation_settings.find(row => row.automation_key === 'publish')!;
  assert.equal(active.metadata.publicationsPerDay, 1, 'the current cycle remains unchanged');
  assert.equal(active.metadata.pendingEditorialSettings.publicationsPerDay, 2);
  const read = await (await route.GET(new Request('http://isolated.test/api/agent/settings'))).json();
  assert.equal(read.settings.automations.publish.publicationsPerDay, 2);
  assert.equal(read.settings.automations.publish.metadata.scheduleSlots.length, 2);
});

test('a stored multiple-publication calendar rechecks account rights at reconciliation and automatic execution', async () => {
  const db = database('premium'); db.tables.profiles.forEach(row => { row.role = 'user'; });
  const row = db.tables.inr_agent_automation_settings[0]; row.frequency = 'weekly'; row.metadata.publicationsPerDay = 2;
  const authorization = modules(db)<typeof import('../../lib/inrAgentAdminPublishServer.ts')>('lib/inrAgentAdminPublishServer.ts');
  const eligible = () => authorization.isInrAgentAdminAutomaticPublicationAuthorized({ supabase: db.client, accountId, isCron: true, marker });
  assert.equal(await eligible(), true);
  db.subscription.edition = 'standard';
  assert.equal(await eligible(), false, 'Standard automatic-publish rights do not grant multiple daily posts');
  const current = sanitizeInrAgentAutomationSettings('publish', { ...publish(), frequency: 'weekly', metadata: row.metadata, publicationsPerDay: 2 });
  await assert.rejects(editorialModule(db).reconcileInrAgentEditorialPlan({ supabase: db.client, userId: accountId, automation: current, timezone: 'Europe/Paris' }), /INR_AGENT_ADMIN_OPTIONS_FORBIDDEN/);
  const read = await (await settingsRoute(db, { edition: 'standard' }).GET(new Request('http://isolated.test/api/agent/settings'))).json();
  assert.equal(read.settings.automations.publish.publicationsPerDay, 1, 'the downgraded account cannot reuse the stored Premium count');
});

test('real plan impact includes daily-count and per-day-hour changes in the cycle decision and credit estimate', async () => {
  const db = database('premium'), now = new Date('2027-01-03T00:00:00Z');
  const current = sanitizeInrAgentAutomationSettings('publish', { ...publish(), frequency: 'weekly', validationMode: 'notify_before_validation' });
  const oldPlan = buildInrAgentEditorialPlan({ automation: current, timezone: 'Europe/Paris', now });
  db.tables.inr_agent_actions = oldPlan.map((slot, index) => ({ ...source(), id: 'existing-' + index,
    status: 'draft', execution_policy: 'manual_validation', validation_required: true, scheduled_for: slot.scheduledFor,
    metadata: { editorialPlan: true }, payload: { editorialPlan: slot } }));
  const server = editorialModule(db);
  for (const next of [
    sanitizeInrAgentAutomationSettings('publish', { ...current, publicationsPerDay: 3 }),
    sanitizeInrAgentAutomationSettings('publish', { ...current, metadata: { ...current.metadata, scheduleSlots: [{ dayOfWeek: 1, time: '11:00' }] } }),
  ]) {
    const impact = await server.analyzeInrAgentEditorialPlanChange({ supabase: db.client, userId: accountId,
      currentAutomation: current, nextAutomation: next, currentTimezone: 'Europe/Paris', nextTimezone: 'Europe/Paris', now });
    assert.equal(impact.requiresConfirmation, true, 'the real signature change triggers the timing choice without a client override');
    assert.equal(impact.affectedPublications, oldPlan.length);
    const nextPlan = buildInrAgentEditorialPlan({ automation: next, timezone: 'Europe/Paris', now });
    assert.equal(impact.requiredImages, nextPlan.reduce((count, slot) => count + slot.imageCount, 0));
    assert.equal(impact.requiredVideos, 0);
    assert.ok(impact.protectedUntil);
    assert.equal(db.writes.length, 0, 'previewing a choice does not consume quota or modify content');
  }
});

for (const count of [2, 3]) test(`the durable scheduled worker refuses ${count} daily publications after downgrade or without its paid entitlement`, async () => {
  const db = database('premium'); db.tables.profiles.forEach(row => { row.role = 'user'; });
  db.tables.inr_agent_automation_settings[0].frequency = 'weekly';
  db.tables.inr_agent_automation_settings[0].metadata.publicationsPerDay = count;
  let claims = 0;
  db.onClaim(() => { claims++; db.subscription.edition = 'standard'; });
  const route = modules(db)<typeof import('../../app/api/cron/inr-agent-scheduled-actions/route.ts')>('app/api/cron/inr-agent-scheduled-actions/route.ts');
  const originalFetch = globalThis.fetch; let providerCalls = 0;
  globalThis.fetch = async () => { providerCalls++; throw new Error('No publication is authorized after downgrade'); };
  try {
    assert.equal((await route.POST(new Request('http://isolated.test/api/cron/inr-agent-scheduled-actions'))).status, 200);
    assert.equal(providerCalls, 0);
    assert.equal(claims, count === 2 ? 1 : 0, 'three is denied before claiming without a paid entitlement');
    assert.equal(db.tables.inr_agent_scheduled_actions[0].status, 'cancelled');
    assert.equal(db.tables.inr_agent_actions[0].status, 'pending_validation');
    assert.equal(db.tables.inr_agent_actions[0].validation_required, true);
  } finally { globalThis.fetch = originalFetch; }
});

test('new publication selections receive the automatic preset on the server and survive unrelated saves', async () => {
  const db=database(), route=settingsRoute(db);
  const read=async()=> (await (await route.GET(new Request('http://isolated.test/api/agent/settings'))).json()).settings;
  const legacy=await read();
  assert.equal(legacy.automations.publish.publicationMediaMix,undefined);
  const ui=runtimeModules()<typeof import('../../app/dashboard/agent/_lib/agent.settings.ts')>('app/dashboard/agent/_lib/agent.settings.ts');
  const configs=ui.settingsToConfigs(legacy);
  const mix={singleImage:30,carousel3:20,carousel5:10,video8s:10,imageBank:30,librarySingle:0,libraryVideo:0};
  configs.publish.publicationMediaMix={...mix,singleImage:10,carousel5:25,video8s:15};
  const response=await save(route,ui.configsToSettings(legacy,configs));
  assert.equal(response.status,200,JSON.stringify(await response.clone().json()));
  const saved=await read();
  assert.deepEqual(ui.settingsToConfigs(saved).publish.publicationMediaMix,mix);
  assert.deepEqual(db.tables.inr_agent_automation_settings.find(r=>r.automation_key==='publish')!.metadata.publicationMediaMix,mix);
  const oldClient=structuredClone(saved);
  delete oldClient.automations.publish.publicationMediaMix;
  delete oldClient.automations.publish.metadata.publicationMediaMix;
  assert.equal((await save(route,oldClient)).status,200);
  assert.deepEqual((await read()).automations.publish.publicationMediaMix,mix);
  const legacyMix={singleImage:40,carousel3:30,carousel5:0,video8s:30,imageBank:0};
  db.tables.inr_agent_automation_settings.find(r=>r.automation_key==='publish')!.metadata.publicationMediaMix=legacyMix;
  const unchanged=await read();
  const currentMix={...legacyMix,librarySingle:0,libraryVideo:0};
  assert.deepEqual(unchanged.automations.publish.publicationMediaMix,currentMix);
  assert.equal((await save(route,unchanged)).status,200);
  assert.deepEqual((await read()).automations.publish.publicationMediaMix,currentMix);
  const edited=structuredClone(unchanged);
  const custom={...legacyMix,singleImage:35,video8s:35};
  edited.automations.publish.publicationMediaMix=edited.automations.publish.metadata.publicationMediaMix=custom;
  assert.equal((await save(route,edited)).status,200);
  assert.deepEqual((await read()).automations.publish.publicationMediaMix,{...currentMix,singleImage:70,carousel3:20,video8s:10});
  const writes=db.writes.length;
  for(const partial of [{...mix,singleImage:9},{...mix,video8s:15.5},null,{}]){
    const invalid=structuredClone(oldClient);
    invalid.automations.publish.publicationMediaMix=partial;
    const result=await save(route,invalid);
    assert.equal(result.status,400);
    assert.equal((await result.json()).code,'inr_agent_publication_media_mix_invalid');
  }
  assert.equal(db.writes.length,writes);
});

test('only an explicit selection enables original uploads and legacy tabs preserve the choice', async () => {
  const db=database(), route=settingsRoute(db);
  const read=async()=> (await (await route.GET(new Request('http://isolated.test/api/agent/settings'))).json()).settings;
  const ui=runtimeModules()<typeof import('../../app/dashboard/agent/_lib/agent.settings.ts')>('app/dashboard/agent/_lib/agent.settings.ts');
  const before=await read();
  const configs=ui.settingsToConfigs(before);
  const originals={singleImage:0,carousel3:0,carousel5:0,video8s:0,imageBank:0,librarySingle:50,libraryVideo:50};
  configs.publish.publicationMediaMix=originals;
  const saved=await save(route,ui.configsToSettings(before,configs));
  assert.equal(saved.status,200,JSON.stringify(await saved.clone().json()));
  const expected={...originals,librarySingle:90,libraryVideo:10};
  assert.deepEqual(ui.settingsToConfigs(await read()).publish.publicationMediaMix,expected);
  const old=await read();
  old.automations.publish.publicationMediaMix=old.automations.publish.metadata.publicationMediaMix={singleImage:100,carousel3:0,carousel5:0,video8s:0,imageBank:0};
  assert.equal((await save(route,old)).status,200);
  assert.deepEqual((await read()).automations.publish.publicationMediaMix,expected);
  const cleared={...expected,librarySingle:0,libraryVideo:0,singleImage:100};
  old.automations.publish.publicationMediaMix=old.automations.publish.metadata.publicationMediaMix=cleared;
  assert.equal((await save(route,old)).status,200);
  assert.deepEqual((await read()).automations.publish.publicationMediaMix,cleared);
});

for (const scenario of [
  { count: 1, consent: null, engine: 'veo-lite' },
  { count: 2, consent: 'veo-lite', engine: 'veo-lite' },
  { count: 3, consent: 'heygen-avatar', engine: null },
] as const) test(`reference consent survives UI serialization, API persistence and video normalization: ${scenario.count}/${scenario.consent}`, async () => {
  const db = database();
  const references: InrAgentMediaReferences = { version: 1, authorized: true, animationProviderConsent: scenario.consent,
    items: Array.from({ length: scenario.count }, (_, index) => ({ id: `55555555-5555-4555-8555-55555555555${index}`, name: `Personne ${index + 1}`, role: 'character', usage: 'required' })) };
  for (const item of references.items) db.referenceFiles.set(inrAgentReferenceStoragePath(accountId, item.id), Buffer.concat([Buffer.from([255, 216, 255]), Buffer.alloc(60)]));
  db.tables.inr_agent_automation_settings[0].metadata[INR_AGENT_MEDIA_REFERENCES_KEY] = structuredClone(references);
  db.tables.inr_agent_automation_settings[0].metadata.publicationMediaTypes = { singleImage: true, video: true, carousel: false };
  const route = settingsRoute(db, { referenceStorage: true });
  const read = await (await route.GET(new Request('http://isolated.test/api/agent/settings'))).json();
  const ui = runtimeModules()<typeof import('../../app/dashboard/agent/_lib/agent.settings.ts')>('app/dashboard/agent/_lib/agent.settings.ts');
  const configs = ui.settingsToConfigs(read.settings);
  assert.equal(configs.publish.mediaReferences?.animationProviderConsent, scenario.consent);
  configs.publish.publicationMediaTypes = { singleImage: true, video: true, carousel: false };
  const response = await save(route, ui.configsToSettings(read.settings, configs));
  assert.equal(response.status, 200, JSON.stringify(await response.clone().json()));
  const saved = (await response.json()).settings;
  assert.equal(saved.automations.publish.metadata[INR_AGENT_MEDIA_REFERENCES_KEY].animationProviderConsent, scenario.consent);
  assert.equal(saved.automations.publish.metadata[INR_AGENT_MEDIA_REFERENCES_KEY].authorizedBy, actorId);
  assert.equal(db.referenceDownloads.length, scenario.count);
  const server = runtimeModules()<typeof import('../../lib/inrAgentMediaReferencesServer.ts')>('lib/inrAgentMediaReferencesServer.ts');
  const loaded = await server.loadInrAgentMediaReferences({ supabase: db.client, accountId });
  const automaticSelection = selectInrAgentMediaEngine({ kind: 'video', seed: 'saved-reference-consent', format: 'story', durationSeconds: 8,
    references: loaded.images, animationProviderConsent: loaded.references.animationProviderConsent,
    available: { images: ['openai'], videos: ['veo-lite', 'heygen-avatar'] } });
  assert.equal(automaticSelection?.videoEngine ?? null, scenario.engine);
  const selection = automaticSelection ?? readInrAgentMediaEngineSelection({version:2,imageEngine:null,videoEngine:'heygen-avatar',videoResolution:'720p',reason:'reference_video'},'video');
  assert.ok(selection);
  const normalized = buildInrAgentMediaGenerationRequest({ requestId: `saved-reference-${scenario.count}`, idea: 'Présenter notre équipe', theme: 'services', kind: 'video',
    outputFormat: 'story', videoDurationSeconds: 8, mediaMix: resolveInrAgentMediaMix({ kind: 'video', theme: 'services', studioMediaPreferencePercent: 0, seed: 'consent', maxVideoDurationSeconds: 8 }),
    inspirationImages: loaded.images, identityConsent: loaded.references.authorized, identityReferenceSetId: 'saved-reference-set', animationProviderConsent: loaded.references.animationProviderConsent, engineSelection: selection });
  assert.equal(normalized.videoEngine, scenario.engine ?? 'heygen-avatar','the frozen historical consent remains readable without becoming a new automatic candidate');
  assert.equal(normalized.identityConsent, true);
  assert.equal(normalized.identityMode, scenario.count === 1 ? 'professional' : 'reference_team');
  assert.equal(normalized.teamVideoProviderConsent, scenario.consent);
  assert.equal(normalized.teamVideoVeoConsent, false);
  assert.equal(normalized.inspirationImages.length, scenario.count);
  const again = await save(route, saved);
  assert.equal(again.status, 200);
  assert.equal((await again.json()).settings.automations.publish.metadata[INR_AGENT_MEDIA_REFERENCES_KEY].animationProviderConsent, scenario.consent, 'ordinary save never changes provider consent');
});

test('the settings API rejects missing, unknown or forged group consent before downloading or persisting references', async () => {
  for (const consent of [null, 'heygen', 'HEYGEN-AVATAR', 'kling', 'veo-lite ', true]) {
    const db = database(), route = settingsRoute(db, { referenceStorage: true });
    const input = sanitizeInrAgentSettings(null);
    input.automations.publish.publicationMediaTypes = { singleImage: true, video: true, carousel: false };
    input.automations.publish.metadata[INR_AGENT_MEDIA_REFERENCES_KEY] = { version: 1, authorized: true, animationProviderConsent: consent,
      items: [0, 1].map(index => ({ id: `55555555-5555-4555-8555-55555555555${index}`, role: 'character', usage: 'required' })) };
    const response = await save(route, input);
    assert.equal(response.status, 400);
    assert.equal((await response.json()).code, 'inr_agent_reference_animation_consent_required');
    assert.equal(db.writes.length, 0);
    assert.equal(db.referenceDownloads.length, 0);
  }
});

test('a temporary connection lookup outage cannot erase preferences or block their save', async () => {
  const db = database(); const route = settingsRoute(db, { connectionFailure: true });
  const input = sanitizeInrAgentSettings({ globalEnabled: true, automations: {
    ...sanitizeInrAgentSettings(null).automations, publish: publish(),
  } });
  const response = await save(route, input);
  assert.equal(response.status, 200);
  const saved = (await response.json()).settings.automations.publish;
  assert.deepEqual(saved.allowedChannels, input.automations.publish.allowedChannels);
  const read = await route.GET(new Request('http://isolated.test/api/agent/settings'));
  assert.equal(read.status, 200);
  assert.deepEqual((await read.json()).settings.automations.publish.allowedChannels, saved.allowedChannels);
});

test('ineligible accounts cannot save restricted options through current or legacy fields', async () => {
  for (const raw of [{ frequency: 'daily' }, { mode: 'admin_automatic_publish' }, { automations: { publish: { frequency: 'daily' } } }, { automations: { grow: { validationMode: 'admin_automatic_publish' } } }]) {
    const db = database(); db.tables.profiles[0].role = 'user';
    const route = settingsRoute(db); const response = await save(route, raw);
    assert.equal(response.status, 403); assert.equal((await response.json()).code, 'INR_AGENT_ADMIN_OPTIONS_FORBIDDEN');
    assert.equal(db.writes.length, 0); assert.deepEqual([...new Set(db.reads)], ['profiles']);
  }
});

for (const edition of ['standard', 'premium', 'basic'] as const) {
  test(`non-admin ${edition}: saved cadence and validation follow the active account at read, write and execution`, async () => {
    const db = database(edition);
    db.tables.profiles.forEach(row => { row.role = 'user'; });
    const route = settingsRoute(db, { edition });
    const highFrequency = edition === 'premium';
    const automaticPublish = edition !== 'basic';
    const read = await (await route.GET(new Request('http://isolated.test/api/agent/settings'))).json();
    assert.deepEqual(read.publicationOptionAccess, { highFrequency, automaticPublish, maxPublicationsPerDay: highFrequency ? 2 : 1 });
    assert.equal(read.settings.automations.publish.frequency, highFrequency ? 'daily' : 'weekly');
    assert.equal(read.settings.automations.publish.validationMode, automaticPublish ? 'admin_automatic_publish' : 'notify_before_validation');
    const common = sanitizeInrAgentSettings({ globalEnabled: true, automations: { ...sanitizeInrAgentSettings(null).automations, publish: publish() } });
    const settings = common.automations.publish;
    for (const frequency of ['weekly', 'five_times_weekly', 'daily'] as const) {
      settings.frequency = frequency;
      for (const mode of ['notify_before_validation', 'admin_automatic_publish'] as const) {
        settings.validationMode = mode;
        const allowed = (frequency === 'weekly' || highFrequency) && (mode !== 'admin_automatic_publish' || automaticPublish);
        const response = await save(route, sanitizeInrAgentSettings(common));
        assert.equal(response.status, allowed ? 200 : 403, `${frequency}/${mode}`);
        if (!allowed) continue;
        const row = db.tables.inr_agent_automation_settings.find(entry => entry.automation_key === 'publish')!;
        assert.equal(row.frequency, frequency);
        assert.equal(row.validation_mode, mode);
        if (mode === 'admin_automatic_publish') assert.ok(policy.readInrAgentAdminPublishOptIn(row.metadata.adminPublishOptIn));
      }
    }
    const active = db.tables.inr_agent_automation_settings.find(row => row.automation_key === 'publish')!;
    Object.assign(active, { frequency: 'weekly', validation_mode: 'admin_automatic_publish', metadata: { adminPublishOptIn: optIn } });
    const server = modules(db)<typeof import('../../lib/inrAgentAdminPublishServer.ts')>('lib/inrAgentAdminPublishServer.ts');
    const eligible = () => server.isInrAgentAdminAutomaticPublicationAuthorized({ supabase: db.client, accountId, isCron: true, marker });
    assert.equal(await eligible(), automaticPublish);
    active.frequency = 'five_times_weekly';
    assert.equal(await eligible(), highFrequency);
    db.subscription.edition = 'basic';
    assert.equal(await eligible(), false);
  });
}

for (const edition of ['premium', 'standard'] as const) test(`${edition} settings mint their own opt-in, preserve it on an unchanged save, clear it on OFF and mint a new one on ON`, async () => {
  const db = database(); db.tables.inr_agent_automation_settings = []; db.tables.inr_agent_settings[0].global_enabled = false;
  const route = settingsRoute(db, { edition });
  const input = () => sanitizeInrAgentSettings({ globalEnabled: true, automations: { ...sanitizeInrAgentSettings(null).automations, publish: publish() } });
  const configured = input(); configured.globalEnabled = false; configured.automations.publish.enabled = false;
  assert.equal((await save(route, configured)).status, 200);
  const savedInactive = db.tables.inr_agent_automation_settings.find(row => row.automation_key === 'publish')!;
  assert.equal(db.tables.inr_agent_settings[0].global_enabled, false, 'saving a preference cannot enable the global scheduler');
  assert.equal(savedInactive.enabled, false, 'saving a preference cannot enable publication automation');
  assert.equal(savedInactive.validation_mode, 'admin_automatic_publish', 'the admin can configure validation before activation');
  assert.equal(savedInactive.metadata.adminPublishOptIn, undefined, 'an inactive preference never mints execution consent');
  const first = await save(route, input()); assert.equal(first.status, 200);
  const firstOptIn = db.tables.inr_agent_automation_settings.find(row => row.automation_key === 'publish')!.metadata.adminPublishOptIn;
  assert.ok(policy.readInrAgentAdminPublishOptIn(firstOptIn)); assert.notEqual(firstOptIn.id, optIn.id, 'a client opt-in UUID is never accepted');
  assert.equal((await save(route, input())).status, 200);
  assert.deepEqual(db.tables.inr_agent_automation_settings.find(row => row.automation_key === 'publish')!.metadata.adminPublishOptIn, firstOptIn);
  const off = input(); off.globalEnabled = false;
  assert.equal((await save(route, off)).status, 200);
  assert.equal(db.tables.inr_agent_settings[0].global_enabled, false);
  const disabled = db.tables.inr_agent_automation_settings.find(row => row.automation_key === 'publish')!;
  assert.equal(disabled.validation_mode, 'admin_automatic_publish', 'pausing preserves the selected preference for a later confirmed activation');
  assert.equal(disabled.metadata.adminPublishOptIn, undefined, 'pausing revokes automatic execution consent');
  assert.equal((await save(route, input())).status, 200);
  assert.notEqual(db.tables.inr_agent_automation_settings.find(row => row.automation_key === 'publish')!.metadata.adminPublishOptIn.id, firstOptIn.id);
});

function publicationForm() {
  return sanitizeInrAgentSettings({ globalEnabled: true, automations: {
    ...sanitizeInrAgentSettings(null).automations, publish: { ...publish(), frequency: 'weekly' },
  } });
}

for (const firstCycle of [false, true]) for (const mode of ['now', 'next_cycle'] as const) {
  test(`a publication form save waits for a decision before writes: ${firstCycle ? 'first' : 'active'} cycle, ${mode}`, async () => {
    const db = database(), reconciled: string[] = [];
    const route = settingsRoute(db, { firstCycle, reconciled });
    const next = publicationForm();
    const before = structuredClone(db.tables);
    const preview = await save(route, next, { confirmPublicationSettings: true });
    assert.equal(preview.status, 409);
    const { code, impact } = await preview.json();
    assert.equal(code, 'EDITORIAL_PLAN_CHANGE_CONFIRMATION_REQUIRED');
    assert.equal(impact.requiresConfirmation, true);
    assert.equal(impact.canDefer, true);
    assert.equal(impact.protectedUntil, firstCycle ? null : '2099-12-31T00:00:00Z');
    assert.equal(db.writes.length, 0);
    assert.deepEqual(db.tables, before);
    assert.equal(reconciled.length, 0);

    const response = await save(route, next, { confirmPublicationSettings: true, editorialPlanApplyMode: mode });
    assert.equal(response.status, 200);
    const body = await response.json();
    assert.equal(body.editorialPlanApplyMode, mode);
    assert.equal(body.editorialImpact.requiresConfirmation, true);
    assert.equal(db.writes.filter(write => write.table === 'settings-rpc').length, 1);
    const active = db.tables.inr_agent_automation_settings.find(row => row.automation_key === 'publish')!;
    const deferred = !firstCycle && mode === 'next_cycle';
    assert.equal(active.frequency, deferred ? 'daily' : 'weekly');
    assert.equal(active.metadata.pendingEditorialSettings?.frequency, deferred ? 'weekly' : undefined);
    assert.equal(active.metadata.editorialSettingsEffectiveAt, deferred ? impact.protectedUntil : undefined);
    assert.deepEqual(reconciled, firstCycle && mode === 'next_cycle' ? [] : [active.frequency]);
    if (firstCycle && mode === 'next_cycle') assert.equal(body.editorialPlan, null);
  });
}

test('insufficient credits block immediate generation but allow the first cycle to wait for the scheduler', async () => {
  const db = database(), reconciled: string[] = [];
  const route = settingsRoute(db, { firstCycle: true, insufficientQuota: true, reconciled });
  const next = publicationForm();
  const blocked = await save(route, next, { confirmPublicationSettings: true, editorialPlanApplyMode: 'now' });
  assert.equal(blocked.status, 409);
  const { code, impact } = await blocked.json();
  assert.equal(code, 'EDITORIAL_PLAN_QUOTA_INSUFFICIENT');
  assert.equal(impact.quotaAvailable, true);
  assert.equal(impact.quotaSufficient, false);
  assert.equal(db.writes.length, 0);
  const deferred = await save(route, next, { confirmPublicationSettings: true, editorialPlanApplyMode: 'next_cycle' });
  assert.equal(deferred.status, 200);
  assert.equal((await deferred.json()).editorialPlanApplyMode, 'next_cycle');
  assert.deepEqual(reconciled, []);
});

test('an ineligible current calendar cannot be deferred or silently replaced by an immediate save', async () => {
  const db = database('standard'), reconciled: string[] = [];
  db.tables.profiles.forEach(row => { row.role = 'user'; });
  const route = settingsRoute(db, { edition: 'standard', reconciled });
  const next = publicationForm();
  const blocked = await save(route, next, { confirmPublicationSettings: true, editorialPlanApplyMode: 'next_cycle' });
  assert.equal(blocked.status, 409);
  const { code, impact } = await blocked.json();
  assert.equal(code, 'EDITORIAL_PLAN_CHANGE_CONFIRMATION_REQUIRED');
  assert.equal(impact.canDefer, false);
  assert.equal(db.writes.length, 0);
  assert.equal(reconciled.length, 0);
  assert.equal((await save(route, next, { confirmPublicationSettings: true, editorialPlanApplyMode: 'now' })).status, 200);
  assert.deepEqual(reconciled, ['weekly']);
});

test('only a real reference change stamps a server revision, even if a client supplies its own', async () => {
  const db = database(), route = settingsRoute(db, { referenceStorage: true });
  const refs: InrAgentMediaReferences = { version: 1, authorized: true, items: [
    { id: '55555555-5555-4555-8555-555555555555', role: 'product', name: 'Produit', usage: 'required' },
  ] };
  db.referenceFiles.set(inrAgentReferenceStoragePath(accountId, refs.items[0].id), Buffer.concat([Buffer.from([255, 216, 255]), Buffer.alloc(60)]));
  db.tables.inr_agent_automation_settings[0].metadata[INR_AGENT_MEDIA_REFERENCES_KEY] = structuredClone(refs);
  const next = publicationForm();
  const metadata = next.automations.publish.metadata;
  metadata[INR_AGENT_MEDIA_REFERENCES_KEY] = refs;
  metadata.editorialMediaReferencesRevision = 'f'.repeat(64);
  const revision = () => createHash('sha256').update(inrAgentReferencesSignature(refs)).digest('hex');
  async function persist(mode: 'now' | 'next_cycle') {
    const response = await save(route, next, { confirmPublicationSettings: true, editorialPlanApplyMode: mode });
    assert.equal(response.status, 200);
    return db.tables.inr_agent_automation_settings.find(row => row.automation_key === 'publish')!.metadata;
  }
  assert.equal((await persist('now')).editorialMediaReferencesRevision, undefined, 'legacy references remain stable');
  refs.items[0].usage = 'inspiration';
  const delayed = await persist('next_cycle');
  assert.equal(delayed.editorialMediaReferencesRevision, undefined);
  assert.equal(delayed.pendingEditorialSettings.metadata.editorialMediaReferencesRevision, revision());
  const saved = await persist('now');
  assert.equal(saved.editorialMediaReferencesRevision, revision());
  refs.items[0].name = 'Nom modifié';
  assert.equal((await persist('now')).editorialMediaReferencesRevision, saved.editorialMediaReferencesRevision);
  refs.items = [];
  refs.authorized = false;
  const cleared = await persist('now');
  assert.equal(cleared.editorialMediaReferencesRevision, revision());
  assert.notEqual(cleared.editorialMediaReferencesRevision, saved.editorialMediaReferencesRevision);
});

test('next-cycle calendar deferral cannot defer revocation of automatic approval', async () => {
  const db = database(); const route = settingsRoute(db, { impact: true });
  const next = sanitizeInrAgentSettings({ globalEnabled: true, automations: { ...sanitizeInrAgentSettings(null).automations, publish: { ...publish(), frequency: 'weekly', validationMode: 'notify_before_validation' } } });
  const preview = await save(route, next, { confirmPublicationSettings: true });
  assert.equal(preview.status, 409);
  assert.equal(db.writes.length, 0);
  assert.equal(db.tables.inr_agent_scheduled_actions[0].status, 'scheduled');
  const response = await save(route, next, { confirmPublicationSettings: true, editorialPlanApplyMode: 'next_cycle' });
  assert.equal(response.status, 200);
  const active = db.tables.inr_agent_automation_settings.find(row => row.automation_key === 'publish')!;
  assert.equal(active.frequency, 'daily', 'the prior calendar remains until the chosen cutover');
  assert.equal(active.validation_mode, 'notify_before_validation'); assert.equal(active.metadata.adminPublishOptIn, undefined);
  assert.equal(db.tables.inr_agent_scheduled_actions[0].status, 'cancelled');
  assert.equal(db.tables.inr_agent_actions[0].status, 'pending_validation');
});

test('saving next-cycle preferences returns and reloads the requested nested schedule and ideas', async () => {
  const db = database(); const route = settingsRoute(db, { impact: true });
  const next = sanitizeInrAgentSettings({ globalEnabled: true, automations: {
    ...sanitizeInrAgentSettings(null).automations,
    publish: { ...publish(), frequency: 'twice_weekly', dayOfWeek: 2, time: '15:00', metadata: {
      scheduleSlots: [{ dayOfWeek: 2, time: '15:00' }, { dayOfWeek: 5, time: '17:00' }],
      publicationIdeas: ['The newly saved idea'],
    } },
  } });
  const response = await save(route, next, { editorialPlanApplyMode: 'next_cycle' });
  assert.equal(response.status, 200);
  const saved = (await response.json()).settings.automations.publish;
  assert.deepEqual(saved.metadata.scheduleSlots, next.automations.publish.metadata.scheduleSlots);
  assert.deepEqual(saved.metadata.publicationIdeas, ['The newly saved idea']);
  assert.equal(saved.metadata.editorialSettingsEffectiveAt, '2099-12-31T00:00:00Z');
  const reloaded = (await (await route.GET(new Request('http://isolated.test/api/agent/settings'))).json()).settings.automations.publish;
  assert.deepEqual(reloaded.metadata.scheduleSlots, saved.metadata.scheduleSlots);
  assert.deepEqual(reloaded.metadata.publicationIdeas, saved.metadata.publicationIdeas);
  const active = db.tables.inr_agent_automation_settings.find(row => row.automation_key === 'publish')!;
  assert.equal(active.frequency, 'daily', 'the execution schedule remains active until the cutover');
});

test('real automatic schedule route preserves its New York timezone and UTC date through a durable replay without human validation or duplicates', async () => {
  const db = database(); db.tables.inr_agent_scheduled_actions = [];
  const future = '2099-06-04T09:00:00.000Z';
  Object.assign(db.tables.inr_agent_actions[0], { status: 'prepared', scheduled_for: future, updated_at: '2026-11-14T00:02:00.000Z',
    target_channels: ['facebook'], payload: { adminAutomaticPublish: structuredClone(marker), editorialPlan: { scheduledFor: future, timezone: 'America/New_York' } } });
  let snapshots = 0, buildCalls = 0;
  const load = modules(db, {
    '@/lib/inrAgentRequest': { resolveInrAgentActionRequest: async () => ({ userId: accountId, authUserId: actorId, isCron: true,
      body: { actionId, executionSource: 'automatic', scheduledAt: '2099-07-01T12:00:00Z', timezone: 'Asia/Tokyo', scheduleSelections: [{ channel: 'facebook', scheduledAt: '2099-07-01T12:00:00Z' }] } }) },
    '@/lib/dashboardEditionServer': { getDashboardEditionForAccountId: async () => 'premium' },
    '@/lib/metaChannelRolloutServer': {}, '@/lib/observability/withApi': { withApi: (handler: unknown) => handler },
    '@/lib/observability/sentry': { captureApiException: (error: unknown) => { throw error; } },
    '@/lib/scheduledPublicationDedupe': { findSimilarScheduledPublication: async () => ({ duplicate: false }) },
    '@/lib/scheduledCampaignDedupe': {}, '@/lib/userFacingErrors': { getSimpleFrenchErrorMessage: (_error: unknown, fallback: string) => fallback },
    '@/app/api/booster/publish-now/publishNow.foundations': { normalizeTiktokPublicationSettings: () => null },
    '@/lib/inrAgentSchedulePayloadBuilder': { buildScheduledPayload: async () => { buildCalls++; return { actionType: 'publication', targetTool: 'booster', channels: ['facebook'],
      payload: { kind: 'manual_publish_schedule', sourceActionId: actionId, publishPayload: scheduled().payload.publishPayload } }; } },
    '@/lib/inrAgentScheduledMediaSnapshot': { snapshotAgentScheduledPublicationRows: async ({ rows }: { rows: Row[] }) => { snapshots++; return { rows, createdWorkspaceIds: [] }; } },
  });
  const route = load<typeof import('../../app/api/agent/actions/schedule/route.ts')>('app/api/agent/actions/schedule/route.ts');
  for (let attempt = 0; attempt < 2; attempt++) {
    const response = await route.POST(new Request('http://isolated.test/api/agent/actions/schedule', { method: 'POST' }));
    assert.equal(response.status, 200, JSON.stringify(await response.clone().json()));
  }
  assert.equal(buildCalls, 1); assert.equal(snapshots, 1); assert.equal(db.tables.inr_agent_scheduled_actions.length, 1);
  assert.equal(db.tables.inr_agent_actions[0].status, 'scheduled'); assert.equal(db.tables.inr_agent_actions[0].validated_at, null);
  assert.equal(db.tables.inr_agent_actions[0].validation_required, false);
  const job = db.tables.inr_agent_scheduled_actions[0];
  assert.equal(job.source, 'automatic'); assert.equal(job.scheduled_at, future, 'caller-supplied date and selections cannot replace the planned date');
  assert.equal(job.timezone, 'America/New_York', 'the server planning timezone wins over caller preferences and survives replay');
  assert.deepEqual(job.payload.adminAutomaticPublish, marker);
});

test('a non-admin collaborator cannot run or cancel an authorized automatic job; a revoked account is parked before execute-now', async () => {
  for (const revokedAccount of [false, true]) {
    const db = database(); db.tables.profiles[1].role = 'user';
    if (revokedAccount) db.tables.profiles[0].role = 'user';
    const initial = structuredClone(db.tables.inr_agent_scheduled_actions[0]);
    const route = modules(db, {
      '@/lib/requireUser': { requireUser: async () => ({ authUserId: actorId, activeUserId: accountId }) },
      '@/app/api/agent/actions/execute/route': { POST() { throw new Error('No real action execution'); } },
      '@/app/api/booster/publish-now/route': { POST() { throw new Error('No provider dispatch'); } },
      '@/lib/inrAssistantActionPreview': { scheduledPublicationFingerprint: () => 'fixture' },
    })<typeof import('../../app/api/agent/scheduled-actions/[id]/execute/route.ts')>('app/api/agent/scheduled-actions/[id]/execute/route.ts');
    const response = await route.POST(new Request('http://isolated.test/api/agent/scheduled-actions/fixture/execute', { method: 'POST', headers: { 'If-Match': initial.updated_at } }), { params: Promise.resolve({ id: actionId }) });
    assert.equal(response.status, 403);
    if (revokedAccount) {
      assert.equal(db.tables.inr_agent_scheduled_actions[0].status, 'cancelled');
      assert.equal(db.tables.inr_agent_actions[0].status, 'pending_validation');
    } else {
      assert.deepEqual(db.tables.inr_agent_scheduled_actions[0], initial);
      assert.equal(db.writes.length, 0);
    }
  }
});

function editorialModule(db: ReturnType<typeof database>) {
  return modules(db, {
    '@/lib/boosterGenerationContext': { getBoosterGenerationContext: async () => ({ profile: null, business: null, recentPublications: [] }) },
    '@/lib/inrAgentPublicationIdeaLifecycle': { releaseAbandonedInrAgentPublicationIdeas: async () => {}, loadInrAgentPublicationIdeas: async () => [], releaseInrAgentPublicationIdea: async () => {} },
    '@/lib/inrAgentValidationEmailDelivery': {},
  })<typeof import('../../lib/inrAgentEditorialPlanServer.ts')>('lib/inrAgentEditorialPlanServer.ts');
}

test('automatic scheduling retries the ready row without another generation and parks it after revocation', async () => {
  const db = database(); db.tables.inr_agent_actions[0].status = 'prepared'; db.tables.inr_agent_scheduled_actions = [];
  const server = editorialModule(db); const paths: string[] = [];
  const initial = structuredClone(db.tables.inr_agent_actions[0]); const originalFetch = globalThis.fetch;
  globalThis.fetch = async (url, init) => {
    paths.push(String(url)); assert.equal(String(url), 'http://isolated.test/api/agent/actions/schedule');
    const body = JSON.parse(String(init?.body)); assert.equal(body.executionSource, 'automatic'); assert.equal(body.actionId, actionId);
    return Response.json({ error: 'isolated scheduling failure' }, { status: 503 });
  };
  try {
    const args = { supabase: db.client, userId: accountId, origin: 'http://isolated.test', now: new Date('2026-11-14T00:02:00.000Z') };
    for (let attempt = 0; attempt < 2; attempt++) {
      assert.deepEqual(await server.scheduleReadyInrAgentAdminPublications(args),
        [{ actionId, status: 'retry', errorCode: 'INR_AGENT_SCHEDULE_UNAVAILABLE' }]);
      assert.deepEqual(await server.scheduleReadyInrAgentAdminPublications(args), []);
      args.now = new Date(args.now.getTime() + 5 * 60_000);
    }
    assert.equal(paths.length, 2);
    assert.deepEqual(db.tables.inr_agent_actions[0].payload, initial.payload);
    const { automaticScheduleRetry, ...metadata } = db.tables.inr_agent_actions[0].metadata;
    assert.deepEqual(metadata, initial.metadata);
    assert.match(automaticScheduleRetry.revision, /^[a-f0-9]{64}$/);
    assert.deepEqual(automaticScheduleRetry, { revision: automaticScheduleRetry.revision, attempts: 2,
      retryAt: '2026-11-14T00:22:00.000Z', errorCode: 'INR_AGENT_SCHEDULE_UNAVAILABLE', status: 503 });
    assert.equal(db.tables.inr_agent_actions[0].status, 'prepared');
    assert.ok(db.tables.inr_agent_actions[0].last_error);
    const retriedAction: Row = { ...initial, metadata: { ...initial.metadata, automaticScheduleRetry },
      last_error: db.tables.inr_agent_actions[0].last_error, updated_at: db.tables.inr_agent_actions[0].updated_at };
    assert.deepEqual(db.tables.inr_agent_actions[0], retriedAction);
    db.tables.profiles[0].role = 'user';
    assert.deepEqual(await server.scheduleReadyInrAgentAdminPublications(args), [{ actionId, status: 'parked' }]);
    assert.equal(paths.length, 2); assert.equal(db.tables.inr_agent_actions[0].status, 'pending_validation');
  } finally { globalThis.fetch = originalFetch; }
});

test('switching on admin automation never approves an old pending or refused publication', async () => {
  for (const status of ['pending_validation', 'refused', 'validated']) {
    const db = database(); const automation = { ...publish(), planningHorizonDays: 7 as const };
    const now = new Date('2026-11-14T00:00:00Z'); const first = buildInrAgentEditorialPlan({ automation, timezone: 'Europe/Paris', now })[0];
    const old = { ...source(), status, scheduled_for: first.scheduledFor, execution_policy: 'manual_validation', validation_required: true,
      validated_at: status === 'validated' ? '2026-11-13T23:00:00Z' : null, refused_at: status === 'refused' ? '2026-11-13T23:00:00Z' : null,
      target_channels: ['facebook'], payload: { postByChannel: { facebook: { content: 'Already prepared content' } }, editorialPlan: { ...first, state: 'ready' } },
      metadata: { editorialPlan: true, editorialState: 'ready' } };
    db.tables.inr_agent_actions = [structuredClone(old)];
    await editorialModule(db).reconcileInrAgentEditorialPlan({ supabase: db.client, userId: accountId, automation, timezone: 'Europe/Paris', now });
    const existing = db.tables.inr_agent_actions.find(row => row.id === actionId)!;
    assert.equal(existing.status, status); assert.equal(existing.validation_required, true); assert.equal(existing.execution_policy, 'manual_validation');
    assert.equal(existing.validated_at, old.validated_at); assert.deepEqual(existing.payload, old.payload);
    assert.equal(existing.metadata.adminAutomaticPublishManualReview, true);
    assert.equal(existing.metadata.adminAutomaticPublish, undefined);
    assert.equal(db.tables.inr_agent_actions.filter(row => row.scheduled_for === first.scheduledFor).length, 1, 'an old refusal cannot acquire an automatic replacement');
    assert.ok(db.tables.inr_agent_actions.filter(row => row.id !== actionId).every(row => row.status === 'draft' && row.validation_required === true && !row.metadata.adminAutomaticPublish));
  }
});

test('the real durable worker cancels after enqueue and keeps a terminal marker through role restoration', async () => {
  const db = database(); const parentId = '55555555-5555-4555-8555-555555555555', childId = '66666666-6666-4666-8666-666666666666';
  const body = { source: 'inr_agent', origin: { source: 'inr_agent', scheduledActionId: actionId } };
  db.tables.inr_agent_scheduled_actions[0].status = 'done'; db.tables.inr_agent_actions[0].status = 'completed';
  db.tables.app_events = [
    { id: parentId, user_id: accountId, type: 'publish_async_job', payload: { status: 'queued', channels: ['facebook'], channelEventIds: { facebook: childId },
      preparationRequest: body, parentIdempotencyLockId: 'isolated-parent-lock', finalPayloadBase: {} } },
    { id: childId, user_id: accountId, type: 'publish_async_channel', payload: { publication_id: parentId, channel: 'facebook', status: 'queued' } },
  ];
  let terminalCommits = 0;
  const load = modules(db, {
    '@/lib/executionIdempotency': { completeExecutionIdempotencyLockOrThrow: async () => { terminalCommits++; } },
    '@/lib/mediaWorkspaceConsumption': { syncPublicationWorkspaceContext: async () => {} },
  });
  const worker = load<typeof import('../../lib/inrAgentAdminPublishWorkerServer.ts')>('lib/inrAgentAdminPublishWorkerServer.ts');
  const args = { supabase: db.client, accountId, isCron: true, body, asyncPublicationId: parentId };
  assert.equal((await worker.guardInrAgentAdminBoosterPublication(args)).allowed, true);
  db.tables.profiles[0].role = 'user';
  const result = await worker.guardInrAgentAdminBoosterPublication(args);
  assert.equal(result.allowed, false); assert.equal(result.code, 'inr_agent_admin_authorization_revoked');
  const parent = db.tables.app_events.find(row => row.id === parentId)!;
  assert.equal(parent.type, 'publish'); assert.ok(parent.payload.inrAgentAuthorizationRevokedAt);
  const facebookResult = parent.payload.results.facebook;
  assert.equal(facebookResult.ok, false);
  assert.equal(facebookResult.retryable, false);
  const placementResults = Object.values(facebookResult.placements) as Row[];
  assert.equal(placementResults.length, 1);
  assert.equal(placementResults[0].code, 'inr_agent_admin_authorization_revoked');
  assert.equal(placementResults[0].retryable, false);
  assert.equal(terminalCommits, 1);
  assert.equal(db.tables.app_events.some(row => row.id === childId), false);
  db.tables.profiles[0].role = 'admin';
  assert.equal((await worker.guardInrAgentAdminBoosterPublication(args)).allowed, false, 'restoring a role cannot revive stopped durable work');
  assert.equal(terminalCommits, 1);
});

test('worker ownership comes from the scoped scheduled row; manual jobs and unscheduled human actions stay available', async () => {
  const db = database(); const worker = modules(db, { '@/lib/executionIdempotency': {}, '@/lib/mediaWorkspaceConsumption': {} })<typeof import('../../lib/inrAgentAdminPublishWorkerServer.ts')>('lib/inrAgentAdminPublishWorkerServer.ts');
  const args = { supabase: db.client, accountId, actorAuthUserId: actorId, isCron: false,
    body: { source: 'inr_agent', origin: { source: 'inr_agent', scheduledActionId: actionId }, isCron: true } };
  db.tables.profiles[1].role = 'user';
  assert.equal((await worker.guardInrAgentAdminBoosterPublication(args)).allowed, false, 'a body isCron flag grants no worker authority');
  assert.equal(db.writes.length, 0);
  db.tables.inr_agent_scheduled_actions[0].user_id = actorId;
  assert.equal((await worker.guardInrAgentAdminBoosterPublication({ ...args, isCron: true })).allowed, false, 'foreign scheduled rows cannot authorize this owner');
  assert.equal(db.writes.length, 0);
  db.tables.inr_agent_scheduled_actions[0].user_id = accountId; db.tables.inr_agent_scheduled_actions[0].source = 'manual';
  assert.equal((await worker.guardInrAgentAdminBoosterPublication(args)).allowed, true);
  assert.equal((await worker.guardInrAgentAdminBoosterPublication({ ...args, body: { source: 'inr_agent' } })).allowed, true);
  assert.equal((await worker.guardInrAgentAdminBoosterPublication({ ...args, body: { source: 'manual' } })).allowed, true);
});

test('publish-now invokes the real worker gate after durable hydration and before the provider path', async () => {
  const file = 'app/api/booster/publish-now/route.ts'; const text = readFileSync(new URL(`../../${file}`, import.meta.url), 'utf8');
  const sourceFile = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true);
  const declaration = sourceFile.statements.find(node => ts.isFunctionDeclaration(node) && node.name?.text === 'publishNowHandler');
  assert.ok(declaration && ts.isFunctionDeclaration(declaration) && declaration.body);
  const tryBlock = declaration.body.statements.find(ts.isTryStatement)!.tryBlock;
  const index = tryBlock.statements.findIndex(node => ts.isVariableStatement(node) && node.declarationList.declarations.some(item => item.name.getText(sourceFile) === 'agentAuthorization'));
  assert.ok(index > 0);
  const gateSource = tryBlock.statements.slice(index, index + 2).map(node => node.getText(sourceFile)).join('\n');
  assert.ok(text.indexOf('body = resolvedPreparation.body') < text.indexOf('const agentAuthorization'));
  assert.ok(text.indexOf('const agentAuthorization') < text.indexOf('const ingress = await enqueueBoosterPublication'));
  const code = ts.transpileModule(`async function gate(){${gateSource};return Response.json({providerWouldRun:true});}`, { compilerOptions: { target: ts.ScriptTarget.ES2022 } }).outputText;
  const db = database(); db.tables.profiles[0].role = 'user';
  const worker = modules(db, { '@/lib/executionIdempotency': {}, '@/lib/mediaWorkspaceConsumption': {} })<typeof import('../../lib/inrAgentAdminPublishWorkerServer.ts')>('lib/inrAgentAdminPublishWorkerServer.ts');
  const response: Response = await new Function('guardInrAgentAdminBoosterPublication', 'supabaseAdmin', 'userId', 'actorAuthUserId', 'cronUserId', 'body', 'internalAsyncWorkerDispatch', 'asyncPublicationId', 'NextResponse', `${code};return gate();`)(
    worker.guardInrAgentAdminBoosterPublication, db.client, accountId, undefined, accountId,
    { source: 'inr_agent', origin: { source: 'inr_agent', scheduledActionId: actionId } }, false, '', { json: Response.json });
  assert.equal(response.status, 403); const payload = await response.json(); assert.equal(payload.retryable, false); assert.equal(payload.providerWouldRun, undefined);
});
