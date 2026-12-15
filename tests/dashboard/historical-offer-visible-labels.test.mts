import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync, readdirSync } from "node:fs";
import { join, resolve } from "node:path";
import ts from "typescript";
import { createHash } from "node:crypto";

const ROOT = resolve(import.meta.dirname, "../..");
const read = (path: string) => readFileSync(resolve(ROOT, path), "utf8");
const reviewed = JSON.parse(read("tests/fixtures/historical-offer-reviewed-contexts.json")) as {
  localeLiterals: Record<string, string>;
  sourceLiterals: Record<string, string[]>;
};
const digest = (value: string) => createHash("sha256").update(value).digest("hex");
function reviewedLocale(path: string, value: string) {
  return reviewed.localeLiterals[path] === digest(value);
}
function reviewedSource(file: string, value: string) {
  return reviewed.sourceLiterals[file]?.includes(digest(value)) ?? false;
}

const FORMER_PUBLIC_LABEL = /(?:\b(?:(?:co[- ]?)?(?:fondateur(?:s)?|fondatrice(?:s)?|founder(?:s)?|founding|fundador(?:a|es|as)?|fondator(?:e|i)|fondatric(?:e|i))|(?:mede)?(?:oprichter|oprichtster|stichter|stichtster)(?:s)?|(?:mit)?gründ(?:er(?:in(?:nen)?)?|ung)[\p{L}-]*)\b|ผู้ก่อตั้ง|創始人|创始人|創辦人|创办人)/iu;

function collectStrings(value: unknown, path = "root"): Array<{ path: string; value: string }> {
  if (typeof value === "string") return [{ path, value }];
  if (Array.isArray(value)) {
    return value.flatMap((item, index) => collectStrings(item, `${path}[${index}]`));
  }
  if (!value || typeof value !== "object") return [];
  return Object.entries(value).flatMap(([key, item]) => collectStrings(item, `${path}.${key}`));
}

function walkSourceFiles(relativeDirectory: string): string[] {
  return readdirSync(resolve(ROOT, relativeDirectory), { withFileTypes: true }).flatMap((entry) => {
    const relativePath = join(relativeDirectory, entry.name);
    if (entry.name === "node_modules" || entry.name === ".next") return [];
    if (entry.isDirectory()) return walkSourceFiles(relativePath);
    return entry.isFile() && /\.(?:ts|tsx)$/.test(entry.name)
      ? [relativePath.replaceAll("\\", "/")]
      : [];
  });
}

function sourceStringLiterals(file: string, source: string) {
  const values: string[] = [];
  const sourceFile = ts.createSourceFile(
    file,
    source,
    ts.ScriptTarget.Latest,
    false,
    file.endsWith("x") ? ts.ScriptKind.TSX : ts.ScriptKind.TS,
  );
  const visit = (node: ts.Node) => {
    if (ts.isStringLiteralLike(node) || ts.isJsxText(node)) {
      values.push(node.text);
    } else if (ts.isTemplateExpression(node)) {
      values.push(node.head.text, ...node.templateSpans.map((span) => span.literal.text));
    }
    ts.forEachChild(node, visit);
  };
  visit(sourceFile);
  return values;
}

const TECHNICAL_PLAN_VALUES = new Set([
  "founder",
  "inrcy founder",
  "inrcy-founder",
  "inrcy_founder",
]);

test("locales exclude the former public offer name including existing tools", () => {
  const violations: string[] = [];
  const seenReviewed: string[] = [];
  const messagesRoot = resolve(ROOT, "messages");
  for (const localeEntry of readdirSync(messagesRoot, { withFileTypes: true })) {
    if (!localeEntry.isDirectory()) continue;
    const localeDirectory = join(messagesRoot, localeEntry.name);
    for (const catalogEntry of readdirSync(localeDirectory, { withFileTypes: true })) {
      if (!catalogEntry.isFile() || !catalogEntry.name.endsWith(".json")) continue;
      const relativePath = `messages/${localeEntry.name}/${catalogEntry.name}`;
      const catalog = JSON.parse(read(relativePath)) as unknown;
      for (const item of collectStrings(catalog)) {
        if (FORMER_PUBLIC_LABEL.test(item.value)) {
          const location = `${relativePath}:${item.path}`;
          if (reviewedLocale(location, item.value)) { seenReviewed.push(location); continue; }
          violations.push(`${relativePath}:${item.path}=${JSON.stringify(item.value)}`);
        }
      }
    }
  }
  assert.deepEqual(violations, []);
  assert.deepEqual(seenReviewed.sort(), Object.keys(reviewed.localeLiterals).sort(), "Reviewed compatibility exceptions must remain exact and present");
});

test("UI and API source only retain reviewed legacy rights and technical compatibility values", () => {
  const violations: string[] = [];
  const seenReviewed: string[] = [];
  for (const file of ["proxy.ts", ...walkSourceFiles("app"), ...walkSourceFiles("lib")]) {
    const source = read(file);
    if (!FORMER_PUBLIC_LABEL.test(source)) continue;
    for (const value of sourceStringLiterals(file, source)) {
      if (!FORMER_PUBLIC_LABEL.test(value)) continue;
      if (TECHNICAL_PLAN_VALUES.has(value.trim().toLowerCase())) continue;
      if (reviewedSource(file, value)) { seenReviewed.push(`${file}:${digest(value)}`); continue; }
      violations.push(`${file}:${JSON.stringify(value)}`);
    }
  }
  assert.deepEqual(violations, []);
  assert.deepEqual(seenReviewed.sort(), Object.entries(reviewed.sourceLiterals).flatMap(([file, values]) => values.map(value => `${file}:${value}`)).sort(),
    "Legacy rights guidance is reviewed by exact literal and file, never by a whole-file exemption");
});

test("reviewed legacy wording never permits a new public Founder offer or edited exception", () => {
  const [location] = Object.keys(reviewed.localeLiterals);
  const value = location.split(":")[1].split(".").slice(1).reduce<unknown>((current, key) => (current as Record<string, unknown>)[key],
    JSON.parse(read(location.split(":")[0]))) as string;
  assert.equal(reviewedLocale(location, value), true);
  assert.equal(reviewedLocale(location, `${value} New Founder subscription`), false);
  assert.equal(reviewedLocale("messages/fr-FR/settings.json:root.newPublicOffer", value), false);
  assert.equal(reviewedSource("app/pricing/page.tsx", "Founder"), false);
  assert.ok(FORMER_PUBLIC_LABEL.test("New Founder subscription"));
});

test("Founder rights remain while legacy subscription plans are removed", () => {
  const edition = read("lib/dashboardEdition.ts");
  const admin = read("app/dashboard/admin/users/AdminUsersClient.tsx");
  const account = read("app/dashboard/settings/_components/AccountContent.tsx");
  const subscription = read("app/dashboard/settings/_components/AbonnementContent.tsx");
  const comparison = read("app/dashboard/settings/_components/SubscriptionComparison.tsx");

  assert.match(edition, /DashboardEdition = "basic" \| "standard" \| "premium" \| "founder"/);
  assert.doesNotMatch(admin, /<option value="Founder">/);
  assert.match(admin, /<option disabled value=\{subscription.plan\}/);
  assert.match(admin, /Standard · avantages conservés/);
  assert.match(read("app/api/admin/users/route.ts"), /const ALLOWED_PLANS = new Set\(\["Trial", "Basic", "Standard", "Premium"\]\)/);
  assert.match(account, /i18nT\("subscription_legacy_standard"\)/);
  assert.doesNotMatch(account, /iNrCy Founder/);
  assert.match(subscription, /type InrcyPlan = "Trial" \| "Standard" \| "Premium" \| "Founder";/);
  assert.match(subscription, /if \(normalized === "Founder"\) return i18nT\("subscription_legacy_standard"\);/);
  assert.doesNotMatch(subscription, />Founder</);
  assert.match(subscription, /i18nT\("subscription_bluesky_premium"\)/);
  assert.doesNotMatch(subscription, /"Starter"|"Accel"|"Speed"/);
  assert.match(subscription, /i18nT\("les_forfaits_premium_et_founder_sont_374bb1ec"\)/);
  assert.match(comparison, /edition === "founder" \? "subscription_founder_tools"/);
  assert.match(comparison, /<SubscriptionDetails title=\{toolsLabel\}>/);
});
