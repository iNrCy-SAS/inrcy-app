import assert from "node:assert/strict";
import test from "node:test";
import { runtimeModules } from "../inragent/runtime-module-loader.mts";
import { textSentenceSegments, textWordSegments } from "../../lib/textSegmentation.ts";
import { getInrBadgePresentation } from "../../lib/inrBadgePresentation.ts";

// Firefox115 (still used on Windows7) has no Intl.Segmenter. Loading a helper
// shared with Snapchat must not prevent the entire dashboard from mounting.
test("publication helpers load and keep Unicode limits without Intl.Segmenter", () => {
  const descriptor = Object.getOwnPropertyDescriptor(Intl, "Segmenter");
  Object.defineProperty(Intl, "Segmenter", { configurable: true, value: undefined });
  try {
    const load = runtimeModules();
    const policy = load<typeof import("../../lib/premiumSocialPolicy.ts")>("lib/premiumSocialPolicy.ts");
    const { getBoosterPublicationTextPreview: preview } = load<typeof import("../../lib/boosterPublicationTextPreview.ts")>("lib/boosterPublicationTextPreview.ts");
    assert.equal(policy.isSnapchatStoryCaptionValid("Notre nouvelle offre"), true);
    assert.equal(policy.isSnapchatStoryCaptionValid("Bonjour 🤗"), false);

    const post = { accountId: "pro", mediaKind: "none" as const, mediaUrls: [], text: "" };
    // Code points or code units alone overcount these user-visible characters.
    for (const grapheme of ["e\u0301", "🛠️", "👍🏽", "🇫🇷"]) {
      const text = grapheme.repeat(300);
      assert.equal(policy.validatePremiumSocialPost("bluesky", { ...post, text }), null, grapheme);
      const result = preview("bluesky", { content: text, ctaMode: "none", hashtags: [] });
      assert.equal(result.text, text);
      assert.equal(result.count, 300);
      assert.equal(result.max, 300);
      assert.equal(policy.validatePremiumSocialPost("bluesky", { ...post, text: text + "x" }), "bluesky_text_limit");
    }
    assert.equal(policy.validatePremiumSocialPost("bluesky", { ...post, text: "👨‍👨‍👧‍👦".repeat(160) }), "bluesky_text_limit", "UTF8 byte limit remains enforced");
    assert.equal(Intl.Segmenter, undefined, "no global polyfill or browser mutation");
  } finally {
    if (descriptor) Object.defineProperty(Intl, "Segmenter", descriptor);
    else Reflect.deleteProperty(Intl, "Segmenter");
  }
});

test("video speech, SEO analysis and the WordPress overview still render without Intl.Segmenter", () => {
  const descriptor = Object.getOwnPropertyDescriptor(Intl, "Segmenter");
  Object.defineProperty(Intl, "Segmenter", { configurable: true, value: undefined });
  try {
    const load = runtimeModules();
    const speech = load<typeof import("../../lib/aiMediaVideoSpeechBudget.ts")>("lib/aiMediaVideoSpeechBudget.ts");
    const { splitAiMediaSpokenScript } = load<typeof import("../../lib/aiMediaSpokenScript.ts")>("lib/aiMediaSpokenScript.ts");
    const { seoWords } = load<typeof import("../../lib/sites/seoPageQuality.ts")>("lib/sites/seoPageQuality.ts");
    const { buildWordPressSiteOverview } = load<typeof import("../../lib/sites/wordpressSiteOverview.ts")>("lib/sites/wordpressSiteOverview.ts");
    for (const spokenScript of [undefined, "", "Bonjour.\nL’atelier est ouvert !", "你好，世界。", "ยินดีต้อนรับ", "🇫🇷 👩‍👩‍👧‍👦"]) {
      const state = speech.getAiMediaVideoSpeechState({ kind: "video", durationSeconds: 8, withNarration: true, spokenScript });
      assert.equal(state.script, spokenScript || "");
      assert.equal(splitAiMediaSpokenScript(state.script, [8, 8]).join(""), state.script);
    }
    assert.deepEqual(seoWords("École et métiers", "fr-FR"), ["ecole", "et", "metiers"]);
    for (const title of ["我们安装报警系统", "ยินดีต้อนรับ"]) {
      assert.ok(seoWords(title).length);
      const overview = buildWordPressSiteOverview([{ id: 1, title, text: title, kind: "pages", url: "https://example.test/", score: 85 }], true);
      assert.equal(overview.mean, 85);
    }
    assert.equal(Intl.Segmenter, undefined);
  } finally {
    if (descriptor) Object.defineProperty(Intl, "Segmenter", descriptor);
    else Reflect.deleteProperty(Intl, "Segmenter");
  }
});

test("SEO keeps native word boundaries and falls back to the default locale for invalid tags", () => {
  const { seoWords, foldSeoText } = runtimeModules()<typeof import("../../lib/sites/seoPageQuality.ts")>("lib/sites/seoPageQuality.ts");
  const text = "我们安装报警系统。ยินดีต้อนรับ";
  for (const locale of ["zh-CN", "th-TH", undefined]) {
    const expected = [...new Intl.Segmenter(locale, { granularity: "word" }).segment(text)]
      .filter(word => word.isWordLike).map(word => foldSeoText(word.segment));
    assert.deepEqual(seoWords(text, locale ?? "invalid locale"), expected);
  }
});

test("SEO opening words and badge sentences remain usable without Intl.Segmenter", () => {
  const descriptor = Object.getOwnPropertyDescriptor(Intl, "Segmenter");
  Object.defineProperty(Intl, "Segmenter", { configurable: true, value: undefined });
  try {
    const text = "Été 👩🏽‍🔧 : l’atelier répare les vélos. Café & thé pour l'équipe.";
    const segments = [...textWordSegments(text, "fr-FR")];
    assert.deepEqual(segments.map(word => word.segment), ["Été", "l’atelier", "répare", "les", "vélos", "Café", "thé", "pour", "l'équipe"]);
    for (const word of segments) assert.equal(text.slice(word.index, word.index + word.segment.length), word.segment, "offsets preserve original accents and emoji");
    const sentences = [...textSentenceSegments("Dr. Élodie crée des objets de 3.5 mètres. « Du sur-mesure ! » Puis la suite.", "fr-FR")];
    assert.deepEqual(sentences.map(sentence => sentence.segment.trim()), ["Dr.", "Élodie crée des objets de 3.5 mètres.", "« Du sur-mesure ! »", "Puis la suite."]);
    assert.equal(getInrBadgePresentation({ description: "Dr. Élodie propose des soins dentaires. Découvrez le cabinet." }), "Dr. Élodie propose des soins dentaires.");
    assert.equal(getInrBadgePresentation({ description: "Nous réparons les vélos électriques 🚲. La suite de notre activité." }), "Nous réparons les vélos électriques 🚲.");
    assert.deepEqual([...textSentenceSegments("我们安装报警系统。欢迎联系我们！", "zh-CN")].map(sentence => sentence.segment), ["我们安装报警系统。", "欢迎联系我们！"]);
    assert.equal(Intl.Segmenter, undefined);
  } finally {
    if (descriptor) Object.defineProperty(Intl, "Segmenter", descriptor);
    else Reflect.deleteProperty(Intl, "Segmenter");
  }
});
