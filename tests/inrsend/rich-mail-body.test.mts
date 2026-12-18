import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import test from "node:test";
import { parseFragment, type DefaultTreeAdapterTypes } from "parse5";
import ts from "typescript";

const require = createRequire(import.meta.url);
const modules = new Map<string, Record<string, unknown>>();
function load(name: string): Record<string, unknown> {
  if (!name.startsWith(".")) return require(name);
  const file = name.replace(/^\.\//, "").replace(/\.ts$/, "");
  const cached = modules.get(file);
  if (cached) return cached;
  const module = { exports: {} };
  modules.set(file, module.exports);
  const source = readFileSync(new URL(`../../lib/${file}.ts`, import.meta.url), "utf8");
  const code = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText;
  new Function("require", "module", "exports", code)(load, module, module.exports);
  return module.exports;
}
const { prepareRichMailBody, stripRichMailTemplateSignature } = load("./mailBody") as {
  prepareRichMailBody: (text: string, html: string) => { text: string; html: string };
  stripRichMailTemplateSignature: (html: string) => string;
};
const { richMailHtmlToText } = load("./mailRichText") as { richMailHtmlToText: (html: string) => string };
const { findTemplateSignatureOffset, stripTemplateSignatureBlock } = load("./mailTemplateCleanup") as {
  findTemplateSignatureOffset: (text: string) => number | null;
  stripTemplateSignatureBlock: (text: string) => string;
};

function elements(html: string, tag: string) {
  const found: DefaultTreeAdapterTypes.Element[] = [];
  const visit = (parent: DefaultTreeAdapterTypes.ParentNode) => {
    for (const node of parent.childNodes) if ("tagName" in node) {
      if (node.tagName === tag) found.push(node);
      visit(node);
    }
  };
  visit(parseFragment(html));
  return found;
}
const hrefs = (html: string) => elements(html, "a").map(node => node.attrs.find(attr => attr.name === "href")?.value);

test("campaign signature removal keeps named links, their query strings and chosen fonts", () => {
  const html = '<p>Bonjour,</p><p><span style="font-family:Georgia;font-size:18px"><a href="https://app.inrcy.com/dashboard?action=channels&amp;origin=mail"><strong>Accéder à mon espace iNrCy</strong></a></span></p><p>Cordialement,<br><strong>L’équipe iNrCy</strong></p>';
  const text = "Bonjour,\n\nAccéder à mon espace iNrCy\n\nCordialement,\nL’équipe iNrCy";
  const result = prepareRichMailBody(text, html);
  assert.equal(result.text, "Bonjour,\n\nAccéder à mon espace iNrCy");
  assert.deepEqual(hrefs(result.html), ["https://app.inrcy.com/dashboard?action=channels&origin=mail"]);
  assert.match(result.html, /<strong>Accéder à mon espace iNrCy<\/strong>/);
  assert.match(result.html, /font-family:Georgia/);
  assert.match(result.html, /font-size:18px/);
  assert.doesNotMatch(result.html, /Cordialement|L’équipe/);
});

test("HTML trimming uses decoded text offsets for emoji, entities and nested paragraphs", () => {
  const html = '<div>🦋 Échangez &amp; partagez&nbsp;!</div><div><a href="https://example.test/?q=caf%C3%A9&amp;src=mail">Découvrir notre offre 🧡</a></div><div><br></div><div>À bientôt,<br><span>L’équipe iNrCy</span></div>';
  const result = stripRichMailTemplateSignature(html);
  assert.match(richMailHtmlToText(result), /🦋 Échangez & partagez !/);
  assert.match(richMailHtmlToText(result), /Découvrir notre offre 🧡/);
  assert.deepEqual(hrefs(result), ["https://example.test/?q=caf%C3%A9&src=mail"]);
  assert.doesNotMatch(result, /bientôt|L’équipe/);
});

test("messages with no template signature retain their safe HTML and business contact link", () => {
  const html = '<p><em>Votre projet commence ici.</em></p><p><a href="mailto:contact@entreprise.test?subject=Mon%20projet">Parlons de votre projet</a></p>';
  const result = prepareRichMailBody("Votre projet commence ici.\nParlons de votre projet", html);
  assert.deepEqual(hrefs(result.html), ["mailto:contact@entreprise.test?subject=Mon%20projet"]);
  assert.match(result.html, /<em>Votre projet commence ici\.<\/em>/);
  assert.match(result.html, /Parlons de votre projet/);
});

test("sanitization rejects executable links and styles before preserving a signed message body", () => {
  const html = '<div><a href="&#x6a;avascript:alert(1)" onclick="alert(1)">Texte conservé</a> <span style="font-family:Georgia;font-size:18px;background-image:url(javascript:alert(1));position:fixed">Offre</span><script>alert(1)</script></div><div>Cordialement,<br>L’équipe iNrCy</div>';
  const result = prepareRichMailBody("Texte conservé Offre\n\nCordialement,\nL’équipe iNrCy", html);
  assert.deepEqual(hrefs(result.html), []);
  assert.doesNotMatch(result.html, /javascript|onclick|<script|position|background-image|L’équipe/);
  assert.match(result.html, /Texte conservé/);
  assert.match(result.html, /font-family:Georgia/);
});

test("plain-text drafts keep link fallback while signature offsets handle CRLF and trailing whitespace", () => {
  const text = "Bonjour,\r\n\r\nhttps://app.inrcy.com/dashboard?action=channels \r\n\r\nCordialement,\r\nL’équipe iNrCy\r\n";
  const normalized = text.replace(/\r\n/g, "\n");
  const end = findTemplateSignatureOffset(text);
  assert.notEqual(end, null);
  assert.equal(normalized.slice(0, end!), stripTemplateSignatureBlock(text));
  const result = prepareRichMailBody(text, "");
  assert.equal(result.text, "Bonjour,\n\nhttps://app.inrcy.com/dashboard?action=channels");
  assert.deepEqual(hrefs(result.html), ["https://app.inrcy.com/dashboard?action=channels"]);
  assert.doesNotMatch(result.html, /Cordialement|L’équipe/);
});
