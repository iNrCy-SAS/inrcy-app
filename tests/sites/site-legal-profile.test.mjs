import test from 'node:test';
import assert from 'node:assert/strict';
import { modules, project, ACCOUNT } from './static-renderer.fixture.mjs';

const load = modules();
const { prefillSiteLegalProfile, parseSiteLegalProfile } = load('lib/sites/siteLegalProfile.ts');
const { parseGeneratedSite } = load('lib/sites/generatedProject.ts');

test('public snapshot contains only the supplied legal details in a stable order', () => {
  const values = { privacyContact: 'privacy@example.test', director: '  A. Dupont  ', address: 'Bordeaux', publisher: 'Atelier' };
  const expected = { publisher: 'Atelier', address: 'Bordeaux', director: 'A. Dupont', privacyContact: 'privacy@example.test' };
  const previous = parseGeneratedSite(project());
  assert.equal(Object.hasOwn(previous, 'legalProfile'),false);
  const updated = parseGeneratedSite({ ...previous, legalProfile: values });
  assert.deepEqual(updated.legalProfile,expected);
  assert.deepEqual(JSON.parse(JSON.stringify(updated)).pages,previous.pages);
  assert.equal(JSON.stringify(parseGeneratedSite(updated)),JSON.stringify(updated));
  for (const invalid of [{ auth_email: 'private@example.test' }, { director: 1 }, { address: 'A'.repeat(261) }, { privacyDetails: '<script>no</script>' }]) {
    assert.equal(parseSiteLegalProfile(invalid),null);
    assert.equal(parseGeneratedSite({ ...previous, legalProfile:invalid }),null);
  }
  assert.deepEqual(parseSiteLegalProfile({ privacyDetails: 'Premier traitement.\nDeuxième traitement.' }),{ privacyDetails: 'Premier traitement.\nDeuxième traitement.' });
});

test('prefill uses business coordinates only and honours the exemptions in the professional account', () => {
  const company = { company_legal_name: 'Atelier', legal_form:'AUTRE', legal_form_other:'Association',
    hq_address:'8 rue du Port', hq_zip:'33000', hq_city:'Bordeaux', hq_country:'France', siren:'123456789', rcs_city:'Bordeaux',
    capital_social:'10 000 €', vat_number:'FR123', capital_dispense_ei:true, vat_dispense:true,
    auth_email:'private@example.test', first_name:'Private', last_name:'Person', director:'Unreviewed' };
  const expected = { publisher:'Atelier', form:'Association', address:'8 rue du Port, 33000 Bordeaux, France', registration:'123456789 · RCS Bordeaux' };
  assert.deepEqual(prefillSiteLegalProfile(company),expected);
  assert.deepEqual(prefillSiteLegalProfile({ ...company, capital_dispense_ei:false, vat_dispense:false }),
    { ...expected, capital:'10 000 €', vat:'FR123' });
});

test('prefill endpoint scopes the read to the active account and never returns private profile columns', async () => {
  const queries = [];
  let allowed = true, dbError = null;
  class ApiError extends Error { constructor(code, status) { super(code); this.status = status; } }
  const database = { from(table) {
    const query = {table}; queries.push(query);
    return { select(columns){ query.columns=columns;return this; }, eq(key,id){query.scope=[key,id];return this;},
      abortSignal(){return this;}, async maybeSingle(){return { data:{company_legal_name:'Atelier',auth_email:'private@example.test'}, error:dbError };} };
  } };
  const server = modules({
    '@/lib/sites/access': { SiteApiError:ApiError, siteJson:data=>Response.json(data), siteError:error=>Response.json({ok:false},{status:error.status}) },
    '@/lib/sites/creationAccess': { requireSiteCreationAccess:async()=>{if(!allowed)throw new ApiError('SITE_ACCESS_DENIED',403);return { accountId:ACCOUNT, actorId:'other' };} },
    '@/lib/supabaseAdmin':{supabaseAdmin:database},
  });
  const {GET}=server('app/api/sites/legal-profile/route.ts'), request=new Request('https://studio.example.test/api/sites/legal-profile?accountId=ignored');
  const result=await GET(request);
  assert.deepEqual(await result.json(),{ok:true,accountId:ACCOUNT,profile:{publisher:'Atelier'}});
  assert.deepEqual(queries[0].scope,['user_id',ACCOUNT]);assert.equal(queries[0].table,'profiles');
  assert.doesNotMatch(queries[0].columns,/email|auth|phone|first_name|last_name|\*/);
  allowed=false;assert.equal((await GET(request)).status,403);assert.equal(queries.length,1);
  allowed=true;dbError={message:'private'};assert.equal((await GET(request)).status,503);
});
