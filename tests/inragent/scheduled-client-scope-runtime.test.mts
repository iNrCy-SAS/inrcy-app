import assert from "node:assert/strict";
import test from "node:test";
import { runtimeModules } from "./runtime-module-loader.mts";
const { postBoosterScheduledAction } = runtimeModules()<typeof import("../../lib/boosterScheduleClient.ts")>("lib/boosterScheduleClient.ts");
test("lost-response recovery keeps the account that approved the schedule in every creation and receipt read", async () => {
  const calls: Array<{ method: string; scope: string | null }> = [];
  const result = await postBoosterScheduledAction({ expectedAccountId: "approved-account", scheduleRequestId: "11111111-1111-4111-8111-111111111111" }, {
    maxAttempts: 1, maxRecoveryAttempts: 1, sleepImpl: async () => {}, fetchImpl: async (_url, init) => {
      calls.push({ method: init?.method || "GET", scope: new Headers(init?.headers).get("X-Inrcy-Expected-Account-Id") });
      if (init?.method === "POST") throw new Error("Lost response");
      return Response.json({ scheduledAction: { id: "known-receipt" } });
    },
  });
  assert.equal(result.recoveredAfterTransportLoss, true);
  assert.deepEqual(calls, [{ method: "POST", scope: "approved-account" }, { method: "GET", scope: "approved-account" }]);
});

test("a visible batch INSERT is not acknowledged until its final media snapshot proof exists", async () => {
  let reads = 0;
  const result = await postBoosterScheduledAction({ expectedAccountId: "approved-account", scheduleRequestId: "11111111-1111-4111-8111-111111111111" }, {
    maxAttempts: 1, maxRecoveryAttempts: 3, sleepImpl: async () => {}, fetchImpl: async (_url, init) => {
      if (init?.method !== "POST") reads++;
      return Response.json({ scheduledAction: { id: "known", payload: reads < 2
        ? { scheduledBatchManifest: { id: "batch" }, scheduledBatchPreparationPending: true }
        : { scheduledBatchManifest: { id: "batch" }, scheduledBatchCommit: { contentHash: "final" } } } });
    },
  });
  assert.equal(reads, 2); assert.equal(result.recoveredAfterTransportLoss, true);
});
