import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { CHANNEL_PUBLICATION_ERRORS_FR, getProviderPublicationErrorMessage } from "../../lib/publicationErrorFrench.ts";
import { runtimeModules } from "../inragent/runtime-module-loader.mts";

const load = runtimeModules({
  "@/lib/observability/logger": { log: {} },
  "@/lib/supabaseAdmin": {},
  "@/lib/googleBusinessPostTransport": {},
});
const diagnostics = load<typeof import("../../lib/channelPublishDiagnostics.ts")>("lib/channelPublishDiagnostics.ts");
const { getLocalizedErrorMessage, getLocalizedApiError } =
  load<typeof import("../../lib/userFacingErrors.ts")>("lib/userFacingErrors.ts");
const locales = ["fr-FR", "en-GB", "es-ES", "it-IT", "de-DE", "nl-NL", "pt-PT", "th-TH", "tr-TR", "zh-CN"];
const codes = ["snapchat_spotlight_rejected", "snapchat_media_expired", "snapchat_invalid_link", "snapchat_vertical_video_required",
  "snapchat_story_caption_invalid", "snapchat_permission_required", "bubble_access_disabled"] as const;

test("server diagnostics use the specific Snapchat message without exposing provider details or forcing reconnection", () => {
  for (const code of codes) {
    const expected = CHANNEL_PUBLICATION_ERRORS_FR[code];
    const error = Object.assign(new Error(code), { code, status: code === "snapchat_permission_required" ? 403 : 422 });
    assert.equal(getProviderPublicationErrorMessage("snapchat", code), expected);
    assert.equal(diagnostics.getPublishChannelUserMessage("snapchat", error), expected);
    assert.equal(diagnostics.getPublishChannelUserMessage("snapchat", { code, message: "PRIVATE" }), expected);
    assert.equal(diagnostics.isPublishReconnectRequiredError("snapchat", error, expected, "publish"), false);
  }
  assert.equal(getProviderPublicationErrorMessage("instagram", "snapchat_invalid_link"), null);
  assert.equal(diagnostics.getPublishChannelUserMessage("bluesky", "bubble_access_disabled"), "Ce canal est indisponible.");
});

test("all ten locales translate codes, stored French copy and HTTP failures and match the Story editor", async () => {
  for (const code of codes) {
    const variations = new Set<string>();
    for (const locale of locales) {
      const expected = getLocalizedErrorMessage(code, locale);
      variations.add(expected);
      assert.equal(getLocalizedErrorMessage(CHANNEL_PUBLICATION_ERRORS_FR[code], locale), expected);
      assert.equal(getLocalizedErrorMessage({ code, message: "PRIVATE" }, locale, "fallback", { allowUnknownMessage: false }), expected);
      assert.equal(getLocalizedErrorMessage({ error: code }, locale), expected);
      assert.equal(await getLocalizedApiError(Response.json({ error: { code }, message: "PRIVATE" }, { status: 403 }), locale), expected);
      assert.doesNotMatch(expected, /snapchat_|bubble_|PRIVATE|fallback/);
      if (code === "snapchat_story_caption_invalid") {
        const catalog = JSON.parse(readFileSync(new URL("../../messages/" + locale + "/booster.json", import.meta.url), "utf8"));
        assert.equal(catalog.snapchat_caption_hint, expected);
        assert.match(expected, /250/);
        assert.match(catalog.snapchat_spotlight_processing, /Spotlight/);
      }
    }
    assert.equal(variations.size, locales.length, code);
  }
});
