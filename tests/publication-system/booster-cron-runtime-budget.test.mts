import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import ts from "typescript";
import {
  BOOSTER_CRON_RUNTIME_MS,
  BOOSTER_WORKER_DISPATCH_TIMEOUT_MS,
  BOOSTER_CRON_METADATA_TIMEOUT_MS,
  BOOSTER_CRON_CLEANUP_MARGIN_MS,
  getBoosterCronDispatchDeadlineAt,
  getBoosterCronDispatchTimeoutMs,
  getBoosterCronMetadataTimeoutMs,
  parseBoosterDispatchRetryAfterMs,
} from "../../lib/boosterCronDispatchPolicy.ts";
import { runPublicationJobsInChannelOrder } from "../../lib/boosterPublicationSequence.ts";

const route = readFileSync(new URL("../../app/api/cron/booster-publications/route.ts", import.meta.url), "utf8");
const parsed = ts.createSourceFile("route.ts", route, ts.ScriptTarget.Latest, true);
function callable(name: string, context: Record<string, unknown>) {
  const declaration = parsed.statements.find((node): node is ts.FunctionDeclaration => ts.isFunctionDeclaration(node) && node.name?.text === name);
  assert.ok(declaration, name);
  const js = ts.transpileModule(`${declaration.getText(parsed)};return ${name};`, {
    compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.None },
  }).outputText;
  return new Function(...Object.keys(context), js)(...Object.values(context)) as (...args: unknown[]) => Promise<void>;
}
function fixture(options: { metadataDelayMs?: number; abortMetadata?: boolean } = {}) {
  let now = Date.parse("2026-12-06T09:30:00Z");
  const deadlineAt = getBoosterCronDispatchDeadlineAt(now);
  const requests: { signal: AbortSignal; body: string }[] = [];
  const changes: Record<string, unknown>[] = [];
  const warnings: unknown[][] = [];
  const timeouts: number[] = [];
  const controllers: AbortController[] = [];
  const completions: ((response: Response) => void)[] = [];
  class ClockDate extends Date {
    constructor(value?: string | number) { super(value === undefined ? now : value); }
    static now() { return now; }
  }
  const context = {
    Date: ClockDate,
    isAsyncPublicationMarkedSubscriptionInactive: async () => false,
    isAsyncPublicationTargetReady: async () => true,
    getBoosterCronDispatchTimeoutMs: (deadline: number) => getBoosterCronDispatchTimeoutMs(deadline, now),
    getBoosterCronMetadataTimeoutMs: (deadline: number) => getBoosterCronMetadataTimeoutMs(deadline, now),
    buildInternalCronHeaders: () => ({ "x-cron-test": "synthetic" }),
    buildBoosterPreparationDispatchReference: (value: unknown) => value,
    isSubscriptionInactiveDispatchResponse: async () => false,
    parseBoosterDispatchRetryAfterMs,
    updateAsyncChannelEvent: async (value: Record<string, unknown>) => {
      changes.push(value);
      if (value.signal) {
        now += options.metadataDelayMs || 0;
        if (options.abortMetadata) controllers[0].abort(new DOMException("Synthetic metadata timeout", "TimeoutError"));
      }
    },
    BOOSTER_ASYNC_PREPARATION_MAX_ATTEMPTS: 10,
    MAX_ASYNC_DISPATCH_ATTEMPTS: 3,
    MAX_INSTAGRAM_VIDEO_CONTINUATION_ATTEMPTS: 480,
    MAX_YOUTUBE_UPLOAD_CONTINUATION_ATTEMPTS: 128,
    MAX_PINTEREST_VIDEO_CONTINUATION_ATTEMPTS: 480,
    AbortSignal: { timeout(ms: number) {
      timeouts.push(ms); const controller = new AbortController(); controllers.push(controller); return controller.signal;
    } },
    console: { warn: (...values: unknown[]) => { warnings.push(values); } },
    log: { info: () => undefined },
    fetch: async (_url: string, init: { signal: AbortSignal; body: string }) => {
      requests.push(init);
      return await new Promise<Response>((resolve, reject) => {
        completions.push(resolve);
        init.signal?.addEventListener("abort", () => reject(init.signal.reason), { once: true });
      });
    },
  };
  return { deadlineAt, requests, changes, warnings, timeouts, controllers, completions,
    advance(ms: number) { now += ms; },
    preparation: callable("dispatchPreparationJob", context),
    channel: callable("dispatchChannelJob", context),
  };
}
const job = { id: "synthetic-event", userId: "synthetic-account", publicationId: "synthetic-parent",
  attempt: 0, channel: "facebook", dispatchRequest: { _asyncChannelEventId: "synthetic-event" } };
const flushed = () => new Promise(resolve => setImmediate(resolve));

test("the cron contains two full 180s workers plus transport and teardown margins", () => {
  assert.equal(Number(route.match(/export const maxDuration = (\d+)/)?.[1]) * 1000, BOOSTER_CRON_RUNTIME_MS);
  assert.ok(BOOSTER_WORKER_DISPATCH_TIMEOUT_MS > 180_000);
  assert.ok(2 * BOOSTER_WORKER_DISPATCH_TIMEOUT_MS + BOOSTER_CRON_CLEANUP_MARGIN_MS < BOOSTER_CRON_RUNTIME_MS);
  assert.ok(2 * (BOOSTER_WORKER_DISPATCH_TIMEOUT_MS + BOOSTER_CRON_METADATA_TIMEOUT_MS) + BOOSTER_CRON_CLEANUP_MARGIN_MS < BOOSTER_CRON_RUNTIME_MS);
  const deadline = getBoosterCronDispatchDeadlineAt(0);
  assert.equal(getBoosterCronDispatchTimeoutMs(deadline, deadline - BOOSTER_WORKER_DISPATCH_TIMEOUT_MS - BOOSTER_CRON_CLEANUP_MARGIN_MS), BOOSTER_WORKER_DISPATCH_TIMEOUT_MS);
  assert.equal(getBoosterCronDispatchTimeoutMs(deadline, deadline - BOOSTER_WORKER_DISPATCH_TIMEOUT_MS - BOOSTER_CRON_CLEANUP_MARGIN_MS + 1), 0);
  for (const invalid of [NaN, Infinity, -Infinity]) assert.equal(getBoosterCronDispatchTimeoutMs(invalid, 0), 0);
  const metadataCutoff = deadline - BOOSTER_WORKER_DISPATCH_TIMEOUT_MS - BOOSTER_CRON_METADATA_TIMEOUT_MS - BOOSTER_CRON_CLEANUP_MARGIN_MS;
  assert.equal(getBoosterCronMetadataTimeoutMs(deadline, metadataCutoff), BOOSTER_CRON_METADATA_TIMEOUT_MS);
  assert.equal(getBoosterCronMetadataTimeoutMs(deadline, metadataCutoff + 1), 0);
});

test("both real dispatch paths preserve a worker still running after the old 60s cutoff", async () => {
  for (const kind of ["preparation", "channel"] as const) {
    const f = fixture(); let done = false;
    const run = f[kind](job, "https://app.invalid", f.deadlineAt).then(() => { done = true; });
    await flushed(); assert.equal(f.requests.length, 1);
    assert.deepEqual(f.timeouts, kind === "channel"
      ? [BOOSTER_CRON_METADATA_TIMEOUT_MS, BOOSTER_WORKER_DISPATCH_TIMEOUT_MS]
      : [BOOSTER_WORKER_DISPATCH_TIMEOUT_MS]);
    f.advance(60_001); await flushed();
    assert.equal(done, false); assert.equal(f.requests[0].signal.aborted, false);
    f.advance(119_999); f.completions[0](new Response("{}", { status: 200 })); await run;
    assert.equal(f.warnings.length, 0); assert.equal(f.requests.length, 1);
  }
});

test("a primary and its Story may each finish a full 180s phase in order", async () => {
  const f = fixture();
  const jobs = [{ ...job, placement: "story" }, { ...job, placement: "classic" }];
  const run = runPublicationJobsInChannelOrder(jobs, () => "same-channel", value => value.placement,
    value => f.channel(value, "https://app.invalid", f.deadlineAt));
  await flushed(); assert.equal(f.requests.length, 1);
  f.advance(180_000); f.completions[0](new Response("{}", { status: 200 })); await flushed();
  assert.equal(f.requests.length, 2);
  f.advance(180_000); f.completions[1](new Response("{}", { status: 200 })); await run;
  assert.equal(f.changes.length, 2); assert.equal(f.warnings.length, 0);
});

test("an almost spent cron leaves queued work and attempt counters untouched", async () => {
  const f = fixture();
  f.advance(BOOSTER_CRON_RUNTIME_MS - BOOSTER_WORKER_DISPATCH_TIMEOUT_MS - BOOSTER_CRON_CLEANUP_MARGIN_MS + 1);
  await f.preparation(job, "https://app.invalid", f.deadlineAt);
  await f.channel(job, "https://app.invalid", f.deadlineAt);
  assert.equal(f.requests.length, 0); assert.equal(f.changes.length, 0); assert.equal(f.warnings.length, 0);
});

test("a timed-out transport is not resent and does not invent a provider failure", async () => {
  const f = fixture(); const run = f.channel(job, "https://app.invalid", f.deadlineAt);
  await flushed(); f.advance(BOOSTER_WORKER_DISPATCH_TIMEOUT_MS);
  f.controllers[1].abort(new DOMException("Synthetic timeout", "TimeoutError")); await run;
  assert.equal(f.requests.length, 1); assert.equal(f.changes.length, 1); assert.equal(f.warnings.length, 1);
  assert.deepEqual(f.changes[0].patch, { attempt: 1, dispatchDeferredUntil: null, lastDispatchAt: "2026-12-06T09:30:00.000Z" });
});

test("HTTP425 still defers a channel and restores its previous attempt", async () => {
  const f = fixture(); const run = f.channel(job, "https://app.invalid", f.deadlineAt);
  await flushed(); f.completions[0](new Response("{}", { status: 425, headers: { "retry-after": "75" } })); await run;
  assert.equal(f.changes.length, 2);
  assert.equal((f.changes[1].patch as Record<string, unknown>).attempt, 0);
  assert.equal((f.changes[1].patch as Record<string, unknown>).dispatchDeferredUntil, "2026-12-06T09:31:15.000Z");
  assert.equal(f.warnings.length, 0);
});

test("the 240s channel cutoff reserves a 9s metadata write and the full 200s worker transport", async () => {
  const f = fixture({ metadataDelayMs: 9_000 });
  f.advance(BOOSTER_CRON_RUNTIME_MS - 240_000);
  const run = f.channel(job, "https://app.invalid", f.deadlineAt);
  await flushed();
  assert.equal(f.changes.length, 1); assert.equal(f.requests.length, 1);
  assert.equal(f.changes[0].signal, f.controllers[0].signal);
  assert.deepEqual(f.timeouts, [10_000, 200_000]);
  f.advance(180_000); f.completions[0](new Response("{}", { status: 200 })); await run;
  assert.equal(f.warnings.length, 0);

  const late = fixture(); late.advance(BOOSTER_CRON_RUNTIME_MS - 240_000 + 1);
  await late.channel(job, "https://app.invalid", late.deadlineAt);
  assert.equal(late.requests.length, 0); assert.equal(late.changes.length, 0);
});

test("an expired metadata signal prevents provider dispatch even when the database mock resolves", async () => {
  const f = fixture({ metadataDelayMs: 10_000, abortMetadata: true });
  await f.channel(job, "https://app.invalid", f.deadlineAt);
  assert.equal(f.changes.length, 1); assert.equal(f.requests.length, 0);
  assert.deepEqual(f.timeouts, [10_000]); assert.equal(f.warnings.length, 1);
});

test("a delayed metadata response cannot start a worker without its full budget or overwrite concurrent bookkeeping", async () => {
  const f = fixture({ metadataDelayMs: 60_000 });
  f.advance(BOOSTER_CRON_RUNTIME_MS - 240_000);
  await f.channel(job, "https://app.invalid", f.deadlineAt);
  assert.equal(f.requests.length, 0); assert.equal(f.changes.length, 1);
  assert.deepEqual(f.timeouts, [10_000]); assert.equal(f.warnings.length, 1);
  assert.match(String(f.warnings[0][0]), /budget exhausted after metadata/);
  assert.equal((f.changes[0].patch as Record<string, unknown>).attempt, 1,
    "No blind rollback may clobber a concurrent worker's bookkeeping after an ambiguous commit");
});
