import assert from "node:assert/strict";
import test from "node:test";
import { readFile } from "node:fs/promises";
import { APPLIED_PAYLOAD_SHA256, FORWARD_MIGRATIONS_URL, assertForwardMigrationDeclaration, assertReviewedGitAttributes, digest } from "../../scripts/sql-baseline/history.mjs";

const forward = JSON.parse(await readFile(FORWARD_MIGRATIONS_URL, "utf8"));
const names = forward.files.map(pin => pin.name);
const historicalAttributes = Buffer.from("# An immutable historical rule\nold.sql -text\n");
const historicalSha256 = digest(historicalAttributes);
const extendedAttributes = Buffer.concat([historicalAttributes, Buffer.from(forward.gitAttributesAppend.join("\n") + "\n")]);

test("the only declared forward payload is the separately reviewed 24-hour restoration", async () => {
  assert.equal(forward.baselineAppliedPayloadSha256, APPLIED_PAYLOAD_SHA256);
  assert.equal(forward.files.length, 1);
  assert.match(names[0], /^\d{14}_restore_password_link_preflight_twenty_four_hours[.]sql$/);
  assert.equal(forward.files[0].sha256, "cef9f745aaac0310df894fc389e0dc8b5e58d30a5ae92b113f5f958a50e137e5");
  assertForwardMigrationDeclaration(forward, names);
  assert.equal(digest(await readFile(new URL("../../supabase/migrations/" + names[0], import.meta.url))), forward.files[0].sha256);
});

test("missing, additional and historical forward payloads cannot bypass the history gate", () => {
  assert.throws(() => assertForwardMigrationDeclaration(forward, []), /exact separate review/);
  assert.throws(() => assertForwardMigrationDeclaration(forward, [...names, "20261207000000_unreviewed.sql"]), /exact separate review/);
  const historical = structuredClone(forward);
  historical.files[0].name = "20261201000000_rewrite_history.sql";
  assert.throws(() => assertForwardMigrationDeclaration(historical, [historical.files[0].name]), /cannot alter historical/);
  const duplicate = structuredClone(forward);
  duplicate.files.push(duplicate.files[0]);
  assert.throws(() => assertForwardMigrationDeclaration(duplicate, names), /Duplicate/);
});

test("the exact attributes extension works before and after commit and on Windows checkouts", () => {
  assertReviewedGitAttributes(historicalAttributes, historicalSha256, forward, { allowHistorical: true });
  assertReviewedGitAttributes(extendedAttributes, historicalSha256, forward);
  assertReviewedGitAttributes(Buffer.from(extendedAttributes.toString().replaceAll("\n", "\r\n")), historicalSha256, forward);
  assert.throws(() => assertReviewedGitAttributes(historicalAttributes, historicalSha256, forward), /exact reviewed/);
});

test("historical attributes edits and unrelated new rules remain rejected", () => {
  const alteredPrefix = Buffer.from(extendedAttributes.toString().replace("old.sql -text", "old.sql text"));
  assert.throws(() => assertReviewedGitAttributes(alteredPrefix, historicalSha256, forward), /Historical Git attributes changed/);
  assert.throws(() => assertReviewedGitAttributes(Buffer.concat([extendedAttributes, Buffer.from("*.sql text\n")]), historicalSha256, forward), /exact reviewed/);
  const unrelated = structuredClone(forward);
  unrelated.gitAttributesAppend.push("*.sql text");
  const unrelatedBytes = Buffer.concat([historicalAttributes, Buffer.from(unrelated.gitAttributesAppend.join("\n") + "\n")]);
  assert.throws(() => assertReviewedGitAttributes(unrelatedBytes, historicalSha256, unrelated), /only pin the declared/);
});
