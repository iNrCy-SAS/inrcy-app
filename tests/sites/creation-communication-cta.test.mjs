import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { runtime } from './generation-pipeline.fixture.mjs';

const request = new Request('https://local.test');
const accountId = '10000000-0000-4000-8000-000000000001';
const access = { actorId: accountId, accountId };
const missing = { value: null, source: 'missing', confirmed: false };
const hash = facts => createHash('sha256').update(JSON.stringify(facts)).digest('hex');

function fixture(communication) {
  const rows = { business_profiles: { company_name: 'Atelier du Sud', business_description: 'Conseils en décoration.', services: ['Conseil'], ...communication }, profiles: {}, business_ai_memories: {} };
  const database = { from(table) { return {
    select() { return this; }, eq(_key, scope) { assert.equal(scope, accountId); return this; },
    order() { return this; }, limit() { return this; }, async maybeSingle() { return { data: rows[table], error: null }; },
  }; } };
  const h = runtime({ overrides: { 'lib/sites/creationAccess.ts': { requireSiteCreationAccess: async () => access }, 'lib/supabaseAdmin.ts': { supabaseAdmin: database } } });
  const read = h.load('./lib/sites/siteCreationProject.ts').readSiteCreationGenerationContext;
  const prompt = h.load('lib/sites/siteGeneration.ts').siteGenerationPrompt;
  return { read: (answers, revision) => read(request, access, answers, revision), prompt, rows };
}

for (const [label, communication, goal, cta] of [
  ['website quote overrides general call', { preferred_cta: 'appeler', ai_channel_ctas: { site_web: { choice: 'devis' } } }, 'request_quotes', 'request_quote'],
  ['website call overrides general quote', { preferred_cta: 'devis', ai_channel_ctas: { site_web: { choice: 'appeler' } } }, 'generate_contacts', 'call'],
  ['general call is used without a website choice', { ai_main_goal: 'visibility', preferred_cta: 'appeler' }, 'present_business', 'call'],
  ['a general quote refines a lead objective', { ai_main_goal: 'contacts', preferred_cta: 'devis' }, 'request_quotes', 'request_quote'],
  ['another channel is ignored', { ai_channel_ctas: { facebook: { choice: 'appeler' } } }, null, null],
  ['custom website destinations never invent a phone call', { preferred_cta: 'appeler', ai_channel_ctas: { site_web: { choice: 'custom', url: 'https://private.invalid' } } }, null, null],
  ['transactional website goals are distinct from booking or quoting', { ai_channel_ctas: { site_web: { choice: 'commander' } } }, 'sell_online', null],
]) test(label, async () => {
  const f = fixture(communication), { state } = await f.read();
  for (const [key, value] of [['goal', goal], ['callToAction', cta]]) {
    assert.deepEqual(state.questionnaire.fields[key], value ? { value, source: 'dna', confirmed: false } : missing);
  }
  if (goal && cta) {
    const brief = f.prompt(state, '', ['home','services','about','contact'], undefined, true).brief;
    assert.deepEqual([brief.goal,brief.callToAction], [goal,cta]);
  }
});

test('new explicit site answers take priority and both previously signed questionnaire formats reopen with their original brief', async () => {
  const f = fixture({ ai_channel_ctas: { site_web: { choice: 'devis' } } });
  const { state, editorialDna } = await f.read(), oldFields = structuredClone(state.questionnaire.fields);
  const explicit = await f.read({ goal: 'book_appointments', callToAction: 'book' }, state.dnaRevision);
  assert.deepEqual(explicit.state.questionnaire.fields.callToAction, { value: 'book', source: 'answer', confirmed: true });
  assert.equal(explicit.state.questionnaire.fields.goal.value, 'book_appointments');
  oldFields.goal = missing; oldFields.callToAction = missing;
  const oldFacts = { version: 1, fields: oldFields, dnaContext: state.questionnaire.dnaContext };
  for (const [facts, oldEditorial] of [[oldFacts,undefined],[{ ...oldFacts, editorialDna },editorialDna]]) {
    const revision = hash(facts);
    assert.notEqual(revision, state.dnaRevision);
    const saved = await f.read({}, revision);
    assert.equal(saved.state.dnaRevision, revision);
    assert.deepEqual(saved.editorialDna, oldEditorial);
    assert.deepEqual(saved.state.questionnaire.fields.goal, missing);
    assert.deepEqual(saved.state.questionnaire.fields.callToAction, missing);
  }
  f.rows.business_profiles.ai_channel_ctas.site_web.choice = 'appeler';
  await assert.rejects(f.read({}, state.dnaRevision), error => error.code === 'SITE_CONFLICT');
});
