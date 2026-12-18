import assert from "node:assert/strict";
import test from "node:test";
import { buildBoosterContentLinkInsertion, getBoosterContentLinkUrl } from "../../lib/boosterContentLinks.ts";

const url = "https://app.inrcy.com/dashboard?action=channels";

test("a selected social caption label keeps both its wording and the visible destination", () => {
  const content = "Découvrir nos réalisations. À bientôt !";
  const end = content.indexOf(".");
  const insertion = buildBoosterContentLinkInsertion(content, { start: 0, end }, url);
  assert.equal(insertion?.content, `Découvrir nos réalisations ${url}. À bientôt !`);
  assert.equal(insertion?.replaceSelection, false);
  assert.ok(!/<a|\]\(/.test(insertion!.content));
});

test("the URL is inserted at the saved caret without merging two words or removing paragraphs", () => {
  const content = "Avant après\n\nDernier paragraphe.";
  const insertion = buildBoosterContentLinkInsertion(content, { start: 6, end: 6 }, url);
  assert.equal(insertion?.content, `Avant ${url} après\n\nDernier paragraphe.`);
  assert.equal(insertion?.content.slice(insertion.cursor), "après\n\nDernier paragraphe.");
});

test("an existing URL selected in a publication is replaced once", () => {
  const content = "Voir https://example.com/offre pour réserver.";
  const start = content.indexOf("https:");
  const end = content.indexOf(" pour");
  const insertion = buildBoosterContentLinkInsertion(content, { start, end }, url);
  assert.equal(insertion?.content, `Voir ${url} pour réserver.`);
  assert.equal(insertion?.replaceSelection, true);
});

test("empty posts and out-of-range selections keep a readable destination", () => {
  assert.equal(buildBoosterContentLinkInsertion("", { start: 0, end: 0 }, url)?.content, url);
  assert.equal(buildBoosterContentLinkInsertion("Contact", { start: 999, end: 999 }, url)?.content, `Contact ${url}`);
  assert.equal(buildBoosterContentLinkInsertion("Contact", { start: -9, end: -2 }, url)?.content, `${url} Contact`);
});

test("social publication links only accept a complete HTTP or HTTPS URL", () => {
  assert.equal(getBoosterContentLinkUrl(" https://example.com/réserver?q=un%20deux#offre "), "https://example.com/réserver?q=un%20deux#offre");
  assert.equal(getBoosterContentLinkUrl("http://example.test"), "http://example.test");
  for (const invalid of ["javascript:alert(1)", "data:text/html,test", "mailto:contact@example.com", "ftp://example.com", "//example.com", "https://", "https://example.com/ espace", '<a href="https://example.com">Offre</a>']) {
    assert.equal(getBoosterContentLinkUrl(invalid), "", invalid);
    assert.equal(buildBoosterContentLinkInsertion("Mon texte", { start: 0, end: 0 }, invalid), null);
  }
});
