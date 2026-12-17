import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import test from "node:test";
import type { ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import ts from "typescript";
import * as phones from "../../lib/ctaPhoneNumbers.ts";
import * as editions from "../../lib/dashboardEdition.ts";
import * as badgePolicy from "../../lib/inrBadgeEditionPolicy.ts";
import * as language from "../../lib/inrBadgeLanguage.ts";
import * as links from "../../lib/inrBadgeLinks.ts";
import * as sharing from "../../lib/inrBadgeSettings.ts";
import * as theme from "../../lib/inrBadgeTheme.ts";

const require = createRequire(import.meta.url);
const read = (file: string) => readFileSync(new URL("../../" + file, import.meta.url), "utf8");
const fileName = "app/badge/[slug]/page.tsx";
const compiled = ts.transpileModule(read(fileName), {
  fileName,
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX, esModuleInterop: true },
}).outputText;
const accountId = "00000000-0000-4000-8000-000000000001";
const primaryUrl = "https://example.com/";
const whatsapp = { label: "WhatsApp & infos", url: "https://wa.me/33600000000?text=Bonjour", icon: "whatsapp", enabled: true };

async function renderBadge(edition: editions.DashboardEdition, inrBadgeLinks: unknown, connected = true) {
  const settings = { inrBadge: { activationVersion: 1 }, inrBadgeLinks, inrBadgeShareSettings: { appointment: false } };
  const db = {
    from(table: string) {
      const query = {
        select: () => query,
        eq: (key: string, value: string) => {
          assert.equal(key, "user_id");
          assert.equal(value, accountId);
          return query;
        },
        order: () => query,
        limit: () => query,
        maybeSingle: async () => ({ data: table === "pro_tools_configs" ? { settings } : {}, error: null }),
      };
      return query;
    },
  };
  const modules: Record<string, unknown> = {
    "react/jsx-runtime": require("react/jsx-runtime"),
    "next-intl/server": { getTranslations: async () => (key: string) => key },
    "next/headers": { headers: async () => new Headers() },
    "next/navigation": { notFound: () => assert.fail("Published badge not rendered") },
    "@/lib/supabaseAdmin": { supabaseAdmin: db },
    "@/lib/inrBadge": { extractInrBadgeUserIdFromSlug: () => accountId },
    "@/lib/profileLogo": { getProfileLogoVersion: () => "" },
    "@/lib/ctaPhoneNumbers": phones,
    "@/lib/dashboardEdition": editions,
    "@/lib/dashboardEditionServer": {
      getDashboardEditionForAccountId: async (id: string) => { assert.equal(id, accountId); return edition; },
    },
    "@/lib/inrBadgeSettings": sharing,
    "@/lib/inrBadgeEditionPolicy": badgePolicy,
    "@/lib/inrBadgeTheme": theme,
    "@/lib/inrBadgeLanguage": language,
    "@/lib/inrBadgeLinks": links,
    "@/lib/inrBadgePresentation": { getInrBadgePresentation: () => "" },
    "@/lib/inrSearchPublic": {},
    "@/lib/pinterestOAuth": {},
    "@/lib/professionalBusinessIdentity": { resolveProfessionalCompanyNameFromProfile: () => "Atelier", sanitizeProfessionalIdentityText: () => "" },
    "@/lib/channelConnectionState": {
      getChannelConnectionStates: async () => ({
        native_channels: { inrbadge: { allowed: true, published: true } },
        site_web: { connected, url: primaryUrl },
        gmb: {}, facebook: {}, instagram: {}, linkedin: {}, threads: {}, x: {}, pinterest: {}, tiktok: {}, youtube_shorts: {},
      }),
    },
    "./badge.module.css": { __esModule: true, default: new Proxy({}, { get: (_, key) => String(key) }) },
  };
  type Page = (props: { params: Promise<{ slug: string }> }) => Promise<ReactNode>;
  const page = { exports: {} as { default: Page } };
  new Function("exports", "require", compiled)(page.exports, (name: string) => {
    if (Object.hasOwn(modules, name)) return modules[name];
    if (name.startsWith("@/public/")) return { src: "/fixture.png" };
    if (name.startsWith("./Badge")) return () => null;
    return assert.fail("Unexpected badge dependency " + name);
  });
  return renderToStaticMarkup(await page.exports.default({ params: Promise.resolve({ slug: "atelier" }) }));
}

test("Premium public badge includes only enabled shortcuts, without changing native channel analytics", async () => {
  const html = await renderBadge("premium", [whatsapp, { label: "Privé", url: "https://example.com/private", icon: "shop", enabled: false }]);
  assert.match(html, /class="channelsGrid" data-count="2"/);
  assert.match(html, /data-inrbadge-action="site_web" data-inrbadge-target="https:\/\/example\.com\/"/);
  assert.doesNotMatch(html, /Privé|example\.com\/private|badge-links\/shop/);
  const anchor = html.match(/<a [^>]+href="https:\/\/wa\.me\/[^>]+>.*?<\/a>/)?.[0] ?? "";
  assert.ok(anchor.includes('href="' + whatsapp.url + '"'));
  assert.match(anchor, /target="_blank" rel="noopener noreferrer nofollow ugc"/);
  assert.match(anchor, /aria-label="WhatsApp &amp; infos" title="WhatsApp &amp; infos"/);
  assert.match(anchor, /data-inrbadge-action="other" data-inrbadge-target="badge_link"/);
  assert.match(anchor, /src="\/icons\/badge-links\/whatsapp.svg" alt=""/);
});

test("Basic and Standard never expose legacy Premium URLs or preload their icons", async () => {
  for (const edition of ["basic", "standard"] as const) {
    const html = await renderBadge(edition, [whatsapp]);
    assert.match(html, /class="channelsGrid" data-count="1"/);
    assert.doesNotMatch(html, /badge-links|WhatsApp|wa\.me|badge_link/);
  }
});

test("invalid saved data cannot inject a destination or arbitrary icon into the public card", async () => {
  for (const entry of [{ ...whatsapp, icon: "//example.com/icon.svg" }, { ...whatsapp, url: "javascript:alert(1)" }]) {
    const html = await renderBadge("premium", [entry]);
    assert.match(html, /class="channelsGrid" data-count="1"/);
    assert.doesNotMatch(html, /icon\.svg|javascript:|WhatsApp|badge_link/);
  }
});

test("Premium shortcuts work alone and form balanced rows with existing channels", async () => {
  const only = await renderBadge("premium", [whatsapp], false);
  assert.match(only, /class="channelsGrid" data-count="1"/);
  assert.match(only, /data-inrbadge-target="badge_link"/);
  const many = Array.from({ length: links.MAX_BADGE_LINKS }, (_, i) => ({
    icon: "shop", url: "https://example.com/" + i, label: "Boutique " + i, enabled: true,
  }));
  const html = await renderBadge("premium", many);
  const rows = [...html.matchAll(/<div class="channelsRow">(.*?)<\/div>/g)].map(row => (row[1].match(/<a /g) ?? []).length);
  assert.equal(rows.reduce((a, b) => a + b, 0), many.length + 1);
  assert.ok(Math.max(...rows) <= 4 && Math.max(...rows) - Math.min(...rows) <= 1);
  assert.equal((html.match(/data-inrbadge-target="badge_link"/g) ?? []).length, many.length);
});

test("the public badge uses only self-contained local SVGs for its shortcut palette", () => {
  for (const icon of links.INR_BADGE_LINK_ICONS) {
    const src = links.inrBadgeLinkIconSrc(icon);
    assert.match(src, /^\/icons\/badge-links\/[a-z]+\.svg$/);
    const svg = read("public" + src);
    assert.match(svg, /<svg [^>]*viewBox="0 0 64 64"/);
    assert.doesNotMatch(svg, /<script|<foreignObject|<image|\bhref=|\bon\w+=|url\((?!#)/i);
  }
});
