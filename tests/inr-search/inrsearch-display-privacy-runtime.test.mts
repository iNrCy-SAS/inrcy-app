import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import ts from "typescript";
import * as policy from "../../lib/inrSearchDisplaySettings.ts";
import * as identity from "../../lib/professionalBusinessIdentity.ts";
import * as badge from "../../lib/inrBadge.ts";
import * as ctaPhones from "../../lib/ctaPhoneNumbers.ts";
import * as feed from "../../lib/inrSearchPublicationFeed.ts";
import * as resolver from "../../lib/inrSearchStorageMediaResolver.ts";

const ACCOUNT = "00000000-0000-4000-8000-000000000011";

test("the public page rechecks cached premium links without mutating the shared page or exposing a previous profile", async () => {
  const cachedPage = { userId: ACCOUNT, socialLinks: [
    {key:"website",url:"https://site.example"},
    {key:"snapchat",url:"https://www.snapchat.com/add/old"},
    {key:"bluesky",url:"https://bsky.app/profile/old.example"},
  ] };
  const denied = await publicLoader({}, { cachedPage }).load();
  assert.deepEqual(denied.socialLinks, [cachedPage.socialLinks[0]]);
  const profiles = { bluesky:"https://bsky.app/profile/new.example" };
  const active = await publicLoader({}, { cachedPage, profiles }).load();
  assert.deepEqual(active.socialLinks, [cachedPage.socialLinks[0],{key:"bluesky",url:profiles.bluesky}]);
  assert.equal(cachedPage.socialLinks.length,3);
});
const PHONE = "06 12 34 56 78";
const read = (file: string) => readFileSync(new URL(`../../${file}`, import.meta.url), "utf8");
const compile = (file: string) => ts.transpileModule(read(file), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX, esModuleInterop: true } }).outputText;
// eslint-disable-next-line @typescript-eslint/no-explicit-any -- controlled offline module harness
type Dict = Record<string, any>;

function publicLoader(config: Dict = {}, options: { cachedPage?: Dict; profiles?: Dict; profile?: Dict | null; business?: Dict; ownerProfile?: Dict; profileError?: boolean; allowed?: boolean; gallery?: Dict[]; missing?: boolean; news?: Dict } = {}) {
  const profile = options.profile === undefined ? { user_id: ACCOUNT, company_legal_name: "Entreprise exemple", first_name: "Jean", last_name: "Durand", phone: PHONE, contact_email: "prive@example.com", hq_address: "15 rue Privée", hq_zip: "75001", hq_city: "Paris", hq_country: "France" } : options.profile;
  const business = options.business ?? { sector: "artisan", business_description: "Appelez le 06 12 34 56 78 ou +33 6 12 34 56 78. Écrivez à prive@example.com au 15 rue Privée 75001.", services: ["Prestation"], intervention_zones: ["Région parisienne"], strengths: ["Expérience"], customer_typologies: ["Particuliers"] };
  const settings = { inrSearch: { enabled: true, slug: "exemple", pageTitle: "Entreprise exemple", ...config } };
  const db = { from(table: string) {
    const value = table === "pro_tools_configs" ? { user_id: ACCOUNT, settings } : table === "profiles" ? [profile, options.ownerProfile].filter(Boolean) : table === "business_profiles" ? business : table === "pro_media_library" ? options.gallery ?? [] : options.news?.[table] || [];
    const result = { data: value, error: table === "profiles" && options.profileError ? new Error("profile read unavailable") : null };
    const query: Dict = {};
    for (const method of ["select", "contains", "eq", "in", "order", "limit"]) query[method] = () => query;
    query.maybeSingle = async () => table === "pro_media_library" ? { data: { user_id: ACCOUNT }, error: null } : result;
    query.then = (resolve: (value: unknown) => void) => Promise.resolve(result).then(resolve);
    return query;
  } };
  const channels: Dict = Object.fromEntries(["site_web", "gmb", "facebook", "instagram", "threads", "linkedin", "x", "tiktok", "youtube_shorts", "pinterest"].map(key => [key, {}]));
  channels.site_web.url = "https://business.example.com";
  channels.gmb.url = "https://maps.example.com/lieu";
  const signed: unknown[][] = [];
  const deps: Dict = {
    react: { cache: (fn: unknown) => fn }, "next/cache": { unstable_cache: (fn: unknown) => options.cachedPage ? async () => options.cachedPage : fn },
    "@/lib/inrBadgeSocial": { activeSocialProfiles: async (accountId: string) => { assert.equal(accountId, ACCOUNT); return options.profiles ?? {}; } },
    "@/lib/inrSearchDisplaySettings": policy,
    "@/lib/activitySectors": { getActivitySectorLabel: () => "Artisanat", decodeBusinessSector: () => ({ sectorCategory: "artisan", profession: "Artisan" }) },
    "@/lib/channelConnectionState": { getChannelConnectionStates: async () => channels },
    "@/lib/nativeChannelActivation": { getNativeChannelMissingFields: () => ({ inr_search: [] }) },
    "@/lib/inrSearchEligibility": { getInrSearchPublicationEligibility: async () => ({ allowed: options.allowed !== false, authUserId: options.ownerProfile?.user_id || ACCOUNT }), filterEligibleInrSearchAccountIds: async () => new Set([ACCOUNT]) },
    "@/lib/profileLogo": { LOGO_BUCKET: "logos", resolveProfileLogoUrl: async () => ({ logoUrl: "https://business.example.com/logo.png", logoPath: "" }) },
    "@/lib/safeStorageSignedUrl": {
      probeStorageObject: async () => options.missing ? "missing" : "exists",
      createSafeStorageSignedUrl: async (...args: unknown[]) => { signed.push(args); return "https://storage.invalid/object?token=" + signed.length; },
    }, "@/lib/inrBadge": badge,
    "@/lib/frenchGeography": { resolveFrenchGeography: () => null },
    "@/lib/supabaseAdmin": { supabaseAdmin: db },
    "@/lib/openingSchedule": { combineOpeningSchedule: () => "Lundi 9h–17h" },
    "@/lib/inrSearchPublicationFeed": feed,
    "@/lib/inrSearchStorageMediaResolver": resolver,
    "@/lib/professionalBusinessIdentity": identity,
    "@/lib/ctaPhoneNumbers": ctaPhones,
  };
  const loaded = { exports: {} as Dict };
  new Function("module", "exports", "require", compile("lib/inrSearchPublic.ts"))(loaded, loaded.exports, (name: string) => {
    assert.ok(name in deps, `unexpected public-loader import ${name}`); return deps[name];
  });
  return { load: () => loaded.exports.loadInrSearchPublicPage("exemple"), status: () => loaded.exports.getInrSearchPublicStatus("exemple"), privateProfile: profile, privateBusiness: business,
    signed, gallery: loaded.exports.resolveInrSearchGalleryImage, news: loaded.exports.resolveInrSearchNewsMedia, config: settings.inrSearch };
}

const photo = { id: "10000000-0000-4000-8000-000000000022", user_id: ACCOUNT, media_type: "image", bucket_name: "inrcy-pro-media",
  storage_path: `users/${ACCOUNT}/ai-generated/image/2026/12/test.jpg`, source: "ai_media_generation", is_active: true, upload_status: "uploaded" };

test("gallery URLs in pages and schemas are stable, and the relay rechecks current visibility before signing", async () => {
  const fixture = publicLoader({}, { gallery: [photo] });
  const page = await fixture.load();
  assert.ok(page.media[0].url.endsWith("/entreprises/exemple/media/" + photo.id));
  assert.ok(schemas(page).business.image.includes(page.media[0].url));
  assert.doesNotMatch(JSON.stringify(page.media), /token=|storage_path|ai-generated/);
  assert.deepEqual(fixture.signed, []);
  const route = { exports: {} as Dict };
  const targets: string[] = [];
  new Function("module", "exports", "require", compile("app/entreprises/[slug]/media/[id]/route.ts"))(route, route.exports, () => ({
    resolveInrSearchGalleryImage: fixture.gallery,
    streamPublishedMedia: (_request: Request, media: Dict) => {
      assert.equal(media.storagePath, photo.storage_path);
      targets.push(media.signedUrl);
      return new Response("photo", { headers: { "cache-control": "private, no-store" } });
    },
  }));
  const request = () => route.exports.GET(new Request(page.media[0].url), { params: Promise.resolve({ slug: "exemple", id: photo.id }) });
  const result = await request();
  assert.equal(result.status, 200);
  assert.equal(result.headers.has("location"), false);
  assert.match(result.headers.get("cache-control"), /no-store/);
  assert.deepEqual(fixture.signed, [["inrcy-pro-media", photo.storage_path, 300]]);
  assert.equal(await (await request()).text(), "photo");
  assert.equal(targets.length, 2);
  assert.notEqual(targets[0], targets[1]);
  Object.assign(fixture.config, { sections: { media: false } });
  assert.equal((await request()).status, 404);
  assert.deepEqual((await fixture.load()).media, []);
  assert.equal(fixture.signed.length, 2);
});

test("news URLs survive JWT expiry but not a hidden section, deletion, replacement or displacement from the public feed", async () => {
  const previous = process.env.NEXT_PUBLIC_SUPABASE_URL;
  process.env.NEXT_PUBLIC_SUPABASE_URL = "https://storage.invalid";
  try {
    const videoPath = "users/" + ACCOUNT + "/workspace-source/video/example.mp4";
    const stored = { bucket: "inrcy-pro-media", storagePath: videoPath, thumbnailStoragePath: photo.storage_path, type: "video/mp4" };
    const event = { id: "event", created_at: "2026-01-01", payload: { publication_id: "post", channels: ["inr_search"],
      postByChannel: { inr_search: { title: "Test", video: stored } } } };
    const news: Dict = { app_events: [event], publication_deliveries: [{ publication_id: "post", status: "published" }] };
    const options = { news, allowed: true, missing: false };
    const fixture = publicLoader({}, options);
    const [post] = (await fixture.load()).publications;
    assert.match(post.videoUrl, /\/entreprises\/exemple\/media\/news-[a-f0-9]{32}-[a-f0-9]{32}$/);
    assert.match(post.videoThumbnailUrl, /\/media\/news-/);
    assert.doesNotMatch(JSON.stringify(post), /workspace-source|ai-generated|token=|storage.invalid/);
    assert.deepEqual(fixture.signed, []);
    const id = post.videoUrl.split("/").pop();
    assert.equal((await fixture.news("exemple", id)).storagePath, videoPath);
    assert.equal((await fixture.news("exemple", post.videoThumbnailUrl.split("/").pop())).storagePath, photo.storage_path);
    assert.equal(await fixture.news("other", id), null);
    assert.equal(await fixture.news("exemple", id + "?path=private"), null);
    options.allowed = false;
    assert.equal(await fixture.news("exemple", id), null);
    options.allowed = true;
    options.missing = true;
    assert.equal(await fixture.news("exemple", id), null);
    options.missing = false;
    Object.assign(fixture.config, { sections: { news: false } });
    assert.equal(await fixture.news("exemple", id), null);
    assert.deepEqual((await fixture.load()).publications, []);
    Object.assign(fixture.config, { sections: { news: true } });
    news.publication_deliveries[0].status = "deleted";
    assert.equal(await fixture.news("exemple", id), null);
    news.publication_deliveries[0].status = "published";
    stored.storagePath = "users/" + ACCOUNT + "/video/other.mp4";
    assert.equal(await fixture.news("exemple", id), null);
    stored.storagePath = videoPath;
    news.app_events.unshift(...Array.from({ length: 10 }, (_, index) => ({
      id: String(index), created_at: "2026-02-01", payload: { channels: ["inr_search"], post: { title: "New" } },
    })));
    assert.equal(await fixture.news("exemple", id), null);
    assert.equal(fixture.signed.length, 2);
  } finally {
    if (previous === undefined) delete process.env.NEXT_PUBLIC_SUPABASE_URL;
    else process.env.NEXT_PUBLIC_SUPABASE_URL = previous;
  }
});

test("durable news and legacy URLs accept only this account's published pro-media assets", async () => {
  const previous = process.env.NEXT_PUBLIC_SUPABASE_URL;
  process.env.NEXT_PUBLIC_SUPABASE_URL = "https://storage.invalid";
  try {
    const images = [{ url: "https://storage.invalid/storage/v1/object/sign/inrcy-pro-media/" + photo.storage_path + "?token=expired" }];
    const publication = { id: "post", title: "Test", media_metadata: { inrSearch: { mediaMode: "images", images } } };
    const news: Dict = { publications: [publication], publication_deliveries: [{ publication_id: "post", status: "delivered" }] };
    const fixture = publicLoader({}, { news });
    const [item] = (await fixture.load()).publications;
    assert.match(item.imageUrl, /\/media\/news-/);
    assert.deepEqual(fixture.signed, []);
    const id = item.imageUrl.split("/").pop();
    assert.equal((await fixture.news("exemple", id)).storagePath, photo.storage_path);
    for (const path of ["users/other/image/private.jpg", "users/" + ACCOUNT + "/studio-identity-reference/image/private.jpg",
      "users/" + ACCOUNT + "/image/%252e%252e/secret.jpg", "users/" + ACCOUNT + "/image/_composition-recovery/draft.jpg"]) {
      Object.assign(images[0], { bucket: "inrcy-pro-media", storagePath: path, url: "" });
      assert.deepEqual((await fixture.load()).publications[0].imageUrls, []);
      assert.equal(await fixture.news("exemple", id), null);
    }
    Object.assign(images[0], { storagePath: photo.storage_path });
    news.app_events = [{ id: "event", payload: { publication_id: "post", results: { inr_search: { deleted: true } } } }];
    assert.equal(await fixture.news("exemple", id), null);
    assert.equal(fixture.signed.length, 1);
  } finally {
    if (previous === undefined) delete process.env.NEXT_PUBLIC_SUPABASE_URL;
    else process.env.NEXT_PUBLIC_SUPABASE_URL = previous;
  }
});

test("gallery relay refuses foreign, inactive, draft, hidden, removed and out-of-gallery media", async () => {
  const hidden = { ...photo, id: "10000000-0000-4000-8000-000000000033" };
  for (const fixture of [
    publicLoader({ enabled: false }, { gallery: [photo] }),
    publicLoader({ activationVersion: 1, activationRequested: false }, { gallery: [photo] }),
    publicLoader({}, { allowed: false, gallery: [photo] }),
    publicLoader({}, { profile: null, gallery: [photo] }),
    publicLoader({}, { missing: true, gallery: [photo] }),
    publicLoader({}, { gallery: [...Array(8).fill(hidden), photo] }),
    ...[{ user_id: "other" }, { media_type: "video" }, { is_active: false }, { bucket_name: "other" },
      { source: "ai_media_generation_draft" }, { upload_status: "pending" }, { original_deleted_at: "2026-01-01" },
      { storage_path: "users/other/image/test.jpg" }, { storage_path: `users/${ACCOUNT}/image/../private.jpg` },
      { storage_path: `users/${ACCOUNT}/studio-identity-reference/image/hidden.jpg` }]
      .map(change => publicLoader({}, { gallery: [{ ...photo, ...change }] })),
  ]) {
    assert.equal(await fixture.gallery("exemple", photo.id), null);
    assert.deepEqual(fixture.signed, []);
  }
  const allowed = publicLoader({}, { gallery: [photo] });
  assert.equal(await allowed.gallery("another", photo.id), null);
  assert.equal(await allowed.gallery("exemple", hidden.id), null);
  assert.equal(await allowed.gallery("exemple", "../" + photo.id), null);
  assert.deepEqual(allowed.signed, []);
});

test("an activated Search page is usable without a profile, keeps its URL and enriches from the account's latest data", async () => {
  const config = { activationVersion: 1, activationRequested: true, enabled: false, publicationReady: false,
    systemManaged: true, identityProvisional: true, pageTitle: "Votre entreprise" };
  const ownerProfile = { user_id: "00000000-0000-4000-8000-000000000099", company_legal_name: "Private owner company", phone: "0700000000", contact_email: "owner-private@example.test" };
  const empty = publicLoader(config, { profile: null, business: {}, ownerProfile });
  const page = await empty.load();
  assert.ok(page);
  assert.equal(page.companyName, "Utilisateur");
  assert.equal(page.pageTitle, "Utilisateur");
  assert.equal(page.slug, "exemple");
  for (const key of ["phone", "email", "address", "zip", "city", "country", "profession", "sectorLabel"]) assert.equal(page[key], "", key);
  assert.doesNotMatch(JSON.stringify(page), /Private owner|owner-private|0700000000/);
  assert.equal((await empty.status()).published, true);
  const profile: Dict = { user_id: ACCOUNT, company_legal_name: "Nouvel atelier", hq_city: "Arras", hq_zip: "62000" };
  const enriched = publicLoader(config, { profile, business: { sector: "artisan", business_description: "Notre nouvelle présentation." } });
  assert.equal((await enriched.load()).companyName, "Nouvel atelier");
  assert.equal((await enriched.load()).pageTitle, "Nouvel atelier");
  assert.equal((await enriched.load()).city, "Arras");
  assert.equal((await enriched.load()).slug, page.slug);
  profile.company_legal_name = "";
  profile.hq_city = "";
  assert.equal((await enriched.load()).companyName, "Utilisateur");
  assert.equal((await enriched.status()).published, true, "clearing a field never withdraws consent");
  assert.equal(await publicLoader({ ...config, activationRequested: false }, { profile: null, business: {} }).load(), null);
  assert.equal(await publicLoader(config, { profile: null, business: {}, allowed: false }).load(), null);
  assert.equal(await publicLoader(config, { profile: null, business: {}, profileError: true }).load(), null);
});

function schemas(data: Dict) {
  const loaded = { exports: {} as Dict };
  const code = `${compile("app/entreprises/[slug]/page.tsx")}\nexports.__schema = buildJsonLd; exports.__faq = buildFaqJsonLd; exports.__news = buildNewsJsonLd;`;
  const translator = (key: string) => key;
  new Function("module", "exports", "require", code)(loaded, loaded.exports, (name: string) => {
    if (name === "@/lib/ctaPhoneNumbers") return ctaPhones;
    if (name === "@/lib/inrSearchPublic") return { buildInrSearchPublicUrl: () => "https://app.inrcy.com/entreprises/exemple" };
    if (name === "@/lib/openingSchedule") return { buildOpeningHoursSpecifications: () => [] };
    return {};
  });
  return { business: loaded.exports.__schema(data, translator, "fr-FR"), faq: loaded.exports.__faq(data), news: loaded.exports.__news(data, translator, "fr-FR") };
}

test("old pages retain their public information unless the professional chooses otherwise", async () => {
  assert.deepEqual(policy.normalizeInrSearchDisplaySettings(undefined), { phone: true, email: true, address: true, contactName: true, logo: true, badge: true, website: true, socials: true });
  assert.equal(policy.normalizeInrSearchDisplaySettings({ phone: false, email: "false", unknown: false }).phone, false);
  assert.equal(policy.normalizeInrSearchDisplaySettings({ email: "false" }).email, true);
  const data = await publicLoader().load();
  assert.equal(data.phone, PHONE);
  assert.ok(data.faq.some((item: Dict) => item.answer.includes(PHONE)));
  assert.equal(schemas(data).business.telephone, "+33612345678");
  for (const [phone, expected] of [
    ["06 12 34 56 78 / 01 23 45 67 89", ["+33612345678", "+33123456789"]],
    ["+243981837026 / +8618666071730", ["+243981837026", "+8618666071730"]],
    ["0033 (0)6 12 34 56 78 / +86 186 6607 1730", ["+33612345678", "+8618666071730"]],
  ] as const) {
    const fixture = publicLoader();
    fixture.privateProfile!.phone = phone;
    const page = await fixture.load();
    assert.equal(page.phone, phone);
    const schema = schemas(page).business;
    assert.deepEqual(schema.telephone, expected);
    assert.deepEqual(schema.contactPoint.telephone, expected);
  }
});

test("a hidden telephone is absent from the real public DTO, repeated text, FAQ and JSON-LD", async () => {
  for (const phone of [PHONE, `${PHONE} / +8618666071730`]) {
    const h = publicLoader({ display: { phone: false }, pageTitleOverride: "Notre titre", pageDescriptionOverride: "Téléphone : +33 6 12 34 56 78" });
    h.privateProfile!.phone = phone;
    if (phone.includes("+8618666071730")) h.privateBusiness.business_description += " Contact alternatif : +8618666071730.";
    const before = structuredClone(h.privateProfile);
    const data = await h.load();
    const output = JSON.stringify({ data, schema: schemas(data) });
    assert.equal(data.phone, "");
    assert.equal(data.pageTitle, "Notre titre");
    for (const secret of [PHONE, "0612345678", "+33 6 12 34 56 78", "+33612345678", "+8618666071730"]) assert.ok(!output.includes(secret), `hidden telephone leaked: ${secret}`);
    assert.equal(schemas(data).business.telephone, undefined);
    assert.equal(schemas(data).business.contactPoint.telephone, undefined);
    assert.deepEqual(h.privateProfile, before, "the private profile is unchanged");
  }
});

test("hidden telephone variants include French international formatting and optional trunk prefix", () => {
  const sanitize = policy.createInrSearchPublicTextSanitizer({ phone: false }, { phone: PHONE });
  for (const value of ["06.12.34.56.78", "+33 (0)6 12 34 56 78", "0033 (0)6 12 34 56 78", "tel:+33612345678"]) assert.equal(sanitize(value), "", value);
  assert.equal(sanitize("Une prestation à 120 €"), "Une prestation à 120 €");
});

test("contact and media choices remove their corresponding public data rather than only CSS", async () => {
  const data = await publicLoader({ display: { phone: false, email: false, address: false, contactName: false, logo: false, badge: false, website: false, socials: false } }).load();
  for (const key of ["phone", "email", "address", "zip", "city", "country", "addressLine", "contactName", "logoUrl", "inrBadgeUrl", "inrBadgeQrUrl", "websiteUrl", "googleBusinessUrl"]) assert.equal(data[key], "", key);
  assert.deepEqual(data.socialLinks, []);
  const output = JSON.stringify({ data, schema: schemas(data) });
  for (const secret of [PHONE, "prive@example.com", "15 rue Privée", "75001", "Jean Durand"]) assert.ok(!output.includes(secret), secret);
  assert.equal(schemas(data).business.contactPoint, undefined);
  assert.equal(schemas(data).business.address, undefined);
});

test("disabled rubriques do not reappear in FAQs or structured data", async () => {
  const sections = Object.fromEntries(Object.keys(policy.DEFAULT_INR_SEARCH_SECTIONS).map(key => [key, false]));
  const data = await publicLoader({ sections }).load();
  assert.equal(data.phone, ""); assert.equal(data.description, ""); assert.equal(data.profession, ""); assert.equal(data.openingHours, "");
  for (const key of ["services", "zones", "strengths", "media", "publications", "socialLinks", "faq"]) assert.deepEqual(data[key], [], key);
  const schema = schemas(data);
  assert.equal(schema.faq, null); assert.equal(schema.news, null);
  assert.equal(schema.business.hasOfferCatalog, undefined); assert.equal(schema.business.potentialAction, undefined);
});
