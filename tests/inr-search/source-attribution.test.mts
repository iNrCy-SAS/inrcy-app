import assert from "node:assert/strict";
import test from "node:test";
import { detectSource } from "../../app/entreprises/[slug]/inrSearchSource.ts";

test("iNrSearch keeps direct and unknown visits distinct from explicit sources", () => {
  assert.equal(detectSource("", ""), "direct");
  assert.equal(detectSource("?utm_source=&other=ignored", ""), "direct");
  assert.equal(detectSource("?source=newsletter", ""), "other");
  assert.equal(detectSource("", "https://example.org/article"), "other");
  assert.equal(detectSource("?utm_source=OpenAI&source=bing.com", ""), "chatgpt");
  assert.equal(detectSource("?utm_source=&source=Perplexity", ""), "perplexity");
});

test("iNrSearch preserves source precedence for AI assistants, search engines and social networks", () => {
  for (const [source, hosts] of Object.entries({
    chatgpt: ["chatgpt.com", "OPENAI.com"],
    perplexity: ["perplexity.ai"],
    gemini: ["gemini.google.com", "bard.google.com"],
    copilot: ["copilot.microsoft.com", "bing.com/chat"],
    google: ["www.google.fr"],
    bing: ["www.bing.com"],
    social: ["X.com", "twitter.com", "facebook.com", "instagram.com", "linkedin.com", "tiktok.com", "youtube.com", "pinterest.com"],
  })) {
    for (const host of hosts) {
      assert.equal(detectSource("", "https://" + host + "/"), source, host);
      assert.equal(detectSource("?utm_source=" + encodeURIComponent(host), ""), source, host);
    }
  }
  assert.equal(detectSource("?source=facebook", "https://www.google.com"), "google");
  assert.equal(detectSource("?source=bing.com", "https://chatgpt.com"), "chatgpt");
});
