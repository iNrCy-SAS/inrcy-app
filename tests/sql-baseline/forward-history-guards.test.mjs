import assert from "node:assert/strict";
import test from "node:test";
import { readFile } from "node:fs/promises";
import { APPLIED_PAYLOAD_SHA256, FORWARD_MIGRATIONS_URL, assertForwardMigrationDeclaration, assertReviewedGitAttributes, digest } from "../../scripts/sql-baseline/history.mjs";

const forward = JSON.parse(await readFile(FORWARD_MIGRATIONS_URL, "utf8"));
const names = forward.files.map(pin => pin.name);
const historicalAttributes = Buffer.from("# An immutable historical rule\nold.sql -text\n");
const historicalSha256 = digest(historicalAttributes);
const extendedAttributes = Buffer.concat([historicalAttributes, Buffer.from(forward.gitAttributesAppend.join("\n") + "\n")]);

test("every reviewed forward SQL payload retains its exact declared name and fingerprint", async () => {
  assert.equal(forward.baselineAppliedPayloadSha256, APPLIED_PAYLOAD_SHA256);
  assert.deepEqual(forward.files, [
    { name: "20261206183112_restore_password_link_preflight_twenty_four_hours.sql", sha256: "cef9f745aaac0310df894fc389e0dc8b5e58d30a5ae92b113f5f958a50e137e5" },
    { name: "20261209111951_heygen_private_preparation_cleanup.sql", sha256: "6f3cdbb0f8d321709687cbb03145add9fb8867893c0d6cb643ad52679d119358" },
    { name: "20261209132403_ai_media_credit_rollover_cap_override.sql", sha256: "2564790374db61951bc16b8db5fcac4f8748191ef8c9170ffd3fbb997db0632e" },
    { name: "20261209185947_site_admin_pilot_schema.sql", sha256: "66595e48f3c185dabe8bf25b80f4232516ad6b733c42710dd8b8487937d2594a" },
    { name: "20261209224544_site_admin_single_pool_run.sql", sha256: "e7f9bb19294f9c7500636ea1714f01cf93c8f9e134bc7509ac80978f1c2b6264" },
    { name: "20261209230358_site_admin_two_host_queue.sql", sha256: "c92242d29a176fee38575ecb2bc01d534d71bfa7f54905019798e8a581834a6e" },
    { name: "20261209232616_site_admin_global_memory_margin.sql", sha256: "a6e3680fb0ab06df9f4bfe27a156cc7723678d0f0cee5ea6a344a419a8b0517e" },
    { name: "20261209233702_site_admin_adaptive_queue_recovery.sql", sha256: "b092233f15610e95327da5e6f0385a15b3d79b24fa1c6cfd1a9a1aa2db93924d" },
    { name: "20261210003538_site_admin_implicit_ssl_attach.sql", sha256: "47a777a4782ad5f2c8f830eb3184c3374414573826471cc18442e94777e35bd9" },
    { name: "20261210013649_site_admin_domain_ssl_context.sql", sha256: "206770868e933d1baa328849864b1652390dbaf03722c488982e6ddfd1cf6345" },
    { name: "20261210022908_site_admin_durable_admission_gate.sql", sha256: "eae7cabe0508fcbc35b479700246f0c21f5b32a2e9f160ac1e521a777ee4d753" },
    { name: "20261210025402_site_admin_gateway_read_json_null.sql", sha256: "cd45a797a6885061f6636c2a9e30439f849f944e984ef090a65997ba2f31e277" },
    { name: "20261210093724_site_admin_gateway_refresh_json_null.sql", sha256: "f98587b79f57c017c24fbef3da04d5e2a7bd6dfa18c89817187e4a2305c3c748" },
    { name: "20261210130020_site_admin_technical_tls_refresh_ahead.sql", sha256: "33e83fc896a6ccec4f5e2c22745ec6543421b0fc11240833ce2346591f037536" },
    { name: "20261211113730_site_admin_static_site_publications.sql", sha256: "cfb8b0b15aa0d0cec2f123522e1137002f7df3d4ef5b00282a11dba7115dbacf" },
    { name: "20261211114003_site_admin_static_domains.sql", sha256: "718bd2f4c8cbd97f1a29b1c05a2da846eabf513604dfc806653ae45a884ea356" },
    { name: "20261211124711_site_admin_included_domain_registration.sql", sha256: "0d5077be047937136cea3c6ef49d57be5706d5abc74e57c236628e43418ff449" },
    { name: "20261211165900_site_admin_static_pages_eight.sql", sha256: "556ab182384648e6191ae20cc87f7d435101a8e4d7192e9246193e6fa5e967a7" },
    { name: "20261211173739_site_admin_generation_pipeline_checkpoints.sql", sha256: "50d4802a7a75aa8f9a72111ed1e8a070310bc872c0ce358de15537279cfbaad0" },
    { name: "20261211232702_site_admin_generation_art_models.sql", sha256: "02bbe64337d50cb0d7887a5780b461784a57ce7ea34bfb2f15b3e9ee8681fe84" },
    { name: "20261212132531_site_premium_wordpress.sql", sha256: "a5ca268e8a6f750c8461e0ad6ef2ca94645b7e26063fbe54ba96e570f209e27c" },
    { name: "20261212134500_site_page_subscription_options.sql", sha256: "4a12ec3a7ba52c86828c457ee2f647b5d218164e235d81460a8ada8f9ba90599" },
    { name: "20261212163000_site_admin_account_base.sql", sha256: "a99997e696d0abd5a467107fb1023d87f962e6010c08e03da75878d2ac9159e2" },
    { name: "20261212165000_site_professional_creation.sql", sha256: "743312433b5fc6401ca69583b548c58bf51c571db1770747c654ea77921866f5" },
    { name: "20261212170000_site_professional_static_publications.sql", sha256: "fbea2c0e6ef0dec309070fe33c6d0d581e98b67a37f26f171b75554b92dbbd77" },
    { name: "20261212170001_site_generation_redesign_pipeline.sql", sha256: "ce620932f39582d44d46c2b4f9af42099dd3b75420529b8afca0843b677ca99c" },
    { name: "20261212170002_site_generation_extension_checkpoint.sql", sha256: "fe5a1ffd8dbd5318fc9897f84594660a170feb7139a63457609aef78eb916da8" },
    { name: "20261212170003_site_generation_progress.sql", sha256: "e86458db81318804e97d5fca446d7ec225528588f2abcce89592249c4eba542e" },
    { name: "20261212190000_site_editorial_page_checkpoints.sql", sha256: "9bb863a5ed6806f5da55062c6f1fd6e8b4612fa8d8e38592032eca6f93f4cf29" },
    { name: "20261212193419_site_workspace_path.sql", sha256: "f5057d5c47fea69fd040ad80191be7558068e71c0e6a05c25b7699730b4234db" },
    { name: "20261212202830_site_generation_window.sql", sha256: "09380e0310d4e86d708968fef335a0532658a639779a964519eb757ff03c553c" },
    { name: "20261212204016_site_workspace_photo_jobs.sql", sha256: "054e7676159327d16d33c5a5d91015175a1a65db5b27098924b639090c243ebb" },
    { name: "20261212211042_site_verified_admin_unlimited.sql", sha256: "5f605e00cc901c08de925ba976c0cab5ace72c870df3779228c0273af15e2a84" },
    { name: "20261212222400_site_concise_editorial_contract.sql", sha256: "b08d1d755674b3dfa3c30b6c631986527674691713e5b4d77e83c0444615ef2a" },
    { name: "20261212231537_site_light_editorial_contract.sql", sha256: "c2ab62c4f224963bade1654ac0b2a60543416a26028dac4c7f8e753c1509a238" },
    { name: "20261213103000_site_brief_editorial_contract.sql", sha256: "205e91453f765f5dd7724cf4a938e65c289070d8aa689a630c8a3c048dbc97ba" },
    { name: "20261213232850_premium_social_channels.sql", sha256: "28428a7ee1480cb3cc23c748099a29e31fdea7be3df54a8a14f9c56dbf6333ec" },
    { name: "20261214010002_snapchat_oauth.sql", sha256: "2dfc77b9f6709c99c1cc398bc63b5e5179811ece23f6ec3d0a7c613ef188b432" },
    { name: "20261214120001_dailymotion_oauth.sql", sha256: "fefecf093708568ad4fc724488de640b02624a71fc013ed61e9981035677d1af" },
    { name: "20261214224204_site_domain_next_invoice.sql", sha256: "dfc5011e1a9d207e10ed695d919619556b06dcb45073eb75d8f40a688767c624" },
    { name: "20261215012000_site_studio_wallet.sql", sha256: "d0047b2c1dc4ea3d97228f05fde5d124012d90c5851c3b38f6c65125044a3655" },
    { name: "20261215012100_site_studio_admission.sql", sha256: "de8e8e67e11e715e9e9b9f853c09fcbaa91d55dc31004fcbe425f19f9ac7cb38" },
    { name: "20261215121510_site_premium_domain_launches.sql", sha256: "946c68f67094167bd91cf82faaf9760de084a8ff7ef1374354ce644388d8b99a" },
    { name: "20261215121541_site_pro_domain_publications.sql", sha256: "d512be676d41f5ced2fb3ba5b7fb217b929408160f188a49173641b6ce3c6a33" },
    { name: "20261215121556_site_premium_domain_orders.sql", sha256: "bdd88bc7b3040584c88f0d2a0e7445f3004a54cde982539bd84941787350b3a8" },
    { name: "20261215121607_site_premium_domain_ssl_scope.sql", sha256: "853e460dac597362fcb74ad354ff25e7656a51f900a52f851d6ef9a64af9a1a4" },
    { name: "20261215123532_standard_account_offers_credit_allowance_override.sql", sha256: "5593941bb11f60c2aed1714b7a30dbf1db7bd92e58f58d56d783846e86b46d09" },
    { name: "20261215133253_accounting_access_grants.sql", sha256: "1900b3f6d48c3061c6720ce656acc5059719765e238777259f5b105229744a29" },
    { name: "20261215133431_commercial_documents_require_grant.sql", sha256: "7a4074d06aff266604914980a0c9812a5d9e6508193858008e342462865e540f" },
    { name: "20261215135805_subscription_verified_net_charge.sql", sha256: "5fb0a2db8b9b0b1251117dc739ef0a8d2f595a2bebf8c533f53df3ede7545a3c" },
    { name: "20261215151609_retire_founder_subscription_plan.sql", sha256: "da852f8906f074f3cd9e496ebf30ab8e6bb4240bf08703aa3115bb4b29df120a" },
    { name: "20261217121500_inr_agent_daily_option.sql", sha256: "a8f902b12747bfedac984471df3fae216f09f091abdb426316a3199dbcd373f4" },
    { name: "20261218095723_bluesky_all_plans.sql", sha256: "be48c7448c9a730f6a2f9079fb4b196d0724c3fd561932b18ffffd21145e2403" },
    { name: "20261220195500_site_web_credit_pricing.sql", sha256: "592a46ca64b778281ee5c88a01b95425ae118bf08185f0ec663fcdbd5c15e063" },
    { name: "20261220205416_retain_admin_pilot_https_receipt_on_site_retirement.sql", sha256: "7a343ef01dc9ac2876ed55c39a2d6be97cb8e62b7254c9f908f1f2610b491f95" },
    { name: "20261220210207_site_generated_deletion.sql", sha256: "edeff91ecebd39d37b03c9bf392bdbdbac7ea7a44f3369acad7e9fab7c83e353" },
    { name: "20261221204503_site_domain_order_notices.sql", sha256: "299bfc33baca504bd3711737489987dd3550599783f3ada26e6c7c225eded306" },
    { name: "20261222194253_epidemic_music.sql", sha256: "357cdb98bd728531a0461a18ef1beb3bcbe57be36e1a5536453e40a51c314172" },
    { name: "20261223153000_new_account_trial_fourteen_days.sql", sha256: "6aaaf13440d7fae1e5be0aaa203d820b9f5092353f195a647da6dfac1a72fe1d" },
    { name: "20261228130537_business_dna_schedule_invoker_facade.sql", sha256: "61799617c4c6f9973c72f78e9799420004b48643f493327cfe24690ffe2a6146" },
    { name: "20261229132128_meta_professional_qualified.sql", sha256: "8ecc528a57ae3bcb999591d8aaab47061b299b6bdd73ab834fcf3235a258bb91" },
  ]);
  assertForwardMigrationDeclaration(forward, names);
  for (const pin of forward.files) {
    assert.equal(digest(await readFile(new URL("../../supabase/migrations/" + pin.name, import.meta.url))), pin.sha256);
  }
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

test("the release rules cannot be widened or dropped even if the manifest matches the modified checkout", () => {
  for (const [from, to] of [
    ["ops/sites-static-host/private/*.php text eol=lf", "ops/**/*.php text eol=lf"],
    ["lib/sites/siteStaticRendererV1.ts text eol=lf", "lib/sites/*.ts text eol=lf"],
    ["lib/sites/siteStaticStylesV1.ts text eol=lf", null],
    ["supabase/migrations/20261220210207_site_generated_deletion.sql text eol=lf", null],
    ["supabase/migrations/20261221204503_site_domain_order_notices.sql text eol=lf", null],
    ["supabase/migrations/20261222194253_epidemic_music.sql text eol=lf", null],
  ]) {
    const changed = structuredClone(forward);
    const index = changed.gitAttributesAppend.indexOf(from);
    assert.ok(index >= 0);
    changed.gitAttributesAppend.splice(index, 1, ...(to === null ? [] : [to]));
    const bytes = Buffer.concat([historicalAttributes, Buffer.from(changed.gitAttributesAppend.join("\n") + "\n")]);
    assert.throws(() => assertReviewedGitAttributes(bytes, historicalSha256, changed), /only pin the declared/);
  }
});
