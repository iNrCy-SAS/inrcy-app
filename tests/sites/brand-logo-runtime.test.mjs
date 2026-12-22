/* Real logo reader -> Sharp -> signed image persistence -> publication gate.
 * Only account/database/storage transport and media supplier boundaries are synthetic. */
import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { modules, require, ACCOUNT, ROOT } from './import-ai.fixture.mjs';
import { project } from './static-renderer.fixture.mjs';

const sharp = require('sharp');
const OTHER = '90000000-0000-4000-8000-000000000009';
const ORIGIN = 'https://jksufvtiyoexnouzlpdp.supabase.co';
const previous = { fetch: globalThis.fetch, secret: process.env.INRCY_CREDENTIALS_SECRET, url: process.env.NEXT_PUBLIC_SUPABASE_URL, key: process.env.SUPABASE_SERVICE_ROLE_KEY };
before(() => {
  process.env.INRCY_CREDENTIALS_SECRET = 'synthetic-only-logo-provenance-secret';
  process.env.NEXT_PUBLIC_SUPABASE_URL = ORIGIN;
  process.env.SUPABASE_SERVICE_ROLE_KEY = 'synthetic-only-service-key';
});
after(() => {
  globalThis.fetch = previous.fetch;
  for (const [name, value] of [['INRCY_CREDENTIALS_SECRET', previous.secret], ['NEXT_PUBLIC_SUPABASE_URL', previous.url], ['SUPABASE_SERVICE_ROLE_KEY', previous.key]]) {
    if (value === undefined) delete process.env[name]; else process.env[name] = value;
  }
});

async function fixture(options = {}) {
  const raw = Buffer.alloc(128 * 64 * 4);
  for (let y = 0; y < 64; y++) for (let x = 0; x < 128; x++) {
    const at = (y * 128 + x) * 4;
    raw[at] = 255; raw[at + 1] = 112; raw[at + 2] = 37; raw[at + 3] = x < 64 ? 255 : 0;
  }
  const original = await sharp(raw, { raw: { width: 128, height: 64, channels: 4 } }).png().toBuffer();
  const rows = new Map(), objects = new Map(), observed = { profileReads: 0, downloads: 0, uploads: 0, inserts: 0, removals: [], transportReads: 0, generated: 0 };
  let account = ACCOUNT, logoBytes = original, hideAssetRead = false, changeAfterObjectRead = false,
    profile = options.profile ?? { logo_path: ACCOUNT + '/official-logo.png', logo_url: 'https://private.example.test/logo?token=private-logo-signed-token' };
  let lostUpload = !!options.lostUpload, lostInsert = !!options.lostInsert;
  const database = {
    from(table) {
      const filters = new Map(), exclusions = new Map(), inclusions = new Map();
      let insert = null, ids = null, offset = 0, end = Infinity, alternative = null;
      const matches = row => row && [...filters].every(([key, value]) => row[key] === value)
        && [...exclusions].every(([key, value]) => row[key] != null && row[key] !== value)
        && [...inclusions].every(([key, values]) => values.includes(row[key]))
        && (!alternative || alternative.split(',').some(clause => {
          const parsed = /^(\w+)->>(\w+)\.(is|neq)\.(\w+)$/u.exec(clause);
          assert.ok(parsed, 'fixture accepts only the PostgREST JSON scalar operators used by this catalogue');
          const [, column, key, operator, value] = parsed, actual = row[column]?.[key];
          return operator === 'is' ? value === 'null' && actual == null : actual != null && actual !== value;
        }));
      const query = {
        select() { return this; }, eq(key, value) { filters.set(key, value); return this; },
        in(key, value) { if (key === 'id') ids = value; else inclusions.set(key, value); return this; },
        neq(key, value) { exclusions.set(key, value); return this; }, or(value) { alternative = value; return this; }, order() { return this; },
        range(start, last) { offset = start; end = last; return this; },
        abortSignal(signal) { signal.throwIfAborted(); return this; },
        insert(value) { assert.equal(table, 'pro_media_library'); insert = value; return this; },
        async single() {
          assert.ok(insert); observed.inserts++; assert.equal(insert.user_id, ACCOUNT); rows.set(insert.id, structuredClone(insert));
          if (lostInsert) { lostInsert = false; return { data: null, error: { code: 'synthetic_ack_lost' } }; }
          return { data: { id: insert.id }, error: null };
        },
        async maybeSingle() {
          if (table === 'profiles') { assert.equal(filters.get('user_id'), ACCOUNT); observed.profileReads++; return { data: profile, error: options.profileError ? { message: 'private database diagnostic' } : null }; }
          assert.equal(table, 'pro_media_library'); assert.equal(filters.get('user_id'), ACCOUNT);
          if (hideAssetRead) { hideAssetRead = false; return { data: null, error: null }; }
          const row = rows.get(filters.get('id'));
          return { data: matches(row) ? row : null, error: null };
        },
        then(resolve, reject) {
          assert.equal(table, 'pro_media_library'); assert.equal(filters.get('user_id'), ACCOUNT);
          const candidates = ids ? ids.map(id => rows.get(id)) : [...rows.values()];
          return Promise.resolve({ data: candidates.filter(matches).slice(offset, end + 1), error: null }).then(resolve, reject);
        },
      }; return query;
    },
    storage: {
      async getBucket(bucket) { assert.equal(bucket, 'booster'); return { data: { public: true }, error: null }; },
      from(bucket) { return {
        async download(path) { assert.equal(bucket, 'logos'); assert.equal(path, ACCOUNT + '/official-logo.png'); observed.downloads++; return options.unreadable ? { data: null, error: { message: 'missing' } } : { data: new Blob([logoBytes]), error: null }; },
        async upload(path, bytes, upload) {
          assert.equal(bucket, 'booster'); assert.ok(path.startsWith(ACCOUNT + '/site-assets/')); assert.equal(upload.upsert, false); assert.equal(upload.contentType, 'image/webp'); observed.uploads++;
          if (objects.has(path)) return { data: null, error: { statusCode: '409', message: 'The resource already exists' } };
          objects.set(path, Buffer.from(bytes));
          if (options.accountChangesAfterUpload) account = OTHER;
          if (lostUpload) { lostUpload = false; return { data: null, error: { code: 'synthetic_ack_lost' } }; }
          return { data: { path }, error: null };
        },
        async remove(paths) { assert.equal(bucket, 'booster'); observed.removals.push(...paths); for (const path of paths) objects.delete(path); return { data: paths, error: null }; },
      }; },
    },
  };
  class SiteApiError extends Error { constructor(code, status = 400) { super(code); this.code = code; this.status = status; } }
  const load = modules({
    '@/lib/supabaseAdmin': { supabaseAdmin: database }, '@/lib/safeStorageSignedUrl': { createSafeStorageSignedUrl: async () => null },
    './creationAccess': { requireSiteCreationAccess: async () => ({ accountId: account, actorId: account }) },
    './access': { SiteApiError, requireSiteMutation: async () => null, readSiteBody: request => request.json(), siteId: value => { assert.match(value, /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/iu); return value; } },
    '@/lib/aiGeneratedMediaRegistry': { acceptGeneratedAiMediaDraft: () => assert.fail('logo never accepts or generates media') },
    '@/lib/aiMediaGenerationContracts': { normalizeAiMediaGenerationRequest: () => assert.fail('logo never prepares an AI request') },
    '@/lib/aiMediaCreditQuoteServer': { quoteAiMediaRequest: () => { observed.generated++; assert.fail('logo never spends media credit'); } },
    '@/lib/aiMediaGenerationQuota': { getAiMediaQuotaSnapshot: () => assert.fail('logo never reads the media wallet') },
    '@/lib/dashboardEditionServer': { getDashboardEditionForAccountId: () => assert.fail('logo never invokes paid edition flow') },
    '@/lib/mediaLibraryUploadClient': { uploadFileToMediaLibrary: () => assert.fail('no browser upload') },
    '@/lib/rateLimit': { enforceRateLimit: async () => null }, './siteVideos': { selectSiteVideo: () => assert.fail('this photo selection never starts video normalization') },
  });
  globalThis.fetch = async (url, request) => {
    const parsed = new URL(url); assert.equal(parsed.origin, ORIGIN); assert.equal(request.redirect, 'error'); observed.transportReads++;
    const prefix = '/storage/v1/object/authenticated/booster/'; assert.ok(parsed.pathname.startsWith(prefix));
    const bytes = objects.get(decodeURIComponent(parsed.pathname.slice(prefix.length)));
    if (changeAfterObjectRead) { changeAfterObjectRead = false; account = OTHER; }
    return bytes ? new Response(bytes) : new Response(null, { status: 404 });
  };
  const request = signal => new Request('https://app.example.test/api/sites/creation/logo', { method: 'POST', body: '{}', ...(signal ? { signal } : {}) });
  return { load, rows, objects, observed, original, setProfile: value => { profile = value; }, setLogo: value => { logoBytes = value; },
    raceWithExistingAsset: () => { hideAssetRead = true; changeAfterObjectRead = true; },
    run: signal => load('lib/sites/siteBrandLogo.ts').prepareSiteBrandLogo(request(signal)) };
}

test('real current logo is converted losslessly with alpha, no private URL and no model or credits', async () => {
  const f = await fixture(), result = await f.run();
  assert.equal(result.accountId, ACCOUNT); assert.equal(result.logo.source, 'upload');
  assert.ok(result.logo.url.startsWith(ORIGIN + '/storage/v1/object/public/booster/' + ACCOUNT + '/site-assets/'));
  assert.doesNotMatch(JSON.stringify(result), /private\.example|token=|official-logo\.png|data:image/iu);
  assert.equal(result.logo.width, 128); assert.equal(result.logo.height, 64);
  assert.equal(f.observed.generated, 0); assert.equal(f.observed.profileReads, 2);
  const bytes = [...f.objects.values()][0], meta = await sharp(bytes).metadata();
  assert.equal(meta.format, 'webp'); assert.equal(meta.hasAlpha, true); assert.equal(meta.exif, undefined);
  const decoded = await sharp(bytes).raw().toBuffer({ resolveWithObject: true });
  assert.equal(decoded.data[3], 255); assert.equal(decoded.data[64 * 4 + 3], 0);
  assert.deepEqual([...decoded.data.subarray(0, 4)], [255, 112, 37, 255]);
});

test('an unchanged logo resumes with the same signed asset and no second upload or insertion', async () => {
  const f = await fixture(), first = await f.run(), second = await f.run();
  assert.deepEqual(second, first); assert.equal(f.observed.uploads, 1); assert.equal(f.observed.inserts, 1); assert.deepEqual(f.observed.removals, []);
});

test('a replaced current logo gets a new immutable asset without overwriting the earlier logo', async () => {
  const f = await fixture(), first = await f.run();
  f.setLogo(await sharp({ create: { width: 128, height: 64, channels: 4, background: '#0066DD' } }).png().toBuffer());
  const next = await f.run();
  assert.equal(next.logo.logoSurface, '#0066dd', 'the masthead can continue the opaque source background');
  assert.notEqual(next.logo.id, first.logo.id); assert.equal(f.observed.uploads, 2); assert.equal(f.rows.size, 2); assert.equal(f.objects.size, 2); assert.deepEqual(f.observed.removals, []);
});

test('transparent light and dark marks get a contrasting masthead without recoloring their pixels', async () => {
  const f = await fixture();
  for (const [ink, surface] of [[255, '#1c1c1c'], [0, '#ffffff']]) {
    const data = Buffer.alloc(100 * 100 * 4);
    for (let y = 30; y < 70; y++) for (let x = 25; x < 75; x++) {
      const start = (y * 100 + x) * 4;
      data.fill(ink, start, start + 3);
      data[start + 3] = 255;
    }
    f.setLogo(await sharp(data, { raw: { width: 100, height: 100, channels: 4 } }).png().toBuffer());
    const { logo } = await f.run();
    assert.equal(logo.logoSurface, surface);
  }
});

test('missing official logo is empty, while bad ownership, database and unreadable bytes fail without storage', async () => {
  const absent = await fixture({ profile: { logo_path: null, logo_url: null } });
  assert.deepEqual(await absent.run(), { ok: true, accountId: ACCOUNT, logo: null }); assert.equal(absent.observed.downloads, 0);
  for (const options of [{ profile: { logo_path: OTHER + '/official-logo.png' } }, { profile: { logo_path: ACCOUNT + '/../other.png' } }, { profileError: true }, { unreadable: true }]) {
    const f = await fixture(options); await assert.rejects(f.run(), error => ['SITE_IMAGE_INVALID_FILE', 'SITE_IMAGE_UNAVAILABLE'].includes(error.code)); assert.equal(f.observed.uploads, 0);
  }
});

test('account switch after upload preserves the deterministic object for recovery and never inserts under another account', async () => {
  const f = await fixture({ accountChangesAfterUpload: true });
  await assert.rejects(f.run(), error => error.code === 'SITE_ACCOUNT_CHANGED');
  assert.equal(f.observed.inserts, 0); assert.equal(f.observed.uploads, 1); assert.equal(f.observed.removals.length, 0); assert.equal(f.objects.size, 1);
  const aborted = await fixture(), controller = new AbortController(); controller.abort();
  await assert.rejects(aborted.run(controller.signal)); assert.equal(aborted.observed.uploads, 0);
});

test('a lost INSERT acknowledgement reconciles the signed row and never deletes or uploads again', async () => {
  const f = await fixture({ lostInsert: true }), first = await f.run(), second = await f.run();
  assert.deepEqual(second, first); assert.equal(f.observed.uploads, 1); assert.equal(f.observed.inserts, 1); assert.deepEqual(f.observed.removals, []);
});

test('publication verifies the logo-only asset bytes and rejects foreign, AI, altered or duplicated logos', async () => {
  const f = await fixture(), { logo } = await f.run(), p = project({ count: 3 }); p.visuals = { hero: null, gallery: [], logo };
  const parse = f.load('lib/sites/generatedProject.ts').parseGeneratedSite;
  assert.deepEqual(parse(p).visuals.logo, logo);
  await f.load('lib/sites/siteImages.ts').assertSiteProjectImages(ACCOUNT, parse(p)); assert.equal(f.observed.transportReads, 1);
  const foreign = structuredClone(p); foreign.visuals.logo.url = logo.url.replace(ACCOUNT, OTHER);
  await assert.rejects(f.load('lib/sites/siteImages.ts').assertSiteProjectImages(ACCOUNT, foreign));
  assert.equal(parse({ ...p, visuals: { ...p.visuals, logo: { ...logo, source: 'ai' } } }), null);
  assert.equal(parse({ ...p, visuals: { ...p.visuals, logo: { ...logo, logoSurface: '#fff;background:red' } } }), null);
  assert.equal(parse({ ...p, visuals: { ...p.visuals, gallery: [logo] } }), null);
  const storedPath = [...f.objects.keys()][0]; f.objects.set(storedPath, Buffer.from('altered'));
  await assert.rejects(f.load('lib/sites/siteImages.ts').assertSiteProjectImages(ACCOUNT, p), error => error.code === 'SITE_IMAGE_INVALID_FILE');
});

test('replacing a hero or gallery image retains the official logo and the client rejects wrong-account logo responses', async () => {
  const f = await fixture(), { logo } = await f.run(), p = project({ count: 3, media: true }); p.visuals.logo = logo;
  const client = f.load('app/dashboard/sites/siteImagesClient.ts');
  for (const slot of ['hero', 'gallery']) assert.deepEqual(client.replaceSiteImage(p, p.visuals.hero, slot).visuals.logo, logo);
  globalThis.fetch = async () => Response.json({ ok: true, accountId: OTHER, logo });
  await assert.rejects(client.fetchSiteBrandLogoClient(ACCOUNT, new AbortController().signal), error => error.code === 'SITE_IMAGE_UNAVAILABLE');
  globalThis.fetch = async () => Response.json({ ok: true, accountId: ACCOUNT, logo: { ...logo, url: logo.url.replace(ACCOUNT, OTHER) } });
  await assert.rejects(client.fetchSiteBrandLogoClient(ACCOUNT, new AbortController().signal), error => error.code === 'SITE_IMAGE_UNAVAILABLE');
});

test('lost Storage acknowledgement resumes the deterministic logo without a permanently blocked409', async () => {
  const f = await fixture({ lostUpload: true });
  let first = null;
  try { first = await f.run(); } catch (error) { assert.equal(error.code, 'SITE_IMAGE_UNAVAILABLE'); }
  const resumed = await f.run();
  if (first) assert.deepEqual(resumed, first);
  assert.ok(resumed.logo); assert.equal(f.rows.size, 1); assert.equal(f.objects.size, 1); assert.deepEqual(f.observed.removals, []);
});

test('account change during recovery never deletes an existing immutable logo referenced by another completed request', async () => {
  const f = await fixture(), first = await f.run();
  // The initial row lookup races just before another request makes the same asset visible.
  f.raceWithExistingAsset();
  await assert.rejects(f.run(), error => error.code === 'SITE_ACCOUNT_CHANGED');
  assert.ok(f.rows.has(first.logo.id)); assert.equal(f.objects.size, 1); assert.deepEqual(f.observed.removals, []);
});

test('photo and mixed catalogues hide marked official logos before pagination but retain legacy metadata and normal media', async () => {
  const f = await fixture(), { logo } = await f.run();
  assert.equal(f.rows.get(logo.id).media_metadata.site_asset_kind, 'brand_logo');
  const ids = Array.from({ length: 6 }, (_, index) => `70000000-0000-4000-8000-${String(index).padStart(12, '0')}`);
  for (const [index, id] of ids.entries()) f.rows.set(id, { id, user_id: ACCOUNT, media_type: 'image', source: 'upload', is_active: true,
    title: 'Photographie ' + index, width: 640, height: 480, ...(index % 2 ? { media_metadata: {} } : {}) });
  const videoId = '80000000-0000-4000-8000-000000000001';
  f.rows.set(videoId, { id: videoId, user_id: ACCOUNT, media_type: 'video', source: 'upload', is_active: true, title: 'Vidéo', media_metadata: null });
  f.rows.set('excluded-draft', { id: 'excluded-draft', user_id: ACCOUNT, media_type: 'image', source: 'ai_media_generation_draft', is_active: true });
  f.rows.set('foreign', { id: 'foreign', user_id: OTHER, media_type: 'image', source: 'upload', is_active: true });
  const images = f.load('lib/sites/siteImages.ts'), media = f.load('lib/sites/siteMedia.ts');
  for (const list of [images.listSiteImages, media.listSiteMedia]) {
    const first = await list(new Request('https://app.example.test/api/sites/media'));
    assert.deepEqual(first.items.map(item => item.id), ids.slice(0, 4)); assert.equal(first.nextOffset, 4);
    const next = await list(new Request('https://app.example.test/api/sites/media?offset=4'));
    assert.deepEqual(next.items.map(item => item.id), list === media.listSiteMedia ? [...ids.slice(4), videoId] : ids.slice(4));
    assert.equal(next.nextOffset, null);
    assert.ok([...first.items, ...next.items].every(item => item.id !== logo.id));
  }
  assert.equal(f.observed.generated, 0); assert.equal(f.observed.uploads, 1);
});

test('signed official logos are refused as photos even when the editable marker is erased; normal signed photos remain selectable', async () => {
  const f = await fixture(), { logo } = await f.run(), images = f.load('lib/sites/siteImages.ts'), media = f.load('lib/sites/siteMedia.ts');
  const request = id => new Request('https://app.example.test/api/sites/media', { method: 'POST',
    headers: { Origin: 'https://app.example.test', 'Content-Type': 'application/json' }, body: JSON.stringify({ mediaId: id, alt: 'Photo choisie' }) });
  for (const kind of ['brand_logo', undefined, 'photo']) {
    const metadata = f.rows.get(logo.id).media_metadata;
    if (kind === undefined) delete metadata.site_asset_kind; else metadata.site_asset_kind = kind;
    await assert.rejects(images.selectSiteImage(request(logo.id)), error => error.code === 'SITE_IMAGE_NOT_FOUND' && error.status === 404);
    await assert.rejects(media.selectSiteMedia(request(logo.id)), error => error.code === 'SITE_IMAGE_NOT_FOUND' && error.status === 404);
  }
  const normalized = await images.normalizeSiteImage(f.original), access = { accountId: ACCOUNT, actorId: ACCOUNT };
  const { image } = await images.persistSiteImageAsset(request(logo.id), access, { normalized, source: 'upload', sourceId: '40000000-0000-4000-8000-000000000004', alt: 'Photo métier' });
  assert.notEqual(f.rows.get(image.id).media_metadata.site_asset.sourceId, image.id);
  assert.equal(f.rows.get(image.id).media_metadata.site_asset_kind, undefined);
  const uploads = f.observed.uploads;
  assert.equal((await images.selectSiteImage(request(image.id))).image.id, image.id);
  assert.equal((await media.selectSiteMedia(request(image.id))).image.id, image.id);
  assert.equal(f.observed.uploads, uploads); assert.equal(f.observed.generated, 0);
  const p = project({ count: 3 }); p.visuals = { hero: image, gallery: [], logo };
  assert.ok(f.load('lib/sites/generatedProject.ts').parseGeneratedSite(p));
  await images.assertSiteProjectImages(ACCOUNT, p);
});

test('Sites photograph prompts exclude automatic ADN logo references for hero and gallery even when the account has an official logo', async () => {
  const f = await fixture(), { logo } = await f.run(), p = project({ count: 3 });
  p.visuals = { hero: null, gallery: [], logo };
  const images = f.load('lib/sites/siteImages.ts'), policy = f.load('lib/aiMediaImageLogoPolicy.ts');
  const withLogo = { kind: 'image', operation: 'generate', creationMode: 'free', source: 'studio', useBusinessDna: true, logoMode: 'none', inspirationImages: [] };
  for (const slot of ['hero', 'gallery']) for (const direction of ['', 'Couleurs de marque et lumière franche.', 'Intègre le logo de mon profil.', 'Use our saved profile logo in the photo.', 'Mosaïque graphique, plein cadre et contraste.']) {
    const request = { ...withLogo, freePrompt: images.siteImagePrompt(p, slot, direction) };
    assert.equal(policy.resolveAiMediaImageLogoRequest(request, p.title), false, slot + ': ' + direction);
    assert.equal(policy.usesAiMediaAutomaticImageLogo(request, p.title), false, slot + ': ' + direction);
    assert.equal(request.inspirationImages.length + Number(policy.resolveAiMediaImageLogoRequest(request, p.title)), 0);
  }
  // The Sites wrapper excludes the logo; the shared Studio policy still honors a standalone explicit request.
  const studio = { ...withLogo, freePrompt: 'Use our saved profile logo in the photo.' };
  assert.equal(policy.resolveAiMediaImageLogoRequest(studio, p.title), true);
  assert.equal(policy.usesAiMediaAutomaticImageLogo(studio, p.title), true);
  assert.equal(f.observed.generated, 0);
});

test('the real free-image creative planner returns its local base plan with zero auxiliary LLM calls', async () => {
  let llmCalls = 0;
  const load = modules({
    '@/lib/aiGatewayClient': { aiGenerateJSON: () => { llmCalls++; assert.fail('an image must not invoke the film planning LLM'); } },
    '@/lib/aiEnginePreference': { getAiEngineOption: () => assert.fail('no model is needed for the local image plan') },
    '@/lib/aiMediaGenerationContracts': {}, './aiMediaGlobalConstraints.ts': {},
    '@/lib/aiMediaVideoTimeline': {}, '@/lib/aiMediaFreeGenerationPrompt': {},
  });
  const plan = await load('lib/aiMediaFreeGenerationPlan.ts').prepareAiMediaFreeCreativePlan({
    accountId: ACCOUNT, request: { kind: 'image', creationMode: 'free', format: 'landscape', withText: false, useBusinessDna: true },
    profile: { business: { companyName: 'Entreprise avec logo' } }, signal: new AbortController().signal,
  });
  assert.equal(llmCalls, 0); assert.equal(plan.headline, ''); assert.equal(plan.scenes.length, 1);
  assert.equal(plan.scenes[0].visualBrief, ''); assert.equal(plan.scenes[0].spokenLine, '');
});

test('real Sites to Studio to FLUX transport preserves the active trade and brand colours, sends zero files and reserves only the 2MP base', async () => {
  const f = await fixture(), { logo } = await f.run(), p = project({ count: 3 });
  const examples = [
    { source: '[[SECTOR:hotel_restaurant]] restaurant', profession: 'Restaurant', slot: 'hero' },
    { source: '[[SECTOR:artisan_btp]] electricien', profession: 'Électricien', slot: 'gallery' },
    { source: '[[SECTOR:sante]] kine', profession: 'Kinésithérapeute', slot: 'gallery' },
  ];
  let sector;
  p.palette.accent = '#FF7025'; p.visuals = { hero: null, gallery: [], logo };
  const observed = { llm: 0, sdk: [], reserves: [], commits: [], saved: [] };
  const forbiddenLlm = () => { observed.llm++; assert.fail('this free image must not call a text model'); };
  const pure = modules({ '@/lib/aiGatewayClient': { aiGenerateJSON: forbiddenLlm } });
  const real = file => pure(file), ts = require('typescript');
  const compile = (file, stubs) => {
    const code = ts.transpileModule(readFileSync(ROOT + '/' + file, 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true } }).outputText;
    const result = { exports: {} };
    new Function('module', 'exports', 'require', 'process', 'console', code)(result, result.exports, id => {
      if (Object.hasOwn(stubs, id)) return stubs[id];
      if (id.startsWith('node:')) return require(id);
      throw Error('Unexpected image integration dependency: ' + id);
    }, { env: { AI_GATEWAY_API_KEY: 'synthetic-only-image-test' } }, { info() {}, warn() {}, error() {} });
    return result.exports;
  };
  const catalog = real('lib/aiMediaModelCatalog.ts'), pricing = real('lib/aiMediaCreditsPricing.ts'), sensitive = real('lib/aiMediaSensitiveText.ts'), publicErrors = real('lib/aiMediaGenerationPublicErrors.ts');
  const guard = { reserveAiGatewayAccountAttempt: async (_account, input) => { observed.reserves.push(input); return {}; },
    commitAiGatewayAccountAttempt: async input => { observed.commits.push(input); }, rollbackAiGatewayAccountAttempt: () => assert.fail('successful images do not rollback'), recordAiGatewayAccountFailure: () => assert.fail('no provider failure') };
  const gatewayImages = compile('lib/aiMediaImageProviderGateway.ts', {
    'server-only': {}, sharp, ai: { generateImage: async input => { observed.sdk.push(input); return { images: [{ uint8Array: f.original, mediaType: 'image/png' }], warnings: [], usage: null }; } },
    '@/lib/aiGatewayAccountGuard': guard, './aiMediaBuffer.ts': real('lib/aiMediaBuffer.ts'), './aiMediaModelCatalog.ts': catalog,
    './aiMediaCreditsPricing.ts': pricing, './aiMediaSensitiveText.ts': sensitive, './aiMediaGenerationPublicErrors.ts': publicErrors,
  });
  const gateway = compile('lib/aiMediaGateway.ts', { 'server-only': {}, ai: { generateImage: () => assert.fail('no legacy image engine'), NoImageGeneratedError: { isInstance: () => false } },
    '@google/genai': { GoogleGenAI: () => assert.fail('no Google image engine') }, '@/lib/aiGatewayAccountGuard': guard,
    '@/lib/aiMediaBuffer': real('lib/aiMediaBuffer.ts'), '@/lib/aiMediaSensitiveText': sensitive,
    './aiMediaImageProviderGateway.ts': gatewayImages, './aiMediaModelCatalog.ts': catalog });
  const contracts = real('lib/aiMediaGenerationContracts.ts'), profileBuilder = real('lib/aiGenerationProfile.ts');
  const unused = ['server-only', './aiMediaDirectVideoPipeline.ts', './aiMediaDirectAvatarDialogue.ts', '@/lib/aiMediaBusinessDna', '@/lib/aiMediaBrandRenderer',
    '@/lib/aiMediaCreativePlan', '@/lib/aiMediaCastingVariation', '@/lib/aiMediaCopywriter', '@/lib/aiMediaNarrationPreparation', '@/lib/aiMediaGeneratedVideo',
    '@/lib/aiMediaVideoProviderContract', '@/lib/aiMediaReferenceTeam', '@/lib/aiMediaDialogue', '@/lib/aiMediaGenerationSoundtracks', '@/lib/aiMediaVisibleContact',
    '@/lib/aiVideoProvider', '@/lib/aiVideoReliability', '@/lib/aiMediaGenerationQuotaPolicy', '@/lib/aiMediaVideoTimeline', '@/lib/aiMediaVideoTemporaryImages',
    './inrAgentVideoFallback.ts', './aiMediaVideoFallback.ts', './aiMediaPendingVideo.ts', './aiMediaCharacterVoices.ts', './aiMediaCharacterAiVoice.ts'];
  const stubs = Object.fromEntries(unused.map(id => [id, {}]));
  Object.assign(stubs, { sharp, '@/lib/aiMediaModelCatalog': catalog, '@/lib/aiGenerationProfile': profileBuilder,
    './inrAgentVisualBrief.ts': real('lib/inrAgentVisualBrief.ts'),
    './aiMediaGlobalConstraints.ts': real('lib/aiMediaGlobalConstraints.ts'), './aiMediaSpokenScript.ts': {},
    '@/lib/aiMediaBrandKit': { loadAiMediaBrandKit: async () => ({ logo: f.original, colors: ['#FF7025', '#884422', '#FFDDCC'], sourceColors: ['#FF7025'], hasOfficialPalette: true }) },
    '@/lib/aiMediaFreeDnaContextServer': { loadAiMediaFreeDnaContext: async () => ({ coordonnees: {}, liens: {}, informations_demandees: [] }) },
    '@/lib/aiMediaCastingVariation': { chooseAiMediaCastingVariation: () => null },
    '@/lib/aiMediaCopywriter': { writeAiMediaHeadline: forbiddenLlm }, '@/lib/aiMediaFreeGenerationPlan': real('lib/aiMediaFreeGenerationPlan.ts'),
    '@/lib/aiMediaFreeGenerationPrompt': real('lib/aiMediaFreeGenerationPrompt.ts'), '@/lib/aiMediaFreeVoiceoverPolicy': real('lib/aiMediaFreeVoiceoverPolicy.ts'),
    '@/lib/aiGeneratedMediaRegistry': { getExistingGeneratedAiMedia: async () => null, saveGeneratedAiMedia: async input => { observed.saved.push(input); return { id: 'synthetic-media', media_type: 'image' }; } },
    '@/lib/boosterGenerationContext': { getBoosterGenerationContext: async () => ({ profile: { company_legal_name: p.title }, business: { sector }, recentPublications: [], cacheSource: 'test' }) },
    '@/lib/aiMediaGenerationContracts': contracts, '@/lib/aiMediaGateway': gateway, '@/lib/aiMediaImageProviderRequest': real('lib/aiMediaImageProviderRequest.ts'),
    './aiMediaImageProviderGateway.ts': gatewayImages, './aiMediaGenerationPublicErrors.ts': publicErrors,
    './aiMediaImageFallback.ts': real('lib/aiMediaImageFallback.ts'), './aiMediaTechnicalFallback.ts': real('lib/aiMediaTechnicalFallback.ts'),
    '@/lib/aiMediaIdentityReferences': { prepareAiMediaIdentityReferences: async images => { assert.equal(images.length, 0); return { providerImages: [], buffers: [] }; } },
    '@/lib/aiMediaGenerationPrompt': real('lib/aiMediaGenerationPrompt.ts'), '@/lib/aiMediaNormalizer': real('lib/aiMediaNormalizer.ts'),
    '@/lib/aiMediaSensitiveText': sensitive, './aiMediaImageLogoPolicy.ts': real('lib/aiMediaImageLogoPolicy.ts'),
    '@/lib/aiMediaCreditQuoteServer': { quoteAiMediaRequest: (_account, request) => pricing.quoteAiMediaCredits({ ...request, inspirationImagesCount: request.inspirationImages.length }) },
  });
  const server = compile('lib/aiMediaGenerationServer.ts', stubs), images = f.load('lib/sites/siteImages.ts');
  for (const [index, { source, slot }] of examples.entries()) {
    sector = source;
    const request = contracts.normalizeAiMediaGenerationRequest({ requestId: 'site-integration-' + index, source: 'studio', operation: 'generate', creationMode: 'free', kind: 'image', imageEngine: 'flux', format: 'landscape',
      freePrompt: images.siteImagePrompt(p, slot, 'Mosaïque graphique dans les couleurs de marque.'), useBusinessDna: true, withText: false, logoMode: 'none', inspirationImages: [] });
    assert.equal(pricing.quoteAiMediaCredits({ ...request, inspirationImagesCount: 0 }).totalCredits, 5);
    await server.generateAndSaveAiMedia({ accountId: ACCOUNT, authUserId: ACCOUNT, jobId: 'synthetic-' + index, supabase: {}, request, signal: new AbortController().signal });
  }
  assert.equal(observed.llm, 0); assert.equal(observed.sdk.length, examples.length);
  for (const [index, sent] of observed.sdk.entries()) {
    assert.equal(sent.model, 'bfl/flux-2-pro'); assert.equal(typeof sent.prompt, 'string', 'no image files are sent in the SDK prompt');
    for (const [i, { profession }] of examples.entries()) assert.equal(sent.prompt.includes(profession), index === i, profession+' / '+index);
    assert.ok(sent.prompt.includes('#FF7025'), 'the selected brand palette remains in the image prompt');
    assert.equal(sent.providerOptions.blackForestLabs.width, 1536); assert.equal(sent.providerOptions.blackForestLabs.height, 864);
    assert.equal(sent.n, 1); assert.equal(sent.maxRetries, 0);
  }
  assert.deepEqual(observed.reserves.map(input => input.estimatedCostMicroUsd), examples.map(() => 45000));
  assert.deepEqual(observed.commits.map(input => input.actualCostMicroUsd), examples.map(() => 45000));
  for (const saved of observed.saved) {
    assert.equal(saved.metadata.gateway.reference_images_count, 0); assert.equal(saved.metadata.gateway.official_logo_included, false);
    assert.equal(saved.media.width, 1920); assert.equal(saved.media.height, 1080);
  }
});
