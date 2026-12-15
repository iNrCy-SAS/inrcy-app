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
