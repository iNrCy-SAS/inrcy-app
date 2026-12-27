import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import ts from "typescript";

const read = (file: string) => readFileSync(new URL(`../../${file}`, import.meta.url), "utf8");
function functionFromSource(file: string, name: string, scope: Record<string, unknown> = {}) {
  const source = ts.createSourceFile(file, read(file), ts.ScriptTarget.ES2022, true, ts.ScriptKind.TSX);
  let declaration: ts.FunctionDeclaration | undefined;
  function visit(node: ts.Node) {
    if (ts.isFunctionDeclaration(node) && node.name?.text === name) declaration = node;
    else ts.forEachChild(node, visit);
  }
  visit(source);
  assert.ok(declaration, name);
  const code = ts.transpileModule(`const value = (${declaration.getText(source)});`, {
    compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS },
  }).outputText;
  return new Function(...Object.keys(scope), `${code}\nreturn value;`)(...Object.values(scope));
}

test("admin prices preserve zero, qualify verified HT or TTC, and leave an unknown tax basis unlabelled", () => {
  const subscriberFile = "app/dashboard/admin/subscribers/AdminSubscribersClient.tsx";
  const formatCurrency = functionFromSource(subscriberFile, "formatCurrency");
  const format = functionFromSource(subscriberFile, "formatMonthlyAmount", { formatCurrency });
  assert.equal(format(57.5, "exclusive"), "57,50 € HT / mois");
  assert.equal(format(69, "inclusive"), "69 € TTC / mois");
  assert.equal(format(0, "exclusive"), "0 € HT / mois");
  assert.equal(format(null, "exclusive"), "—");
  assert.doesNotMatch(format(69, null), /HT|TTC/);
  const userFormat = functionFromSource("app/dashboard/admin/users/AdminUsersClient.tsx", "subscriptionMonthlyPrice");
  assert.equal(userFormat({ monthly_price_eur: 0, monthly_price_tax_behavior: "exclusive" }), "0 € HT / mois");
  assert.equal(userFormat({ monthly_price_eur: 57.5, monthly_price_tax_behavior: "exclusive" }), "57,5 € HT / mois");
  assert.equal(userFormat({ monthly_price_eur: 69, monthly_price_tax_behavior: "inclusive" }), "69 € TTC / mois");
  assert.equal(userFormat({ monthly_price_eur: null }), "Montant non renseigné");
  assert.doesNotMatch(userFormat({ monthly_price_eur: 69 }), /HT|TTC/);
});

test("billing recipients prefer the admin, profile contact and subscription contact in order", async () => {
  const file = "app/api/cron/billing/route.ts";
  const recipient = functionFromSource(file, "billingRecipient");
  const profile = { user_id: "one", admin_email: " admin@example.test ", contact_email: " contact@example.test " };
  assert.equal(recipient(profile, "backup@example.test"), "admin@example.test");
  assert.equal(recipient({ ...profile, admin_email: " " }, "backup@example.test"), "contact@example.test");
  assert.equal(recipient(undefined, " backup@example.test "), "backup@example.test");
  assert.equal(recipient(undefined, " "), null);

  const load = functionFromSource(file, "loadProfileEmails", {
    supabaseAdmin: { from: () => ({ select: () => ({ in: (_column: string, ids: string[]) => {
      assert.deepEqual(ids, ["one"]);
      return { data: [profile], error: null };
    } }) }) },
  });
  assert.equal((await load([])).emails.size, 0);
  assert.equal((await load(["one", "one"])).emails.get("one"), profile);
  const unavailable = functionFromSource(file, "loadProfileEmails", {
    supabaseAdmin: { from: () => ({ select: () => ({ in: () => ({ data: null, error: "unavailable" }) }) }) },
  });
  const failed = await unavailable(["one"]);
  assert.equal(failed.error, "unavailable");
  assert.equal(recipient(failed.emails.get("one"), "backup@example.test"), "backup@example.test");
});

test("annual reminders use the exact HT charge, including a free contract, without multiplying rounded monthly terms", () => {
  const label = functionFromSource("app/api/cron/billing/route.ts", "annualRenewalAmountLabel");
  const row = { monthly_price_eur: 107.83, monthly_price_tax_behavior: "exclusive", billing_charge_net_eur: 1294 };
  assert.equal(label(row), "1 294 € HT");
  assert.equal(label({ ...row, billing_charge_net_eur: 0 }), "0 € HT");
  for (const charge of [null, undefined, -1, Infinity, NaN]) assert.equal(label({ ...row, billing_charge_net_eur: charge }), null);
  for (const basis of [null, "inclusive"]) assert.equal(label({ ...row, monthly_price_tax_behavior: basis }), null);
});

test("annual reminder email never invents a charge when the exact amount is unavailable", () => {
  const exports = {} as { buildAnnualRenewalReminderEmail(input: Record<string, unknown>): { html: string; text: string } };
  const code = ts.transpileModule(read("lib/txTemplates.ts"), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText;
  new Function("exports", "require", code)(exports, (id: string) => {
    if (id === "server-only") return {};
    assert.equal(id, "@/lib/txEmailAssets");
    return { INRCY_EMAIL_LOGO_CID: "logo", INRCY_SIGNATURE_CID: "signature" };
  });
  const input = { renewalDateFr: "15/01/2027", ctaUrl: "https://app.example.test/dashboard", daysBeforeRenewal: 7 };
  for (const amountLabel of [undefined, null]) {
    const output = exports.buildAnnualRenewalReminderEmail({ ...input, amountLabel });
    assert.match(output.text, /15\/01\/2027/);
    assert.match(output.text, /Retrouvez le montant de votre contrat/);
    assert.doesNotMatch(output.html + output.text, /690|1294|null|undefined|€|Montant du renouvellement/);
  }
  const verified = exports.buildAnnualRenewalReminderEmail({ ...input, amountLabel: "1 294 € HT" });
  assert.match(verified.html, /1 294 € HT/);
  assert.match(verified.text, /1 294 € HT/);
  assert.doesNotMatch(verified.text, /TTC/);
});
