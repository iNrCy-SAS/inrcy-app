import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { ACCOUNT, modules } from './page-selection.fixture.mjs';

const names = ['atelier-silex.fr', 'silex-deco.com', 'atelier-decoration.net'];
const ideas = (domains = names) => ({ suggestions: domains.map(domain => ({ domain, rationale: 'Un nom court pour cet atelier.' })) });

// Keep route, real brief/ADN verification, response schema, cursor and receipt control flow.
// The provider and the two Redis operations are strictly local and account-scoped.
async function fixture(pilot = false, engine = 'openai') {
  const accountId = pilot ? modules()('lib/sites/siteAdminPilotPrincipal.ts').SITE_ADMIN_PILOT_ACCOUNT_ID : ACCOUNT;
  const account = { accountId, actorId: pilot ? accountId : randomUUID(), canManageInfrastructure: pilot };
  const state = { allowed: true, quota: true, charged: 0, events: [], calls: [], next: ideas(), cache: new Map() };
  const receipts = new Map();
  const database = { from(table) {
    const data = pilot ? {
      profiles: { company_legal_name: 'iNrCy', contact_email: 'private@example.test' },
      business_profiles: { company_name: 'iNrCy', business_description: 'iNrCy accompagne les professionnels sur le web.',
        services: ['Création de sites web', 'Référencement naturel'], ai_preferred_engine: 'mistral' },
      business_ai_memories: { memory: { business_description: 'Ancienne activité' } },
    }[table] : table === 'business_profiles' ? { company_name: 'Atelier Silex', business_description: 'Conseils en décoration.',
      services: ['Conseil'], ai_preferred_engine: engine, contact_email: 'private@example.test' } : {};
    return { select() { return this; }, eq(_key, scope) { assert.equal(scope, accountId); return this; },
      order() { return this; }, limit() { return this; }, async maybeSingle() { return { data, error: null }; } };
  } };
  const redis = {
    async set(key, id, options) {
      assert.deepEqual(options, { nx: true, ex: 120 });
      if (state.cache.has(key)) return null;
      state.cache.set(key, id);
      return 'OK';
    },
    async get(key) { return state.cache.get(key); },
    async eval(_script, [key], [id, payload]) {
      if (state.cache.get(key) !== id) return 0;
      if (payload) state.cache.set(key, JSON.parse(payload));
      else state.cache.delete(key);
      return 1;
    },
  };
  class UnusedError extends Error {}
  const load = modules({
    'next/server': { NextResponse: { json: Response.json } },
    './adminPilotAccess': {}, './professionalAccess': {}, './siteProfessionalCreation': {}, './siteProfessionalPublicationPolicy': {},
    './poolContracts': { WordPressPoolError: UnusedError }, './publishingContracts': { SitePublishError: UnusedError },
    './wordpress': { WordPressConnectorError: UnusedError }, '@/lib/multicompte/server': {},
    '@/lib/rateLimit': { enforceRateLimit: async () => null }, '@/lib/supabaseAdmin': { supabaseAdmin: database },
    './creationAccess': { requireSiteCreationAccess: async () => {
      if (!state.allowed) throw new (load('lib/sites/access.ts').SiteApiError)('SITE_ACCESS_DENIED', 403);
      return account;
    } },
    '@/lib/aiUsageQuota': { getRedis: () => { assert.equal(pilot, false); return redis; } },
    './siteGenerationJournalCredits': { operateSiteGenerationCredits: async ({ accountId, journalId, attempt }, command) => {
      assert.equal(accountId, ACCOUNT); assert.equal(attempt, 1);
      state.events.push(command);
      if (command === 'reserve') receipts.set(journalId, state.quota ? 'reserved' : 'denied');
      if (command === 'rollback' && receipts.get(journalId) === 'reserved') receipts.set(journalId, 'rolled_back');
      if (command === 'commit' && receipts.get(journalId) === 'reserved') {
        receipts.set(journalId, 'committed'); state.charged++;
        if (state.loseCommit) throw Error('lost acknowledgement');
        if (state.revokeOnSettlement) state.allowed = false;
      }
      return { state: receipts.get(journalId) };
    } },
    '@/lib/aiGatewayClient': { aiGenerateJSON: async input => {
      state.calls.push(input); await state.onProvider?.();
      return state.next;
    } },
  });
  const { POST } = load('app/api/sites/domains/suggest/route.ts');
  const { readSiteCreationGenerationContext } = load('lib/sites/siteCreationProject.ts');
  const url = 'https://studio.example.test/api/sites/domains/suggest';
  const { state: { dnaRevision } } = await readSiteCreationGenerationContext(new Request(url), account);
  const post = (body = {}) => POST(new Request(url, { method: 'POST', headers: {
    'content-type': 'application/json', origin: 'https://studio.example.test', 'X-Inrcy-Account-Id': accountId,
  }, body: JSON.stringify({ answers: {}, dnaRevision, ...body }) }));
  return { state, post, account };
}

test('Premium names replay lost receipts without another AI call and a new batch excludes displayed names', async () => {
  const { state, post, account } = await fixture();
  state.loseCommit = true;
  assert.equal((await post()).status, 503);
  state.loseCommit = false;
  const first = await (await post()).json();
  assert.deepEqual(first.suggestions, ideas().suggestions);
  assert.equal(first.persisted, false); assert.equal(first.registrationAllowed, false);
  assert.equal(state.calls.length, 1); assert.equal(state.charged, 1);
  assert.deepEqual(state.events, ['reserve', 'commit', 'commit']);
  assert.equal(state.calls[0].feature, 'sites.domains.suggest');
  assert.equal(state.calls[0].allowProviderFallback, false);
  assert.doesNotMatch(state.calls[0].input, /private@example|phone|contact_email/u);
  state.next = ideas(['silex-france.fr', 'decoration-silex.com', 'silex-atelier.org']);
  assert.equal((await post({ previousDomains: names })).status, 200);
  assert.deepEqual(JSON.parse(state.calls[1].input).previousDomains, [...names].sort());
  assert.equal((await post({ previousDomains: [...names].reverse() })).status, 200);
  assert.equal(state.calls.length, 2); assert.equal(state.charged, 2);
  account.actorId = randomUUID();
  assert.equal((await post()).status, 200);
  assert.equal(state.calls.length, 3, 'a different actor never reuses a former owner’s result');
});

test('concurrent suggestions make one call and denied quotas do not send the brief', async () => {
  const { state, post } = await fixture();
  state.quota = false;
  assert.equal((await post()).status, 429);
  assert.equal(state.calls.length, 0); assert.equal(state.cache.size, 0);
  state.quota = true;
  state.onProvider = async () => { assert.equal((await post()).status, 503); };
  assert.equal((await post()).status, 200);
  assert.equal(state.calls.length, 1); assert.equal(state.charged, 1);
});

test('invalid names, unsupported TLDs, registration claims and repeated ideas release quota', async () => {
  const { state, post } = await fixture();
  for (const body of [{ previousDomains: [] }, { previousDomains: [names[0], names[0], names[2]] },
    { previousDomains: ['https://site.test', names[1], names[2]] }, { checkout: true }]) {
    assert.equal((await post(body)).status, 400);
  }
  assert.equal(state.events.length, 0);
  for (const first of [{ domain: 'atelier.example.fr' }, { domain: 'atelier.xyz' }, { domain: 'ATELIER-SILEX.FR.' },
    { rationale: 'Domaine disponible' }, { available: true }]) {
    state.next = ideas(); Object.assign(state.next.suggestions[1], first);
    assert.equal((await post()).status, 502);
    assert.equal(state.events.at(-1), 'rollback');
  }
  state.next = ideas();
  assert.equal((await post({ previousDomains: names })).status, 502);
  assert.equal(state.charged, 0); assert.equal(state.cache.size, 0);
});

test('revocation blocks stale delivery before and after quota settlement', async () => {
  const { state, post } = await fixture();
  state.onProvider = () => { state.allowed = false; };
  assert.equal((await post()).status, 403);
  assert.equal(state.charged, 0); assert.equal(state.cache.size, 0);
  state.allowed = true; state.onProvider = null; state.revokeOnSettlement = true;
  assert.equal((await post()).status, 403);
  assert.equal(state.charged, 1);
  state.allowed = true;
  assert.equal((await post()).status, 200);
  assert.equal(state.charged, 1, 'recovery does not cost another unit');
});

test('the iNrCy pilot uses its active DNA and one Mistral request without consuming professional credits', async () => {
  const { state, post, account } = await fixture(true);
  state.next = { domains: ['iNrCy-web.fr', 'sites-inrcy.com', 'inrcy-pro.net'] };
  const response = await post({ answers: { pages: ['home', 'services', 'area', 'contact'] } });
  assert.equal(response.status, 200);
  const result = await response.json();
  assert.equal(result.accountId, account.accountId);
  assert.equal(result.registrationAllowed, false);
  assert.deepEqual(result.suggestions.map(item => item.domain), ['inrcy-web.fr', 'sites-inrcy.com', 'inrcy-pro.net']);
  assert.equal(result.suggestions[0].rationale, 'Nom de l’entreprise inclus · 9 caractères avant le point · avec tiret');
  assert.deepEqual(state.events, []);
  assert.equal(state.calls.length, 1);
  const [call] = state.calls;
  assert.equal(call.engine, 'mistral');
  assert.equal(call.responseSchema.name, 'inrcy_domain_names_v1');
  assert.doesNotMatch(JSON.stringify(call.responseSchema), /rationale/u);
  assert.equal(call.allowProviderFallback, false);
  assert.equal(call.budget.maxCalls, 1);
  assert.equal(call.maxOutputTokens, call.budget.maxReservedOutputTokens);
  assert.equal(call.maxOutputTokens, 2400);
  const { brief } = JSON.parse(call.input);
  assert.equal(brief.companyName, 'iNrCy');
  assert.match(brief.description, /accompagne les professionnels/u);
  assert.deepEqual(brief.services, ['Création de sites web', 'Référencement naturel']);
  assert.doesNotMatch(call.input, /private@example|Ancienne activité/u);
});

test('Mistral gets only a short naming brief and trusted local explanations survive receipt replay', async () => {
  const { state, post } = await fixture(false, 'mistral');
  const answers = { language: 'en', description: 'Atelier. '.repeat(60) + 'omitted', services: ['Peinture', 'Arts', 'Décoration', 'omitted'],
    serviceAreas: ['omitted'], audiences: ['omitted'] };
  state.next = { domains: ['silex.fr', 'silex-deco.com', 'atelier-decoration.net'] };
  const first = await (await post({ answers })).json();
  assert.deepEqual(first.suggestions.map(item => item.domain), state.next.domains);
  assert.match(first.suggestions[0].rationale, /5.*no hyphen/u);
  assert.match(first.suggestions[1].rationale, /10.*with hyphen/u);
  const [call] = state.calls;
  assert.equal(call.engine, 'mistral');
  assert.ok(call.system.length < 360);
  assert.doesNotMatch(call.input, /omitted|serviceAreas|audiences|private@example/u);
  const { brief } = JSON.parse(call.input);
  assert.equal(brief.services.length, 3);
  assert.ok(brief.description.length <= 140);
  assert.deepEqual(await (await post({ answers })).json(), first);
  assert.equal(state.charged, 1);
  assert.equal(state.calls.length, 1);
});

test('incomplete, invented claims, duplicate, prior and invalid Mistral names never consume credits', async () => {
  const { state, post } = await fixture(false, 'mistral');
  for (const domains of [[], names.slice(0, 2), [names[0], names[1], 'ATELIER-SILEX.FR.'], [names[0], names[1], 'bad.xyz'],
    [names[0], names[1], 'www.silex.fr'], [names[0], names[1], 'silex.fr disponible']]) {
    state.next = { domains };
    assert.equal((await post()).status, 502);
  }
  state.next = { domains: names, available: true };
  assert.equal((await post()).status, 502);
  state.next = { domains: names };
  assert.equal((await post({ previousDomains: names })).status, 502);
  state.onProvider = () => { throw Error('No message, reasoning only'); };
  assert.equal((await post()).status, 503);
  assert.equal(state.events.at(-1), 'rollback');
  assert.equal(state.charged, 0);
  assert.equal(state.cache.size, 0);
});
