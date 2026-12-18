import assert from "node:assert/strict";
import test from "node:test";
import { editableHtmlToSiteText, siteTextToEditableHtml } from "../../lib/boosterFormatting.ts";

test("website typography survives the native stored-text round trip and preserves visible destinations", () => {
  const stored = editableHtmlToSiteText('<div><span style="font-family:Georgia;font-size:22px"><strong>Notre atelier</strong> https://example.test/visite</span></div>');
  assert.match(stored, /font-family:Georgia/);
  assert.match(stored, /font-size:22px/);
  assert.match(stored, /https:\/\/example\.test\/visite/);
  const reopened = siteTextToEditableHtml(stored);
  assert.match(reopened, /font-family:Georgia/);
  assert.match(reopened, /font-size:22px/);
  assert.match(reopened, /<strong>Notre atelier<\/strong>/);
  assert.match(reopened, /https:\/\/example\.test\/visite/);
});

test("native website text removes unsupported CSS and keeps the approved typography only", () => {
  const stored = editableHtmlToSiteText('<span style="font-family:Verdana;font-size:18px;position:fixed;background:url(javascript:alert(1))">Conseils</span>');
  assert.match(stored, /font-family:Verdana/);
  assert.match(stored, /font-size:18px/);
  assert.doesNotMatch(stored, /javascript|background|position/);
});
