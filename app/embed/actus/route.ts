import { getTranslations } from "next-intl/server";
import { NextResponse } from "next/server";
import { createClient } from "@supabase/supabase-js";
import crypto from "crypto";
import { enforceRateLimit, getClientIp } from "@/lib/rateLimit";
import { resolveWidgetUserIdFromDomain, normalizeWidgetDomain, normalizeWidgetSource, type WidgetSource } from "@/lib/widgets/domainRegistry";
import { renderEmbedHtml, type DesignMode, type FontMode, type LayoutMode, type ThemeMode } from "./_lib/render";
import { loadSiteWebWidgetArticles } from "@/lib/widgets/siteWebArticles";

export const runtime = "nodejs";

type WidgetTokenPayload = {
  v: 1;
  domain: string;
  source: string;
  iat: number;
  exp: number;
};

function b64urlEncode(buf: Buffer) {
  return buf.toString("base64").replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}

function b64urlDecodeToBuffer(s: string) {
  const pad = s.length % 4;
  const base64 = (s + (pad ? "=".repeat(4 - pad) : "")).replace(/-/g, "+").replace(/_/g, "/");
  return Buffer.from(base64, "base64");
}

function verifyWidgetToken(token: string, secret: string): WidgetTokenPayload | null {
  const parts = token.split(".");
  if (parts.length !== 2) return null;
  const [body, sig] = parts;
  const expected = b64urlEncode(crypto.createHmac("sha256", secret).update(body).digest());
  const a = Buffer.from(sig);
  const b = Buffer.from(expected);
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null;

  let payload: WidgetTokenPayload;
  try {
    payload = JSON.parse(b64urlDecodeToBuffer(body).toString("utf8"));
  } catch (error) {
    if (error instanceof SyntaxError) return null;
    throw error;
  }
  if (!payload || payload.v !== 1) return null;
  const now = Math.floor(Date.now() / 1000);
  if (payload.exp && now > payload.exp) return null;
  return payload;
}

function buildFrameAncestors(): string {
  // Public read-only widget: allow embedding from any site builder/editor.
  // The signed token still controls what content can be requested.
  return "frame-ancestors *";
}

function clampLimit(value: string | null) {
  const parsed = parseInt(value || "5", 10) || 5;
  return Math.min(10, Math.max(3, parsed));
}

function clampFont(value: string | null): FontMode {
  const v = (value || "site").trim().toLowerCase();
  return v === "inter" || v === "poppins" || v === "montserrat" || v === "lora" ? v : "site";
}

function clampLayout(value: string | null): LayoutMode {
  const v = (value || "list").trim().toLowerCase();
  return v === "carousel" || v === "grid" || v === "compact" ? v : "list";
}

function clampDesign(value: string | null): DesignMode {
  const v = (value || "contemporary").trim().toLowerCase();
  return v === "essential" || v === "classic" || v === "contemporary" || v === "futuristic" || v === "elegant" ? v : "contemporary";
}

function clampTheme(value: string | null): ThemeMode {
  const v = (value || "nature").trim().toLowerCase();
  return v === "white" || v === "dark" || v === "gray" || v === "nature" || v === "sand" || v === "blue" || v === "terracotta" || v === "anthracite" || v === "custom" ? v : "nature";
}

function clampAccent(value: string | null) {
  const v = (value || "").trim().toUpperCase();
  return /^#[0-9A-F]{6}$/.test(v) ? v : "";
}


async function fetchArticles(domain: string, source: WidgetSource, limit: number) {
  const userId = await resolveWidgetUserIdFromDomain(domain, source);
  if (!userId) return [];

  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) throw new Error("Configuration Supabase incomplète côté serveur.");

  const supabase = createClient(url, key, { auth: { persistSession: false } });
  return loadSiteWebWidgetArticles(supabase, userId, limit);
}

function htmlResponse(html: string, status = 200, _domain?: string | null) {
  return new NextResponse(html, {
    status,
    headers: {
      "content-type": "text/html; charset=utf-8",
      "cache-control": "private, no-store, max-age=0",
      "x-robots-tag": "noindex, nofollow",
      "content-security-policy": buildFrameAncestors(),
    },
  });
}

export async function GET(req: Request) {
  const i18nT = await getTranslations("public");
  let language: string | undefined;
  try {
    const { searchParams } = new URL(req.url);
    const domain = normalizeWidgetDomain(searchParams.get("domain"));
    const source = normalizeWidgetSource(searchParams.get("source") || "site_web");
    const title = (searchParams.get("title") || "Actualités").trim();
    const limit = clampLimit(searchParams.get("limit"));
    const layout = clampLayout(searchParams.get("layout"));
    const font = clampFont(searchParams.get("font"));
    const design = searchParams.has("design") ? clampDesign(searchParams.get("design")) : undefined;
    const theme = clampTheme(searchParams.get("theme"));
    const accent = clampAccent(searchParams.get("accent"));
    const requestedFrameId = (searchParams.get("frameId") || "inrcy-embed").trim();
    const frameId = /^[a-z0-9_-]{1,120}$/iu.test(requestedFrameId) ? requestedFrameId : "inrcy-embed";
    const token = searchParams.get("token") || "";
    language = searchParams.get("lang") ?? (searchParams.has("site") ? "fr" : undefined);

    // Static sites share OVH technical hostnames: never use that hostname to
    // resolve an account. This explicit mode cannot fall back to legacy tokens.
    if (searchParams.has("site")) {
      const empty = (status: number) => htmlResponse(renderEmbedHtml({ title, articles: [], layout, font, design, theme, accent, frameId, language, integrated: true }), status);
      const siteId = searchParams.get("site") || "";
      if (searchParams.getAll("site").length !== 1 || searchParams.getAll("token").length !== 1 || searchParams.getAll("source").length !== 1
        || searchParams.has("domain") || searchParams.get("source") !== "site_web"
        || !/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/iu.test(siteId) || !/^s2\.[A-Za-z0-9_-]{43}$/u.test(token)
        || searchParams.getAll("lang").length > 1 || !["fr", "en", "de", "es", "it", "nl", "pt", "th", "zh", "tr"].includes(language ?? "")) return empty(400);
      const limited = await enforceRateLimit({ name: "embed_actus_static", identifier: `${getClientIp(req)}:${siteId.toLowerCase()}`, limit: 180, window: "5 m" });
      if (limited) return empty(429);
      const { resolveStaticNewsAccount } = await import("@/lib/sites/siteStaticNews");
      const accountId = await resolveStaticNewsAccount(siteId, token, req.signal);
      if (!accountId) return empty(403);
      const url = process.env.NEXT_PUBLIC_SUPABASE_URL, key = process.env.SUPABASE_SERVICE_ROLE_KEY;
      if (!url || !key) return empty(503);
      const supabase = createClient(url, key, { auth: { persistSession: false } });
      const articles = await loadSiteWebWidgetArticles(supabase, accountId, limit);
      return htmlResponse(renderEmbedHtml({ title, articles, layout, font, design, theme, accent, frameId, language, integrated: true }));
    }

    if (!domain) return htmlResponse(renderEmbedHtml({ title, articles: [], layout, font, design, theme, accent, frameId, language }), 400, domain);
    if (!source) return htmlResponse(renderEmbedHtml({ title, articles: [], layout, font, design, theme, accent, frameId, language }), 400, domain);
    if (!token) return htmlResponse(renderEmbedHtml({ title, articles: [], layout, font, design, theme, accent, frameId, language }), 401, domain);

    const signingSecret = process.env.INRCY_WIDGETS_SIGNING_SECRET;
    if (!signingSecret) throw new Error("Configuration du widget incomplète côté serveur.");

    const tok = verifyWidgetToken(token, signingSecret);
    if (!tok) return htmlResponse(renderEmbedHtml({ title, articles: [], layout, font, design, theme, accent, frameId, language }), 401, domain);
    const tokDomain = normalizeWidgetDomain(tok.domain);
    const tokSource = normalizeWidgetSource(tok.source);
    if (tokDomain !== domain || tokSource !== source) {
      return htmlResponse(renderEmbedHtml({ title, articles: [], layout, font, design, theme, accent, frameId, language }), 403, tokDomain || domain);
    }

    // Do not bind public widgets to the parent frame origin.
    // Site builders (Wix, Webflow, Squarespace, Shopify, etc.) often render
    // previews from technical domains that differ from the final customer domain.
    // The signed token + domain/source match above remain the access control.

    const ip = getClientIp(req);
    const rateLimited = await enforceRateLimit({
      name: "embed_actus_public",
      identifier: `${ip}:${domain}:${source}`,
      limit: 180,
      window: "5 m",
    });
    if (rateLimited) {
      return htmlResponse(renderEmbedHtml({ title, articles: [], layout, font, design, theme, accent, frameId, language }), 429, tokDomain);
    }

    const articles = await fetchArticles(domain, source, limit);
    return htmlResponse(renderEmbedHtml({ title, articles, layout, font, design, theme, accent, frameId, language }), 200, tokDomain);
  } catch {
    // Never log the embed URL, its credential or the customer's domain.
    console.error("[embed-actus] widget_render_failed");
    return htmlResponse(renderEmbedHtml({ title: language ? "Actualités" : i18nT("actualites_a3baa78e"), language, articles: [], layout: "list", font: "site", theme: "nature", frameId: "inrcy-embed" }), 500);
  }
}
