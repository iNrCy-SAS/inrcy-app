import assert from "node:assert/strict";
import test from "node:test";
import { getAccountTrialEndMs, hasActiveAccountSubscription, isTrialStillValid } from "../../lib/accountSubscriptionPolicy.ts";
import { runtimeModules } from "../inragent/runtime-module-loader.mts";

const DAY_MS = 86_400_000;

test("new Standard trials last 14 days even on a deployment with an obsolete override", async t => {
  const previous = process.env.INRCY_TRIAL_DAYS;
  process.env.INRCY_TRIAL_DAYS = "21";
  t.after(() => {
    if (previous === undefined) delete process.env.INRCY_TRIAL_DAYS;
    else process.env.INRCY_TRIAL_DAYS = previous;
  });
  const subscriptions: Record<string, unknown>[] = [];
  const load = runtimeModules({ "@/lib/supabaseAdmin": { supabaseAdmin: {
    from(table: string) {
      return { async upsert(row: Record<string, unknown>) {
        if (table === "subscriptions") subscriptions.push(row);
        else assert.equal(table, "profiles");
        return { error: null };
      } };
    },
  } } });
  const trial = load<typeof import("../../lib/trialSubscription.ts")>("lib/trialSubscription.ts");
  assert.equal(trial.getTrialDays(), 14);
  const invited = await trial.ensureTrialSubscription("admin-invite", "invite@example.invalid");
  const publicSignup = await trial.ensureTrialSubscription("public-signup", "signup@example.invalid", trial.getTrialDays());
  for (const [index, grant] of [invited, publicSignup].entries()) {
    assert.equal(grant.edition, "standard");
    assert.equal(grant.trialDays, 14);
    assert.equal(grant.end.getTime() - grant.start.getTime(), 14 * DAY_MS);
    assert.equal(subscriptions[index].trial_start_at, grant.start.toISOString());
    assert.equal(subscriptions[index].trial_end_at, grant.end.toISOString());
    assert.equal(subscriptions[index].status, "trialing");
  }
  // Both checkout and billing use this repair only if no end was granted.
  assert.deepEqual(trial.computeTrialDatesFromStartDate("2028-02-20"), {
    trialStartAt: "2028-02-20T00:00:00.000Z", trialEndAt: "2028-03-05T00:00:00.000Z",
  });
});

test("the public access and settings policy honours granted dates and closes exactly at the deadline", () => {
  const start = "2026-12-20";
  for (const granted of [null, 8, 21, 45]) {
    const deadline = Date.parse(start) + (granted ?? 14) * DAY_MS;
    const row = { status: "trialing", start_date: start, trial_end_at: granted ? new Date(deadline).toISOString() : null };
    assert.equal(getAccountTrialEndMs(row), deadline);
    for (const check of [isTrialStillValid, hasActiveAccountSubscription]) {
      assert.equal(check(row, deadline - 1), true);
      assert.equal(check(row, deadline), false);
    }
  }
  assert.equal(hasActiveAccountSubscription({ status: "trialing" }), false);
  assert.equal(isTrialStillValid({ status: "active" }), false);
  assert.equal(hasActiveAccountSubscription({ status: "active" }), true);
});
