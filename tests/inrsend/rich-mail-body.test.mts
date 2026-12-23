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
  const loaded = { exports: {} };
  modules.set(file, loaded.exports);
  const source = readFileSync(new URL(`../../lib/${file}.ts`, import.meta.url), "utf8");
  const code = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText;
  new Function("require", "module", "exports", code)(load, loaded, loaded.exports);
  return loaded.exports;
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

test("clipboard layout survives both campaign preparations, including markers, links and spacing", () => {
  const body = 'Bonjour,<br><br><strong>🎵 Nos nouveautés</strong><br><br>• Écouter<br>• Publier' +
    '<br><br>1. Créer<br>2. Tester<br><br><a href="https://app.inrcy.com/dashboard/sites">Ouvrir mon site</a>';
  const expected = "Bonjour,\n\n🎵 Nos nouveautés\n\n• Écouter\n• Publier\n\n1. Créer\n2. Tester\n\nOuvrir mon site";
  const html = body + "<br><br>Cordialement,<br>L’équipe iNrCy";
  const first = prepareRichMailBody(richMailHtmlToText(html), html);
  const delivered = prepareRichMailBody(first.text, first.html);
  assert.equal(delivered.text, expected);
  assert.equal(richMailHtmlToText(delivered.html), expected);
  assert.deepEqual(hrefs(delivered.html), ["https://app.inrcy.com/dashboard/sites"]);
  assert.match(delivered.html, /<strong>🎵 Nos nouveautés<\/strong>/);
});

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

test("final call-to-action links survive cleanup with or without a following signature", () => {
  const url = "https://app.inrcy.com/dashboard";
  for (const label of [
    "Prendre rendez-vous", "Contactez-nous", "Connectez-vous à iNrCy", "Inscrivez-vous",
    "24 h pour réserver", "📍 Retrouvez-nous au salon", "📞 Appelez-nous pour réserver", "✉️ Écrivez-nous",
    "Découvrez nos offres sur {{site_url}}", "Réservez votre créneau, {{prenom}}", "📞 Réserver : {{telephone}}",
    "Site : découvrez notre nouvelle offre", "Email : demandez votre devis",
    "Adresse : découvrez le plan", "Tél : appelez-nous pour réserver",
    "L’équipe vous répond sous 24 h", "L’équipe vous attend en boutique",
  ]) {
    const body = "Nos actualités\n" + label;
    const markup = '<div>Nos actualités</div><div><a href="' + url + '">' + label + "</a></div>";
    for (const signature of ["", "\nCordialement,\nL’équipe iNrCy"]) {
      const result = prepareRichMailBody(body + signature, markup + signature.replaceAll("\n", "<br>"));
      assert.equal(result.text, body);
      assert.equal(richMailHtmlToText(result.html), body);
      assert.deepEqual(hrefs(result.html), [url]);
    }
  }
});

test("a dash in a closing sentence or title never proves it is a signature", () => {
  const url = "https://app.inrcy.com/avis?client=1&nouveau=oui";
  for (const label of [
    "Prendre rendez-vous – découvrez nos créneaux", "Notre offre - valable toute la semaine",
    "Découvrez nos offres — contactez-nous", "Offre Exclusive — Réservez Maintenant", "Notre Offre - Un Cadeau",
    "L’équipe revient au salon - venez nous voir",
    "Contactez-nous - 06 01 02 03 04", "Réserver — +33 (0)6 01 02 03 04",
  ]) {
    const body = "Bonjour,\n\n" + label;
    const markup = '<p>Bonjour,</p><br><span style="font-family:Georgia;font-size:22px"><a href="' +
      url.replace("&", "&amp;") + '"><strong>' + label + "</strong></a></span>";
    for (const suffix of ["", "\nCordialement,", "\nCordialement,\nCamille Dupont — Maison Lumière", "\n\nTél : 06 01 02 03 04"]) {
      const result = prepareRichMailBody(body + suffix, markup + suffix.replaceAll("\n", "<br>"));
      assert.equal(result.text, body);
      assert.equal(richMailHtmlToText(result.html), body);
      assert.deepEqual(hrefs(result.html), [url]);
      assert.ok(result.html.includes("<strong>" + label + "</strong>"));
      assert.match(result.html, /font-family:Georgia;font-size:22px/);
    }
  }
});

test("a call to action after a sign-off still keeps its text, link and formatting", () => {
  for (const [signoff, label] of [
    ["Cordialement,", "Réservez — nos dernières places"],
    ["À bientôt,", "Contactez-nous - 06 01 02 03 04"],
    ["Merci,", "Réservez — Nos Dernières Places"],
    ["Cordialement,", "Dernières Places — découvrez notre offre"],
    ["À bientôt,", "L’équipe vous répond sous 24 h"],
    ["Cordialement,", "Maison - +33 (0)6 01 02 03 04"],
  ]) {
    const body = "Bonjour,\n\n" + signoff + "\n" + label;
    const html = "<p>Bonjour,</p><br>" + signoff + '<br><a href="https://app.inrcy.com/avis">' +
      '<span style="font-family:Georgia;font-size:22px"><strong>' + label + "</strong></span></a>";
    const result = prepareRichMailBody(body, html);
    assert.equal(result.text, body);
    assert.equal(richMailHtmlToText(result.html), body);
    assert.deepEqual(hrefs(result.html), ["https://app.inrcy.com/avis"]);
    assert.ok(result.html.includes("<strong>" + label + "</strong>"));
    assert.match(result.html, /font-family:Georgia;font-size:22px/);
  }
});

test("a structured name with a company or telephone still needs a preceding sign-off", () => {
  for (const name of [
    "Jean-Luc Martin - Maison Lumière", "Camille Dupont — Maison Lumière", "L’équipe Maison Lumière",
    "Camille Dupont — 06 01 02 03 04", "Jean-Luc Martin - +33 (0)6 01 02 03 04",
    "Maison Lumière — 06 01 02 03 04", "Maison Lumière - +33 (0)6 01 02 03 04",
  ]) {
    const standalone = prepareRichMailBody("Bonjour\n" + name, "<div>Bonjour</div><div>" + name + "</div>");
    assert.equal(standalone.text, "Bonjour\n" + name);
    assert.equal(richMailHtmlToText(standalone.html), standalone.text);
    const signed = prepareRichMailBody("Bonjour\nCordialement,\n" + name, "<div>Bonjour</div><div>Cordialement,<br>" + name + "</div>");
    assert.equal(signed.text, "Bonjour");
    assert.equal(richMailHtmlToText(signed.html), "Bonjour");
  }
});

test("actual contact details and template identities are still removed in both formats", () => {
  for (const signature of [
    "{{nom_entreprise}} — {{telephone}}",
    "Tél : 06 01 02 03 04", "Email : contact@example.test", "06.01.02.03.04", "📞 +33 (0)6 01 02 03 04",
    "Site : https://app.inrcy.com/dashboard", "Site : www.example.test", "Adresse : 12 rue des Lilas, 75000 Paris",
    "✉️ contact@example.test", "📍 12 rue des Lilas, 75000 Paris",
    "{{ prenom }} {{nom}} — {{nom_entreprise}}", "{{adresse}}, {{code_postal}} {{ville}}",
    "📞 {{telephone}}", "Tél : {{telephone}}", "Site : {{site_url}}", "L’équipe {{nom_entreprise}}",
  ]) {
    const result = prepareRichMailBody("Bonjour\n" + signature, "<div>Bonjour</div><div>" + signature + "</div>");
    assert.equal(result.text, "Bonjour", signature);
    assert.equal(richMailHtmlToText(result.html), "Bonjour", signature);
  }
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
