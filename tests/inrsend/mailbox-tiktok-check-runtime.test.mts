import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import ts from "typescript";

const read = (file: string) => readFileSync(new URL(`../../app/dashboard/mails/${file}`, import.meta.url), "utf8");
const modal = read("_components/MailboxDetailsModal.tsx");
const foundations = read("_lib/mailboxDetails.foundations.ts");
function extract(source: string, start: string, end: string) {
  const from = source.indexOf(start);
  const to = source.indexOf(end, from + start.length);
  assert.ok(from >= 0 && to > from, start);
  return source.slice(from, to).replaceAll("export function ", "function ");
}

// Execute the actual handlers and result selection with a fake status service.
const code = ts.transpileModule(`
  ${extract(foundations, "export function firstStringDeep", "export function formatVisibleMailError")}
  ${extract(foundations, "export function getTiktokPublishId", "export function getTiktokAutoPollTarget")}
  ${extract(modal, "function localizedTiktokStatusLabel", "function localizedTiktokStatusMessage")}
  ${extract(modal, "function latestTiktokResult", "function getPublicationStatusMeta")}
  ${extract(modal, "const readTiktokStatus =", "const deleteChannelPublicationAndSyncStatus")}
  ${extract(modal, "async function checkTiktokPublicationStatus", "async function retryTiktokPublication")}
  return { readTiktokStatus, checkTiktokPublicationStatus, latestTiktokResult };
`, { compilerOptions: { target: ts.ScriptTarget.ES2022 } }).outputText;

type Result = Record<string, unknown>;
const pending = { external_id: "attempt", status: "processing", tiktok_status: "PROCESSING_UPLOAD", tiktok_status_checked_at: "2026-01-01T19:31:00Z" };
const checked = { ...pending, tiktok_status_checked_at: "2026-01-01T20:57:00Z" };
function fixture(response: Result = { result: checked }) {
  const active = { current: "post" };
  const calls: string[] = [];
  let check: { publicationId: string; result: Result } | null = null;
  const scope = {
    React: { useCallback: (fn: unknown) => fn },
    activePublicationIdRef: active, detailsEditModeRef: { current: false },
    tiktokStatusChecking: false, tiktokRetrying: false, tiktokCancelling: false,
    setTiktokStatusChecking() {},
    setTiktokCheck(update: (value: typeof check) => NonNullable<typeof check>) { check = update(check); },
    refreshHistory() { calls.push("history"); },
    refreshPublicationStatus() { calls.push("reload"); },
    runtimeT: (key: string) => key,
    i18nT: (key: string, args?: { status: string }) => args?.status || key,
    setDetailsActionSuccess(value: string) { if (value) calls.push(`success ${value}`); },
    setDetailsActionError(value: string) { if (value) calls.push(`error ${value}`); },
    isDeletedChannelResult: (result: Result) => result.deleted || result.status === "deleted",
    fetch(url: string, options: RequestInit) {
      calls.push(`${options.method} ${url}`);
      return Response.json({ ok: true, publication_id: "post", ...response });
    },
  };
  const handlers = new Function(...Object.keys(scope), code)(...Object.values(scope));
  return { ...handlers, active, calls, latest: () => check?.result };
}

test("both explicit TikTok status controls use the real check and display a new timestamp without progress", async () => {
  assert.match(modal, /canCheckTiktok \? void checkTiktokPublicationStatus\(activePublicationId, tiktokPublishId\)/);
  assert.match(modal, /void checkTiktokPublicationStatus\(publicationId, tiktokPublishId\)/);
  const state = fixture();
  await state.checkTiktokPublicationStatus("post", "attempt");
  assert.deepEqual(state.calls, ["POST /api/inrsend/publications/post/tiktok/status", "history", "success en_traitement_016e2d20"]);
  assert.deepEqual(state.latest(), checked);
});

test("automatic checks survive stale reads but never replace a terminal decision, cancellation or newer attempt", async () => {
  assert.match(modal, /await readTiktokStatus\(tiktokPollPublicationId,/);
  const state = fixture();
  await state.readTiktokStatus("post", "attempt");
  assert.deepEqual(state.calls, ["POST /api/inrsend/publications/post/tiktok/status", "history"]);
  const latest = state.latestTiktokResult;
  assert.deepEqual(latest(state.latest(), pending), checked);
  assert.deepEqual(latest(pending, state.latest()), checked);
  for (const final of [{ ...pending, tiktok_status: "PUBLISH_COMPLETE" }, { ...pending, cancelled: true }, { status: "deleted" },
    { ...pending, external_id: "new", tiktok_submitted_at: "2026-01-01T21:00:00Z" }]) {
    assert.equal(latest(final, checked), final);
    assert.equal(latest(checked, final), final);
  }
});

test("late replies, failed checks and concurrent updates cannot produce a false success", async () => {
  const state = fixture();
  const request = state.checkTiktokPublicationStatus("post", "attempt");
  state.active.current = "another-post";
  await request;
  assert.equal(state.latest(), undefined);
  assert.equal(state.calls.length, 1);
  const changed = fixture({ changed: true });
  await changed.checkTiktokPublicationStatus("post", "attempt");
  assert.equal(changed.calls.at(-1), "reload");
  for (const result of [{ ...checked, tiktok_status_fetch_failed: true }, { ...checked, external_id: "other" }, null]) {
    const failed = fixture({ result });
    await failed.checkTiktokPublicationStatus("post", "attempt");
    assert.equal(failed.calls.at(-1), "error tiktok_status_check_failed");
  }
});
