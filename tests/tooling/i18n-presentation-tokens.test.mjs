import assert from "node:assert/strict";
import test from "node:test";
import ts from "typescript";
import { isPresentationToken, nativeErrorSources } from "../../scripts/i18n/presentation-tokens.mjs";

const parse = text => ts.createSourceFile("fixture.tsx", text, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);

function excluded(text) {
  const result = [];
  function visit(node) {
    if (ts.isStringLiteralLike(node) || ts.isJsxText(node)) {
      const kind = ts.isJsxText(node) ? "jsx-text" : "helper-literal";
      result.push(isPresentationToken({ node, message: node.text.trim(), kind }));
    }
    ts.forEachChild(node, visit);
  }
  visit(parse(text));
  return result;
}

test("exact brand names are invariant, but sentences, alerts and attributes remain auditable", () => {
  assert.deepEqual(excluded('<a title="Ouvrir Threads">Threads</a>'), [false, true]);
  assert.deepEqual(excluded('<p>Reconnecter Threads</p>'), [false]);
  assert.deepEqual(excluded('toast("Impossible de publier sur Dailymotion")'), [false]);
  assert.deepEqual(excluded('<button>Agent indisponible</button>'), [false]);
});

test("lookup identifiers and commands stay distinct from visible copy", () => {
  assert.deepEqual(excluded('t("agenda.today", { title: "Agenda du jour" })'), [true, false]);
  assert.deepEqual(excluded('bubble("Ouvrir le menu")'), [false]);
  assert.deepEqual(excluded('if (state === "pending") alert("En attente")'), [true, false]);
  assert.deepEqual(excluded('document.execCommand("insertText", false, "Votre texte")'), [true, false]);
  assert.deepEqual(excluded('lookup[key || "Compte introuvable"]'), [false]);
  assert.deepEqual(excluded('switch (id) { case "Site web": return t("website"); case "Titre": return "Nom"; }'),
    [true, true, false, false]);
});

test("localized error sources require the same nonempty key across every requested language", () => {
  const source = parse(`const LOCALIZED_ERROR_COPY = {
    fr: { valid: "Indisponible", missing: "Non publié", blank: "Impossible" },
    en: { valid: "Unavailable", other: "Not published", blank: "   " }
  };`);
  assert.deepEqual([...nativeErrorSources(source, ["fr", "en"])], ["Indisponible"]);
  assert.equal(nativeErrorSources(source, ["fr", "en", "de"]).size, 0);
  assert.equal(nativeErrorSources(source, ["en"]).size, 0);
  assert.equal(nativeErrorSources(parse("const messages = {}"), ["fr"]).size, 0);
});
