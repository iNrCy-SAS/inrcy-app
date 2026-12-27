import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import ts from "typescript";
import { INR_AGENT_EDITORIAL_SLOT_CHANGED, INR_AGENT_LEGACY_IMAGE_REPAIR_VERSION, shouldRearmLegacyInrAgentEditorialImage, inrAgentEditorialErrorCode, inrAgentEditorialPreparationError, inrAgentEditorialPublicErrorMessage, inrAgentEditorialRetryDecision, inrAgentEditorialRetryReason } from "../../lib/inrAgentEditorialRetryPolicy.ts";
import { INR_AGENT_MEDIA_UNREADABLE, isPermanentlyUnreadableInrAgentMedia } from "../../lib/inrAgentMediaUnderstandingError.ts";
import { isAiMediaContentPolicyRejection } from "../../lib/aiMediaGenerationPublicErrors.ts";
import {
  INR_AGENT_EDITORIAL_GENERATION_LEASE_MS,
  withInrAgentEditorialGenerationLease,
} from "../../lib/inrAgentEditorialGenerationLease.ts";

type Row = Record<string, unknown>;
function database(options: {
  unavailable?: boolean; omitId?: boolean; busyError?: boolean; busyThrow?: boolean;
  candidateError?: boolean; candidateThrow?: boolean; claimError?: boolean; claimThrow?: boolean;
  claimContended?: boolean; latestThrow?: boolean;
} = {}) {
  const locks: Row[] = [];
  const actions: Row[] = [];
  const releases: Array<Record<string, unknown>> = [];
  const client = {
    from(table: string) {
      let inserted: Row | null = null;
      let patch: Row | null = null;
      const equal: Record<string, unknown> = {};
      const filters: Array<(row: Row) => boolean> = [];
      const rows = table === "execution_idempotency_locks" ? locks : actions;
      const run = (single = false) => {
        if (table === "execution_idempotency_locks" && options.unavailable) return { data: null, error: { code: "42P01", message: "lease storage unavailable" } };
        if (table === "inr_agent_actions") {
          const busy = !patch && equal.status === "executing";
          const candidate = !patch && equal.status === "draft";
          const claim = patch?.status === "executing" && equal.status === "draft";
          if ((busy && options.busyThrow) || (candidate && options.candidateThrow) || (claim && options.claimThrow)) throw new Error("query threw before generation");
          if ((busy && options.busyError) || (candidate && options.candidateError) || (claim && options.claimError)) return { data: null, error: { message: "query failed before generation" } };
          if (claim && options.claimContended) return { data: null, error: null };
          if (!patch && equal.id && !equal.status && options.latestThrow) throw new Error("post-claim recovery threw");
        }
        if (inserted) {
          const prior = rows.find(row => row.user_id === inserted!.user_id && row.scope === inserted!.scope && row.idempotency_key === inserted!.idempotency_key);
          if (prior) return { data: [], error: null };
          const row = { ...inserted, ...(options.omitId ? {} : { id: `lease-${locks.length + 1}` }) };
          rows.push(row);
          return { data: structuredClone(single ? row : [row]), error: null };
        }
        const matching = rows.filter(row => filters.every(filter => filter(row)));
        if (patch) {
          if (patch.status === "expired") releases.push({ ...equal });
          matching.forEach(row => Object.assign(row, structuredClone(patch)));
        }
        return { data: structuredClone(single ? matching[0] ?? null : matching), error: null };
      };
      const query = {
        select() { return this; }, limit() { return this; }, order() { return this; },
        upsert(value: Row) { inserted = value; return this; },
        update(value: Row) { patch = value; return this; },
        eq(key: string, value: unknown) {
          equal[key] = value;
          filters.push(row => key === "metadata->>editorialPlan"
            ? String((row.metadata as Row | undefined)?.editorialPlan) === value
            : row[key] === value);
          return this;
        },
        in(key: string, values: unknown[]) { filters.push(row => values.includes(row[key])); return this; },
        lt(key: string, value: string) { filters.push(row => String(row[key]) < value); return this; },
        async maybeSingle() { return run(true); },
        then(resolve: (value: ReturnType<typeof run>) => unknown) { return Promise.resolve(run()).then(resolve); },
      };
      return query;
    },
  };
  return { client, locks, actions, releases };
}

test("activation and cron cannot prepare two slots concurrently for the same account", async () => {
  const db = database();
  let entered!: () => void;
  const started = new Promise<void>(resolve => { entered = resolve; });
  let finish!: () => void;
  const pending = new Promise<void>(resolve => { finish = resolve; });
  let calls = 0;
  const first = withInrAgentEditorialGenerationLease({ supabase: db.client, userId: "account" }, async () => {
    calls++; entered(); await pending; return { status: "prepared" };
  });
  await started;
  const concurrent = await withInrAgentEditorialGenerationLease({ supabase: db.client, userId: "account" }, async () => { calls++; return { status: "prepared" }; });
  assert.equal(concurrent.status, "idle");
  assert.equal(calls, 1);
  assert.equal(db.locks[0].status, "running");
  const other = await withInrAgentEditorialGenerationLease({ supabase: db.client, userId: "other-account" }, async () => ({ status: "prepared" }));
  assert.equal(other.status, "prepared", "the lock is scoped to an account, not the whole service");
  finish(); await first;
  assert.equal(db.locks[0].status, "expired");
  const next = await withInrAgentEditorialGenerationLease({ supabase: db.client, userId: "account" }, async () => { calls++; return { status: "prepared" }; });
  assert.equal(next.status, "prepared");
  assert.equal(calls, 2, "a successful lease release permits the next cron passage");
});

test("unavailable lease storage or a claim without an id fails closed", async () => {
  for (const options of [{ unavailable: true }, { omitId: true }]) {
    const db = database(options);
    let calls = 0;
    const result = await withInrAgentEditorialGenerationLease({ supabase: db.client, userId: "account" }, async () => { calls++; return { status: "prepared" }; });
    assert.equal(result.status, "failed");
    assert.ok("generationStarted" in result);
    assert.equal(result.generationStarted, false);
    assert.equal(calls, 0);
  }
});

for (const options of [{ busyError: true }, { busyThrow: true }]) test(`a ${Object.keys(options)[0]} before generation does not consume budget and releases the lease`, async () => {
  const db = database(options);
  let calls = 0;
  const result = await withInrAgentEditorialGenerationLease({ supabase: db.client, userId: "account" }, async () => { calls++; return { status: "prepared" }; });
  assert.equal(result.status, "failed");
  assert.ok("generationStarted" in result);
  assert.equal(result.generationStarted, false);
  assert.equal(calls, 0);
  assert.equal(db.locks[0].status, "expired");
  assert.equal(db.releases.length, 1);
});

test("an older executing editorial worker prevents a new generation and releases the acquired lease", async () => {
  const db = database();
  db.actions.push({ id: "legacy", user_id: "account", automation_key: "publish", status: "executing", metadata: { editorialPlan: true } });
  let calls = 0;
  const result = await withInrAgentEditorialGenerationLease({ supabase: db.client, userId: "account" }, async () => { calls++; return { status: "prepared" }; });
  assert.equal(result.status, "idle");
  assert.equal(calls, 0);
  assert.equal(db.locks[0].status, "expired");
});

test("an expired running lease is recovered with a fresh twenty-minute ownership token", async () => {
  const db = database();
  const oldLockedAt = new Date(Date.now() - 30 * 60_000).toISOString();
  db.locks.push({ id: "existing", user_id: "account", scope: "inr_agent_editorial_generation", idempotency_key: "account", status: "running", locked_at: oldLockedAt, expires_at: new Date(Date.now() - 1_000).toISOString() });
  let recovered: Row | undefined;
  await withInrAgentEditorialGenerationLease({ supabase: db.client, userId: "account" }, async () => { recovered = { ...db.locks[0] }; return { status: "prepared" }; });
  assert.notEqual(recovered!.locked_at, oldLockedAt);
  assert.equal(Date.parse(String(recovered!.expires_at)) - Date.parse(String(recovered!.locked_at)), 20 * 60_000);
  assert.equal(db.locks[0].status, "expired");
  assert.ok(INR_AGENT_EDITORIAL_GENERATION_LEASE_MS >= 800_000);
});

test("a late generation cannot release a newer owner's lease", async () => {
  const db = database();
  const newerLockedAt = new Date(Date.now() + 1_000).toISOString();
  const newerExpiresAt = new Date(Date.now() + 21 * 60_000).toISOString();
  await withInrAgentEditorialGenerationLease({ supabase: db.client, userId: "account" }, async () => {
    Object.assign(db.locks[0], { locked_at: newerLockedAt, expires_at: newerExpiresAt });
    return { status: "prepared" };
  });
  assert.equal(db.locks[0].status, "running");
  assert.equal(db.locks[0].locked_at, newerLockedAt);
  assert.equal(db.locks[0].expires_at, newerExpiresAt);
  const release = db.releases[0];
  assert.equal(release.user_id, "account");
  assert.equal(release.status, "running");
  assert.notEqual(release.locked_at, newerLockedAt);
  assert.notEqual(release.expires_at, newerExpiresAt);
});

test("preparation errors release only the owned running lease and preserve the original error", async () => {
  const db = database();
  await assert.rejects(withInrAgentEditorialGenerationLease({ supabase: db.client, userId: "account" }, async () => { throw new Error("generation failed"); }), /generation failed/);
  assert.equal(db.locks[0].status, "expired");
  assert.equal(db.releases[0].scope, "inr_agent_editorial_generation");
  assert.equal(db.releases[0].idempotency_key, "account");
});

function coordinator(db: ReturnType<typeof database>, provider: "success" | "failure" | "contended" = "success") {
  const source = readFileSync(new URL("../../lib/inrAgentEditorialPlanServer.ts", import.meta.url), "utf8");
  const ast = ts.createSourceFile("inrAgentEditorialPlanServer.ts", source, ts.ScriptTarget.Latest, true);
  const names = ["asRecord", "cleanText", "errorMessage", "rowEditorialPlan", "prepareNextInrAgentEditorialSlot"];
  const declarations = names.map(name => {
    const declaration = ast.statements.find(node => ts.isFunctionDeclaration(node) && node.name?.text === name);
    assert.ok(declaration, `the fixture must exercise the actual ${name} function`);
    return declaration.getText(ast).replace(/^export\s+/, "");
  });
  const compiled = ts.transpileModule(declarations.join("\n"), { compilerOptions: { target: ts.ScriptTarget.ES2022 } }).outputText;
  let providerCalls = 0;
  const fetch = async () => {
    providerCalls++;
    if (provider === "contended") db.actions[0].status = "prepared";
    return new Response(provider === "success" ? "{}" : JSON.stringify({ error: "provider unavailable" }), { status: provider === "success" ? 200 : 503 });
  };
  const prepare = new Function("withInrAgentEditorialGenerationLease", "EDITORIAL_ACTION_SELECT", "buildInternalCronHeaders", "fetch", "inrAgentEditorialRetryDecision", "isAiMediaContentPolicyRejection", "INR_AGENT_MEDIA_UNREADABLE", "isPermanentlyUnreadableInrAgentMedia", "INR_AGENT_EDITORIAL_SLOT_CHANGED", "inrAgentEditorialErrorCode", "inrAgentEditorialPreparationError", "inrAgentEditorialPublicErrorMessage", "inrAgentEditorialRetryReason", `${compiled};return prepareNextInrAgentEditorialSlot;`)(
    withInrAgentEditorialGenerationLease, "id,status,metadata,payload", () => ({}), fetch, inrAgentEditorialRetryDecision, isAiMediaContentPolicyRejection, INR_AGENT_MEDIA_UNREADABLE, isPermanentlyUnreadableInrAgentMedia, INR_AGENT_EDITORIAL_SLOT_CHANGED,
    inrAgentEditorialErrorCode, inrAgentEditorialPreparationError, inrAgentEditorialPublicErrorMessage, inrAgentEditorialRetryReason,
  ) as (args: { supabase: typeof db.client; userId: string; origin: string; now: Date }) => Promise<{ status: string; generationStarted: boolean; actionId?: string | null }>;
  return { run: () => prepare({ supabase: db.client, userId: "account", origin: "https://isolated.invalid", now: new Date("2026-11-21T09:00:00Z") }), calls: () => providerCalls };
}

function queuedCandidate() {
  return { id: "candidate", user_id: "account", automation_key: "publish", status: "draft", scheduled_for: "2026-11-22T09:00:00Z", metadata: { editorialPlan: true, editorialState: "queued", editorialAttempts: 0 }, payload: { editorialPlan: { slotKey: "fixture" } } };
}

function legacyRepairHarness() {
  const source = readFileSync(new URL("../../lib/inrAgentEditorialPlanServer.ts", import.meta.url), "utf8");
  const ast = ts.createSourceFile("inrAgentEditorialPlanServer.ts", source, ts.ScriptTarget.Latest, true);
  const names = ["asRecord", "rowEditorialPlan", "rearmLegacyInrAgentEditorialImage"];
  const declarations = names.map(name => {
    const node = ast.statements.find(node => ts.isFunctionDeclaration(node) && node.name?.text === name);
    assert.ok(node, name); return node.getText(ast);
  });
  const compiled = ts.transpileModule(declarations.join("\n"), { compilerOptions: { target: ts.ScriptTarget.ES2022 } }).outputText;
  let row: Row = { id: "legacy", user_id: "account", status: "failed", scheduled_for: "2026-12-09T08:00:00Z", updated_at: "2026-12-04T17:00:00Z",
    validated_at: null, refused_at: null, validation_required: true, execution_policy: "manual_validation", image_assets: [{ id: "saved-image" }],
    payload: { editorialPlan: { mediaKind: "image" } }, metadata: { editorialPlan: true, editorialState: "failed", editorialAttempts: 8,
      editorialRetryReason: "transient_error", editorialLastError: "Le média de cette publication n’a pas pu être préparé. Réessayez dans quelques instants.",
      editorialMediaGeneration: { signature: "old-signature", idea: "Le chantier", existingAssets: [{ id: "saved-image" }] } } };
  const patches: Row[] = [];
  const db = { from(table: string) {
    assert.equal(table, "inr_agent_actions");
    const filters = new Map<string, unknown>(); let patch: Row = {};
    return { update(value: Row) { patch = value; return this; },
      eq(key: string, value: unknown) { filters.set(key, value); return this; },
      is(key: string, value: unknown) { filters.set(key, value); return this; }, select() { return this; },
      async maybeSingle() {
        assert.equal(filters.get("user_id"), "account"); assert.equal(filters.get("id"), "legacy");
        assert.equal(filters.get("status"), "failed"); assert.equal(filters.get("validated_at"), null); assert.equal(filters.get("refused_at"), null);
        if ([...filters].some(([key, value]) => row[key] !== value)) return { data: null, error: null };
        patches.push(structuredClone(patch)); row = { ...row, ...structuredClone(patch) }; return { data: { id: row.id }, error: null };
      } };
  } };
  const repair = new Function("shouldRearmLegacyInrAgentEditorialImage", "INR_AGENT_LEGACY_IMAGE_REPAIR_VERSION", `${compiled};return rearmLegacyInrAgentEditorialImage;`)(
    shouldRearmLegacyInrAgentEditorialImage, INR_AGENT_LEGACY_IMAGE_REPAIR_VERSION,
  );
  return { get row() { return row; }, patches,
    run: (snapshot = structuredClone(row)) => repair({ supabase: db, userId: "account", row: snapshot, automationEnabled: true, now: new Date("2026-12-04T18:00:00Z") }) as Promise<boolean> };
}

test("the actual versioned legacy repair rearms once and preserves media snapshots and manual approval", async () => {
  const h = legacyRepairHarness(); const before = structuredClone(h.row);
  assert.equal(await h.run(), true);
  assert.equal(h.row.status, "draft");
  const metadata = h.row.metadata as Row;
  assert.equal(metadata.editorialLegacyImageRepairVersion, 1);
  assert.equal(metadata.editorialAttemptsBeforeLegacyImageRepair, 8);
  assert.equal(metadata.editorialAttempts, 0);
  assert.equal(metadata.editorialNextRetryAt, "2026-12-04T18:00:00.000Z");
  assert.deepEqual(metadata.editorialMediaGeneration, (before.metadata as Row).editorialMediaGeneration);
  for (const key of ["image_assets", "payload", "validation_required", "execution_policy", "validated_at", "refused_at"]) assert.deepEqual(h.row[key], before[key]);
  assert.equal(await h.run(before), false, "A second worker holding the same old row loses the CAS");
  h.row.status = "failed";
  assert.equal(await h.run(), false, "The same repair version cannot reset exhausted attempts again");
  assert.equal(h.patches.length, 1);
});

test("the actual legacy repair cannot reopen a concurrent validation refusal or edited row", async () => {
  for (const [key, value] of [["validated_at", "2026-12-04T17:50:00Z"], ["refused_at", "2026-12-04T17:50:00Z"],
    ["status", "cancelled"], ["updated_at", "2026-12-04T17:55:00Z"]]) {
    const h = legacyRepairHarness(); const before = structuredClone(h.row); h.row[key] = value;
    assert.equal(await h.run(before), false, key); assert.equal(h.patches.length, 0);
  }
});

for (const options of [{ candidateError: true }, { candidateThrow: true }, { claimError: true }, { claimThrow: true }]) test(`the real coordinator marks ${Object.keys(options)[0]} as a pre-generation failure`, async () => {
  const db = database(options);
  db.actions.push(queuedCandidate());
  const h = coordinator(db);
  const result = await h.run();
  assert.equal(result.status, "failed");
  assert.equal(result.generationStarted, false, "a read or failed CAS cannot consume provider budget");
  assert.equal(h.calls(), 0);
  assert.equal(db.actions[0].status, "draft");
  assert.equal(db.locks[0].status, "expired");
});

test("only recoverable quota-check outages shorten the previous six-hour delay", async () => {
  for (const [code, failedAt, expected] of [
    ["AI_QUOTA_UNAVAILABLE", "08:45", 1],
    ["AI_QUOTA_UNAVAILABLE", "08:46", 0],
    ["AI_QUOTA_REACHED", "08:45", 0],
  ] as const) {
    const db = database();
    const candidate = queuedCandidate();
    db.actions.push({ ...candidate, metadata: { ...candidate.metadata, editorialState: "retry",
      editorialRetryReason: "quota", editorialAttempts: 1, editorialLastErrorCode: code,
      editorialLastErrorAt: `2026-11-21T${failedAt}:00Z`, editorialNextRetryAt: "2026-11-21T14:45:00Z" } });
    const h = coordinator(db);
    await h.run();
    assert.equal(h.calls(), expected);
    assert.equal(db.locks[0].status, "expired");
  }
});

test("a contended real coordinator claim leaves generation budget available", async () => {
  const db = database({ claimContended: true });
  db.actions.push(queuedCandidate());
  const h = coordinator(db);
  const result = await h.run();
  assert.equal(result.status, "contended");
  assert.equal(result.generationStarted, false);
  assert.equal(h.calls(), 0);
  assert.equal(db.locks[0].status, "expired");
});

for (const provider of ["success", "failure", "contended"] as const) test(`the real coordinator retains generation accounting after a confirmed claim and provider ${provider}`, async () => {
  const db = database();
  db.actions.push(queuedCandidate());
  const h = coordinator(db, provider);
  const result = await h.run();
  assert.equal(result.status, provider === "success" ? "prepared" : provider === "failure" ? "retry" : "contended");
  assert.equal(result.generationStarted, true, "once dispatched, success and failure both consume the attempt budget");
  assert.equal(h.calls(), 1);
  assert.equal(db.locks[0].status, "expired");
});

test("a post-claim recovery exception stays thrown and releases the lease", async () => {
  const db = database({ latestThrow: true });
  db.actions.push(queuedCandidate());
  const h = coordinator(db, "failure");
  await assert.rejects(h.run(), /post-claim recovery threw/);
  assert.equal(h.calls(), 1, "the caller must conservatively account for this dispatched attempt");
  assert.equal(db.locks[0].status, "expired");
});

test("the existing coordinator keeps its action CAS inside the account lease and the cron visits pages each minute", () => {
  const source = readFileSync(new URL("../../lib/inrAgentEditorialPlanServer.ts", import.meta.url), "utf8");
  const prepare = source.slice(source.indexOf("export async function prepareNextInrAgentEditorialSlot"));
  assert.match(prepare, /return withInrAgentEditorialGenerationLease\(args, async \(\) =>/);
  assert.match(prepare, /\.eq\("id", candidate\.id\)[\s\S]*?\.eq\("user_id", args\.userId\)[\s\S]*?\.eq\("status", "draft"\)/);
  const cron = readFileSync(new URL("../../app/api/cron/inr-agent-editorial-plan/route.ts", import.meta.url), "utf8");
  assert.match(cron, /const pageIndex = Math\.floor\(now\.getTime\(\) \/ \(60 \* 1000\)\) % pageCount/);
  assert.match(cron, /tick: Math\.floor\(now\.getTime\(\) \/ \(60 \* 1000\)\)/);
  assert.match(cron, /if \(generationAttempts >= maxGenerations\) break/);
});
