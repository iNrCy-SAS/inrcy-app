import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

function read(path: string) {
  return readFileSync(new URL(`../../${path}`, import.meta.url), "utf8").replace(
    /\r\n/g,
    "\n",
  );
}

function sliceBetween(source: string, start: string, end: string) {
  const startIndex = source.indexOf(start);
  const endIndex = source.indexOf(end, startIndex + start.length);
  assert.ok(startIndex >= 0, `missing start marker: ${start}`);
  assert.ok(endIndex > startIndex, `missing end marker: ${end}`);
  return source.slice(startIndex, endIndex);
}

const route = read("app/api/booster/publish-now/route.ts");
const ingress = read("lib/boosterPublicationIngress.ts");
const asyncPublication = read("lib/boosterAsyncPublication.ts");
const cron = read("app/api/cron/booster-publications/route.ts");

test("client preflight failures are bounded, durable and terminal before media preparation", () => {
  assert.match(
    ingress,
    /normalizeClientPreflightFailuresByChannel[\s\S]*?\.slice\(0, 100\)[\s\S]*?\.slice\(0, 600\)/,
  );
  assert.match(
    ingress,
    /preparationRequest = \{[\s\S]*?clientPreflightFailuresByChannel/,
  );
  assert.match(
    ingress,
    /status: \(clientPreflightFailuresByTarget\[[\s\S]*?\|\| clientPreflightFailuresByChannel\[target\.channel\]\)[\s\S]*?\? "failed"[\s\S]*?: "preparing"/,
  );
  assert.match(
    ingress,
    /result: clientPreflightFailuresByTarget\[[\s\S]*?\|\| clientPreflightFailuresByChannel\[target\.channel\]/,
  );

  assert.match(
    route,
    /const dispatchableSelected = selected\.filter\([\s\S]*?!clientPreflightFailuresByChannel\[channel\]/,
  );
  assert.match(
    route,
    /const preflightFailuresByChannel:[\s\S]*?= \{ \.\.\.clientPreflightFailuresByChannel \}/,
  );
});

test("an ingress write error preserves the running UUID instead of opening a duplicate window", () => {
  const insertFailure = sliceBetween(
    ingress,
    "if (insertError)",
    'return {\n    state: "accepted"',
  );
  assert.match(insertFailure, /Keep the lock running with the same publicationId/);
  assert.doesNotMatch(insertFailure, /failExecutionIdempotencyLock/);
  assert.doesNotMatch(ingress, /import \{[\s\S]*failExecutionIdempotencyLock/);
});

test("missing technical children become isolated terminal failures", () => {
  assert.match(
    asyncPublication,
    /if \(!payload\) \{[\s\S]*?status: "failed"[\s\S]*?code: "async_channel_event_missing"/,
  );
  assert.match(
    asyncPublication,
    /The parent descriptor is authoritative[\s\S]*?never an eternal synthetic queue item/,
  );
});

test("cron retries finalization independently from media preparation state", () => {
  assert.match(cron, /queuedPreparationCandidatesQuery/);
  assert.match(cron, /activePreparationCandidatesQuery/);
  assert.match(cron, /finalizationCandidatesQuery/);
  assert.match(cron, /sweepPlan\.runFinalizationSweep/);
  assert.match(
    cron,
    /ascending: sweepPlan\.finalizationAscending[\s\S]*?\.limit\(ASYNC_FINALIZATION_CANDIDATE_LIMIT\)/,
  );
  assert.match(
    cron,
    /parentsAlreadyWorking[\s\S]*?!parentsAlreadyWorking\.has\(candidateKey\(row\)\)/,
  );
  assert.match(
    cron,
    /finalizationJobs\.map\(\(job\) =>[\s\S]*?finalizeAsyncPublicationIfReady/,
  );
  assert.match(
    cron,
    /if \(lease\.state === "completed"\)[\s\S]*?preparationRequest: null[\s\S]*?finalizeAsyncPublicationIfReady/,
  );
});

test("finalization commits terminal idempotency before exposing and cleaning the business event", () => {
  const finalizer = sliceBetween(
    asyncPublication,
    "async function finalizeClaimedAsyncPublication",
    "export async function finalizeAsyncPublicationIfReady",
  );
  const lockCommit = finalizer.indexOf("completeExecutionIdempotencyLockOrThrow");
  const parentCommit = finalizer.indexOf(
    ".update({ type: finalEventType, payload: finalPayload })",
  );
  const cleanup = finalizer.indexOf("runFinalizationSideEffects");
  assert.ok(lockCommit >= 0 && parentCommit > lockCommit);
  assert.ok(cleanup > parentCommit);
  assert.match(finalizer, /ok: !aggregate\.summary\.allFailed/);
  assert.doesNotMatch(finalizer, /failExecutionIdempotencyLock\(/);
});

test("the winning finalizer reports only terminal failures and never publishes message bodies in logs", () => {
  const report = sliceBetween(asyncPublication, "// Only the worker that committed", "await runFinalizationSideEffects({");
  assert.ok(asyncPublication.indexOf(report) > asyncPublication.indexOf("updatedRows.length === 0"));
  const run = new Function("console", "aggregate", "params", report);
  const logs: unknown[][] = [];
  const logger = {
    warn: (...args: unknown[]) => logs.push(["warn", ...args]),
    error: (...args: unknown[]) => logs.push(["error", ...args]),
  };
  for (const [successCount, failureCount, pendingCount] of [[1, 0, 0], [0, 0, 1], [1, 1, 0], [0, 1, 0]]) {
    const allFailed = failureCount === 1 && !successCount;
    run(logger, { outcome: allFailed ? "failed" : "partial", summary: {
      successCount, failureCount, pendingCount, allFailed,
      entries: [
        { channel: "facebook", ok: true, code: "success_private" },
        { channel: "instagram", placement: "story", ok: false, code: "private@example.test", error: "secret", retryable: false },
      ],
    } }, { publicationId: "test", userId: "secret" });
  }
  assert.deepEqual(logs.map(row => row[0]), ["warn", "error"]);
  assert.doesNotMatch(JSON.stringify(logs), /secret|private|facebook/);
  assert.match(JSON.stringify(logs), /unknown/);
  assert.match(JSON.stringify(logs), /story/);
});

test("the quota commit is awaited before scheduling a mobile generation receipt", () => {
  const source = read("app/api/booster/generate/route.ts");
  const commit = source.indexOf("await commitAiCredits(quotaReservation)");
  const receipt = source.indexOf("after(async () =>", source.indexOf("const generatedAt ="));
  assert.ok(commit > 0 && receipt > commit);
});
