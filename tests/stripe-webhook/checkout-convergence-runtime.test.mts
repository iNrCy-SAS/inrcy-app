import * as sitePagePrices from "../../lib/sitePagePrices.ts";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import ts from "typescript";
import * as offers from "../../lib/subscriptionOffers.ts";
import * as payload from "../../lib/stripeWebhookPayload.ts";
import * as reconciliation from "../../lib/stripeWebhookReconciliation.ts";
import * as subscriberTerms from "../../lib/adminSubscriberStripe.ts";
import * as subscriptionDates from "../../lib/stripeSubscription.ts";
import { isCheckoutReturnSynchronized } from "../../lib/subscriptionCheckoutReturn.ts";

type Row = Record<string, unknown>;
type Plan = "Standard" | "Premium";
type Cycle = "monthly" | "yearly";
const compiled = new Map<string, string>();
function load<T>(path: string, modules: Record<string, unknown>): T {
  modules["@/lib/accountBillingSubscriptionServer"] ??= { getApprovedAccountSubscriptionByStripeId: async () => null };
  if (!compiled.has(path)) compiled.set(path, ts.transpileModule(readFileSync(new URL(`../../${path}`, import.meta.url), "utf8"), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText);
  const runtime = { exports: {} as T };
  new Function("module", "exports", "require", "console", compiled.get(path)!)(runtime, runtime.exports, (name: string) => {
    assert.ok(Object.hasOwn(modules, name), `Unexpected dependency: ${name}`);
    return modules[name];
  }, { info() {}, warn() {}, error() {} });
  return runtime.exports;
}

function fixture(plan: Plan, cycle: Cycle, trial = false, money: boolean | "image" = false, approvedSecondary = false) {
  const priceEnv = Object.fromEntries([
    "STANDARD_58HT_MONTHLY", "STANDARD_58HT_YEARLY", "PREMIUM_108HT_MONTHLY", "PREMIUM_108HT_YEARLY",
  ].map((key) => [`STRIPE_PRICE_${key}_ID`, `price_fixture_${key}`]));
  const catalog = load("lib/billingCatalog.ts", {
    "@/lib/env": { optionalEnv: (name: string) => priceEnv[name] ?? "" }, "@/lib/subscriptionOffers": offers,
  });
  const offer = offers.currentSubscriptionOffer(plan);
  const priceId = `price_fixture_${plan === "Premium" ? "PREMIUM_108HT" : "STANDARD_58HT"}_${cycle.toUpperCase()}`;
  const trialStart = 1_900_000_000;
  const trialEnd = trialStart + 48 * 3600 + 120;
  const row: Row = {
    user_id: "user_account", app_edition: "standard", plan: trial ? "Trial" : "Standard",
    status: trial ? "trialing" : "active", billing_cycle: cycle, scheduled_plan: plan,
    stripe_customer_id: "cus_account", stripe_subscription_id: null, monthly_price_eur: 0,
    trial_end_at: trial ? new Date((trialStart + 3600) * 1000).toISOString() : null,
  };
  const live: Row = {
    id: "sub_verified", customer: "cus_account", status: trial ? "trialing" : "active",
    metadata: { user_id: "user_account", billing_cycle: cycle, plan },
    ...(trial ? { trial_start: trialStart, trial_end: trialEnd } : {}),
    items: { data: [{ quantity: 1, current_period_end: trial ? trialEnd : trialStart + 30 * 86400,
      price: { id: priceId, unit_amount: (cycle === "yearly" ? offer.yearlyPriceEur : offer.monthlyPriceEur) * 100,
        currency: "eur", tax_behavior: "exclusive", recurring: { interval: cycle === "yearly" ? "year" : "month", interval_count: 1 } },
    }] },
  };
  const events = new Map<string, Row>();
  const writes: Row[] = [];
  const moneyCalls: Row[] = [];
  const approvedSyncs: unknown[] = [];
  const dailyOptionCalls: unknown[] = [],dailyOptionFailure={enabled:false};
  const moneyFailure = { enabled: false };
  const cyclicomFailure = { enabled: false };
  const cyclicomCalls: Array<{ id: string; type: string }> = [];
  const moneyCall = async (operation: string, id: string, event: string, domain = "video") => {
    const matches = money === "image" ? domain === "image" : money === true && domain === "video";
    if (!matches && operation === "checkout") throw new Error("Checkout must use its verified credit domain");
    moneyCalls.push({ operation, id, event, domain });
    if (matches && moneyFailure.enabled) throw new Error("Synthetic financial retry");
    return matches;
  };
  const from = (table: string) => {
    let operation = "select";
    let patch: Row = {};
    const filters: Array<[string, unknown]> = [];
    const execute = (single: boolean) => {
      if (operation === "insert") {
        const id = String(patch.event_id);
        if (events.has(id)) return { data: null, error: { code: "23505" } };
        events.set(id, { ...patch });
        return { data: null, error: null };
      }
      const candidates = table === "subscriptions" ? [row] : table === "stripe_webhook_events" ? [...events.values()] : [];
      const matched = candidates.filter((record) => filters.every(([key, value]) => (record[key] ?? null) === value));
      if (operation === "update") for (const record of matched) {
        Object.assign(record, patch);
        if (table === "subscriptions") {
          // Mirror the database's authoritative Trial -> Standard trigger.
          if (record.plan === "Trial") record.app_edition = "standard";
          writes.push({ ...patch });
        }
      }
      return { data: single ? matched[0] ? { ...matched[0] } : null : matched.map((record) => ({ ...record })), error: null };
    };
    const query = {
      select() { return query; }, limit() { return query; },
      eq(key: string, value: unknown) { filters.push([key, value]); return query; },
      is(key: string, value: unknown) { filters.push([key, value]); return query; },
      ilike(key: string, value: unknown) { filters.push([key, value]); return query; },
      update(value: Row) { operation = "update"; patch = value; return query; },
      insert(value: Row) { operation = "insert"; patch = value; return query; },
      async maybeSingle() { return execute(true); },
      then(resolve: (value: unknown) => unknown) { return Promise.resolve(resolve(execute(false))); },
    };
    return query;
  };
  const route = load<{ POST(req: Request): Promise<Response> }>("app/api/stripe/webhook/route.ts", {
    '@/lib/inrAgentDailyOptionBilling':{reconcileInrAgentDailyOptionStripeEvent:async(event:unknown)=>{
      dailyOptionCalls.push(event);if(dailyOptionFailure.enabled)throw Error('Synthetic daily option retry');return false;
    }},
    "@/lib/accountBillingSubscriptionServer": {
      getApprovedAccountSubscriptionByStripeId: async (id: string) => approvedSecondary && id === "sub_verified"
        ? { account_id: "business_secondary", auth_user_id: "user_account", stripe_subscription_id: id } : null,
      syncApprovedAccountSubscriptionFromStripe: async (sub: unknown) => { approvedSyncs.push(sub); return {}; },
    },
    "next/server": { NextResponse: { json: (body: unknown, init?: ResponseInit) => Response.json(body, init) } },
    "@/lib/apiUserFacingErrors": { jsonUserFacingError: (error: unknown, init: { status: number }) => Response.json({ error: String(error) }, init) },
    "@/lib/supabaseAdmin": { supabaseAdmin: { from } },
    "@/lib/sitePagePrices": sitePagePrices,
    "@/lib/stripeRest": {
      verifyStripeWebhookSignature: (_body: string, sig: string) => { if (sig !== "fixture-verified") throw new Error("Invalid signature"); },
      stripeGet: async (path: string) => {
        if (path === "/subscriptions/sub_verified") return structuredClone(live);
        if (path === "/customers/cus_account") return { id: "cus_account", metadata: { user_id: "user_account" } };
        throw new Error(`Unexpected Stripe read: ${path}`);
      },
    },
    "@/lib/billingCatalog": catalog,
    "@/lib/adminSubscriberStripe": subscriberTerms,
    "@/lib/stripeSubscription": subscriptionDates,
    "@/lib/stripeWebhookPayload": payload,
    "@/lib/stripeWebhookReconciliation": reconciliation,
    "@/lib/cyclicom/stripe": {
      handleCyclicomStripeEvent: async (event: { id: string; type: string; data: { object: Row } }) => {
        if ((event.data.object?.metadata as Row | undefined)?.kind !== "cyclicom_fixture") return false;
        cyclicomCalls.push({ id: event.id, type: event.type });
        if (cyclicomFailure.enabled) throw new Error("Synthetic Cyclicom Stripe retry");
        return true;
      },
    },
    "@/lib/boutique/videoCreditPayments": {
      VIDEO_CREDIT_PAYMENT_KIND: "inrcy_video_credits_v1",
      fulfillVideoCreditCheckout: async (id: string,event: string) => moneyCall("checkout",id,event),
      reconcileVideoCreditRefund: async (id: string,event: string) => moneyCall("refund",id,event),
      reconcileVideoCreditDispute: async (id: string,event: string) => moneyCall("dispute",id,event),
    },
    "@/lib/boutique/imageCreditPayments": {
      IMAGE_CREDIT_PAYMENT_KIND: "inrcy_image_credits_v1",
      fulfillImageCreditCheckout: async (id: string,event: string) => moneyCall("checkout",id,event,"image"),
      reconcileImageCreditRefund: async (id: string,event: string) => moneyCall("refund",id,event,"image"),
      reconcileImageCreditDispute: async (id: string,event: string) => moneyCall("dispute",id,event,"image"),
    },
    "@/lib/subscriptionAdmin": { sendAdminSubscriptionAlertForUser: async () => {} },
    "@/lib/metaConversionOutbox": { enqueueMetaConversionEvent: async () => {} },
  });
  const checkout = {
    mode: "subscription", customer: "cus_account", subscription: "sub_verified", client_reference_id: "user_account",
    metadata: { user_id: "user_account", plan, billing_cycle: cycle },
  };
  const post = (type: string, object: Row, id = `evt_${type}`, signature = "fixture-verified") => route.POST(new Request("https://example.invalid/api/stripe/webhook", {
    method: "POST", headers: { "stripe-signature": signature }, body: JSON.stringify({ id, type, data: { object } }),
  }));
  return { row, writes, live, checkout, post, trialEnd, moneyCalls, moneyFailure, events, approvedSyncs, cyclicomFailure, cyclicomCalls,dailyOptionCalls,dailyOptionFailure };
}

test("a signed Cyclicom Checkout retries before completion and never reaches iNrCy subscription matching", async () => {
  const run = fixture("Standard", "monthly", false, false, true);
  const object = { ...run.checkout, metadata: { ...run.checkout.metadata, kind: "cyclicom_fixture" } };
  const id = "evt_cyclicom_checkout";
  const type = "checkout.session.completed";

  run.cyclicomFailure.enabled = true;
  assert.equal((await run.post(type, object, id)).status, 500);
  assert.equal(run.events.get(id)?.status, "failed");

  run.cyclicomFailure.enabled = false;
  assert.deepEqual(await (await run.post(type, object, id)).json(), { received: true, cyclicom: true });
  assert.equal(run.events.get(id)?.status, "completed");
  assert.deepEqual(await (await run.post(type, object, id)).json(), { received: true, duplicate: true });
  assert.deepEqual(run.cyclicomCalls, [{ id, type }, { id, type }]);
  assert.deepEqual(run.approvedSyncs, []);
  assert.deepEqual(run.writes, []);
});

test("Cyclicom risk handling follows credit reconciliation and remains retryable after a handler error", async () => {
  for (const type of ["charge.refunded", "charge.dispute.created"]) {
    const object = { id: "credit_or_cyclicom", metadata: { kind: "cyclicom_fixture" } };
    const legacy = fixture("Standard", "monthly", false, "image");
    legacy.moneyFailure.enabled = true;
    assert.equal((await legacy.post(type, object)).status, 500);
    assert.equal(legacy.events.get(`evt_${type}`)?.status, "failed");
    legacy.moneyFailure.enabled = false;
    assert.equal((await legacy.post(type, object)).status, 200);
    assert.deepEqual(legacy.moneyCalls.map(call => call.domain), ["video", "image", "video", "image"]);
    assert.deepEqual(legacy.cyclicomCalls, []);

    const cyclicom = fixture("Standard", "monthly");
    cyclicom.cyclicomFailure.enabled = true;
    assert.equal((await cyclicom.post(type, object)).status, 500);
    assert.deepEqual(cyclicom.moneyCalls.map(call => call.domain), ["video", "image"]);
    assert.equal(cyclicom.events.get(`evt_${type}`)?.status, "failed");
    cyclicom.cyclicomFailure.enabled = false;
    assert.equal((await cyclicom.post(type, object)).status, 200);
    assert.equal(cyclicom.events.get(`evt_${type}`)?.status, "completed");
    assert.equal(cyclicom.cyclicomCalls.length, 2);
  }
});

test("an approved secondary contract syncs current Stripe state and durably completes without rebinding its payer", async () => {
  const run = fixture("Standard", "monthly", false, false, true);
  const original = { ...run.row };
  for (const [type, object] of [
    ["customer.subscription.updated", { id: "sub_verified", status: "past_due" }],
    ["invoice.paid", { subscription: "sub_verified", customer: "cus_account" }],
    ["invoice.payment_failed", { subscription: "sub_verified", customer: "cus_account" }],
    ["checkout.session.completed", run.checkout],
  ] as const) {
    const response = await run.post(type, object);
    assert.deepEqual(await response.json(), { received: true, accountSubscription: true });
    assert.equal(run.events.get(`evt_${type}`)?.status, "completed");
    assert.equal((run.approvedSyncs.at(-1) as Row).status, "active");
  }
  assert.equal(run.approvedSyncs.length, 4);
  assert.equal(run.writes.length, 0);
  assert.deepEqual(run.row, original);
  const replay = await run.post("invoice.paid", { subscription: "sub_verified" });
  assert.deepEqual(await replay.json(), { received: true, duplicate: true });
  assert.equal(run.approvedSyncs.length, 4);
});
test('daily option synchronization is signature-gated, retryable and runs before the secondary contract early return',async()=>{
  const run=fixture('Premium','monthly',false,false,true),object={subscription:'sub_verified',customer:'cus_account'};
  assert.equal((await run.post('invoice.paid',object,'evt_daily','forged')).status,400);assert.equal(run.dailyOptionCalls.length,0);
  run.dailyOptionFailure.enabled=true;assert.equal((await run.post('invoice.paid',object,'evt_daily')).status,500);
  assert.equal(run.approvedSyncs.length,0);assert.notEqual(run.events.get('evt_daily')?.status,'completed');
  run.dailyOptionFailure.enabled=false;assert.equal((await run.post('invoice.paid',object,'evt_daily')).status,200);
  assert.equal(run.dailyOptionCalls.length,2);assert.equal(run.approvedSyncs.length,1);
  assert.deepEqual(await (await run.post('invoice.paid',object,'evt_daily')).json(),{received:true,duplicate:true});assert.equal(run.dailyOptionCalls.length,2);
});

for (const plan of ["Standard", "Premium"] as const) {
  for (const cycle of ["monthly", "yearly"] as const) {
    for (const trial of [false, true]) {
      test(`${trial ? "trial" : "complimentary"} account converges to ${plan} ${cycle} only through verified webhook events`, async () => {
        const run = fixture(plan, cycle, trial);
        const originalTrialEnd = run.row.trial_end_at;
        assert.equal((await run.post("checkout.session.completed", run.checkout)).status, 200);
        assert.equal(run.row.stripe_subscription_id, "sub_verified");
        assert.equal(run.row.app_edition, "standard", "checkout completion itself does not grant Premium");
        assert.equal(run.row.monthly_price_eur, 0);
        assert.equal(run.row.trial_end_at, originalTrialEnd, "checkout link does not change trial dates");
        if (plan === "Premium") assert.equal(isCheckoutReturnSynchronized(run.row, { plan, billingCycle: cycle }), false);
        const response = await run.post("customer.subscription.created", { id: "sub_verified", status: "past_due" });
        assert.equal(response.status, 200, JSON.stringify(await response.json()));
        assert.equal(run.row.app_edition, trial ? "standard" : plan.toLowerCase());
        assert.equal(run.row.billing_cycle, cycle);
        assert.equal(run.row.status, trial ? "trialing" : "active", "the live Stripe state overrides an out-of-order event snapshot");
        assert.equal(run.row.plan, trial ? "Trial" : plan);
        assert.equal(isCheckoutReturnSynchronized(run.row, { plan, billingCycle: cycle }), true);
        if (trial) assert.equal(run.row.trial_end_at, new Date(run.trialEnd * 1000).toISOString());
        else assert.ok(Number(run.row.monthly_price_eur) > 0);
        const writesBeforeDuplicate = run.writes.length;
        assert.deepEqual(await (await run.post("customer.subscription.created", { id: "sub_verified" })).json(), { received: true, duplicate: true });
        assert.equal(run.writes.length, writesBeforeDuplicate);
      });
    }
  }
}

test("a forged signature or contradictory Checkout identity cannot link or upgrade an account", async () => {
  const run = fixture("Premium", "monthly");
  assert.equal((await run.post("checkout.session.completed", run.checkout, "evt_bad_sig", "invalid")).status, 400);
  const response = await run.post("checkout.session.completed", { ...run.checkout, client_reference_id: "another_user" }, "evt_bad_identity");
  assert.deepEqual(await response.json(), { received: true, ignored: "identity_conflict" });
  assert.equal(run.row.app_edition, "standard");
  assert.equal(run.row.stripe_subscription_id, null);
  assert.deepEqual(run.writes, []);
});

test("all video-credit Checkout/refund/dispute events use signed server reconciliation and preserve subscriptions",async()=>{
  const run=fixture("Standard","monthly",false,true);
  const types=["checkout.session.completed","checkout.session.async_payment_succeeded","checkout.session.async_payment_failed","checkout.session.expired",
    "charge.refunded","charge.dispute.created","charge.dispute.updated","charge.dispute.funds_withdrawn","charge.dispute.funds_reinstated","charge.dispute.closed"];
  for (const type of types) {
    const object={id:type.startsWith("checkout") ? "cs_credit" : type === "charge.refunded" ? "ch_credit" : "du_credit",metadata:{kind:"inrcy_video_credits_v1"}};
    const response=await run.post(type,object);
    assert.equal(response.status,200,JSON.stringify(await response.json()));
    assert.equal(run.moneyCalls.at(-1)?.id,object.id);
    assert.equal(run.events.get(`evt_${type}`)?.status,"completed");
  }
  assert.equal(run.moneyCalls.length,10);assert.deepEqual(run.writes,[]);
  const response=await run.post("charge.dispute.closed",{id:"du_credit"},"evt_forged","invalid");
  assert.equal(response.status,400);assert.equal(run.moneyCalls.length,10);assert.equal(run.events.has("evt_forged"),false);
});
test("a fresh in-flight financial event keeps Stripe retries alive; a durable completion is acknowledged once",async()=>{
  const run=fixture("Standard","monthly",false,true);
  const id="evt_inflight";
  run.events.set(id,{event_id:id,status:"processing",attempts:1,last_received_at:new Date().toISOString()});
  assert.equal((await run.post("charge.dispute.funds_withdrawn",{id:"du_credit"},id)).status,503);
  assert.equal(run.moneyCalls.length,0);
  run.events.get(id)!.last_received_at=new Date(Date.now()-6*60*1000).toISOString();
  assert.equal((await run.post("charge.dispute.funds_withdrawn",{id:"du_credit"},id)).status,200);
  assert.equal(run.moneyCalls.length,1);
  assert.deepEqual(await (await run.post("charge.dispute.funds_withdrawn",{id:"du_credit"},id)).json(),{received:true,duplicate:true});
  assert.equal(run.moneyCalls.length,1);
});
test("a failed financial reconciliation is retried and completed without touching an abonnement",async()=>{
  const run=fixture("Standard","monthly",false,true);
  run.moneyFailure.enabled=true;
  const id="evt_retry_refund";
  assert.equal((await run.post("charge.refunded",{id:"ch_credit"},id)).status,500);
  assert.equal(run.events.get(id)?.status,"failed");
  run.moneyFailure.enabled=false;
  assert.equal((await run.post("charge.refunded",{id:"ch_credit"},id)).status,200);
  assert.equal(run.events.get(id)?.status,"completed");assert.deepEqual(run.writes,[]);
});

test("all signed image payment events reach image reconciliation without changing subscriptions or video credits",async()=>{
  const run=fixture("Standard","monthly",false,"image");
  const types=["checkout.session.completed","checkout.session.async_payment_succeeded","checkout.session.async_payment_failed","checkout.session.expired",
    "charge.refunded","charge.dispute.created","charge.dispute.updated","charge.dispute.funds_withdrawn","charge.dispute.funds_reinstated","charge.dispute.closed"];
  for (const type of types) {
    const object={id:type.startsWith("checkout")?"cs_image":type==="charge.refunded"?"ch_image":"du_image",metadata:{kind:"inrcy_image_credits_v1"}};
    const response=await run.post(type,object);
    assert.equal(response.status,200,JSON.stringify(await response.json()));
    assert.equal(run.moneyCalls.at(-1)?.domain,"image");
    assert.equal(run.moneyCalls.at(-1)?.id,object.id);
    assert.equal(run.events.get(`evt_${type}`)?.status,"completed");
  }
  assert.equal(run.moneyCalls.filter(call=>call.domain==="image").length,10);
  assert.equal(run.moneyCalls.filter(call=>call.domain==="video" && call.operation==="checkout").length,0);
  assert.deepEqual(run.writes,[]);
  const before=run.moneyCalls.length;
  assert.equal((await run.post("checkout.session.completed",{id:"cs_image",metadata:{kind:"inrcy_image_credits_v1"}},"evt_forged_image","invalid")).status,400);
  assert.equal(run.moneyCalls.length,before);assert.equal(run.events.has("evt_forged_image"),false);
});

test("image Checkout in flight receives retryable503 until a durable completion, then replay is ignored",async()=>{
  const run=fixture("Standard","monthly",false,"image"),id="evt_image_inflight";
  const object={id:"cs_image",metadata:{kind:"inrcy_image_credits_v1"}};
  run.events.set(id,{event_id:id,status:"processing",attempts:1,last_received_at:new Date().toISOString()});
  assert.equal((await run.post("checkout.session.completed",object,id)).status,503);
  assert.equal(run.moneyCalls.length,0);
  run.events.get(id)!.last_received_at=new Date(Date.now()-6*60*1000).toISOString();
  assert.equal((await run.post("checkout.session.completed",object,id)).status,200);
  assert.equal(run.moneyCalls.length,1);
  assert.deepEqual(await (await run.post("checkout.session.completed",object,id)).json(),{received:true,duplicate:true});
  assert.equal(run.moneyCalls.length,1);
});

test("failed image refund/dispute verification remains retryable and never changes subscription state",async()=>{
  for (const type of ["charge.refunded","charge.dispute.closed"]) {
    const run=fixture("Standard","monthly",false,"image"),id=`evt_image_retry_${type}`;
    const object={id:type==="charge.refunded"?"ch_image":"du_image"};
    run.moneyFailure.enabled=true;
    assert.equal((await run.post(type,object,id)).status,500);assert.equal(run.events.get(id)?.status,"failed");
    run.moneyFailure.enabled=false;
    assert.equal((await run.post(type,object,id)).status,200);assert.equal(run.events.get(id)?.status,"completed");
    assert.deepEqual(run.writes,[]);
  }
});
