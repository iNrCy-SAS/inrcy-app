import "server-only";
import { SiteApiError } from "./access";
import { withWordPressRestSession, type WordPressRestSession } from "./wordpress";
import { readWordPressContentInSession, type WordPressContentRef } from "./wordpressContent";
import { siteRevision, type SiteWorkspaceContext } from "./workspaceAccess";

type WidgetState<Value> = { version: 1; revision: string; values: Record<string, Value>; canUndo: boolean };
type WidgetChange<Patch extends object> = { revision: string; confirm: true } & (({ widget: string } & Patch) | { undo: true });
export type WidgetWrite<Patch extends object> = { change: WidgetChange<Patch>; beforeWrite: () => Promise<void> };
export type WidgetSettings<Value, Patch extends object> = {
  endpoint: "spacing" | "appearance";
  parseValue: (input: unknown, companion?: string) => Value | null;
  nextValue: (patch: Patch) => Value | null;
};
const maxWidgets = 100;
const widgetId = (value: unknown): value is string => typeof value === "string"
  && /^[a-zA-Z0-9_-]{1,64}$/u.test(value) && !Object.hasOwn(Object.prototype, value);
const record = (value: unknown): value is Record<string, unknown> => !!value && typeof value === "object" && !Array.isArray(value);
const uncertain = () => new SiteApiError("SITE_RECONCILIATION_REQUIRED", 409);

export function parseWidgetChange<Patch extends object>(body: Record<string, unknown>, parsePatch: () => Patch): WidgetChange<Patch> {
  if (body.confirm !== true) throw new SiteApiError("SITE_PUBLISHED_CONFIRMATION_REQUIRED", 409);
  const revision = siteRevision(body.revision);
  if (typeof body.id !== "number" || !Number.isSafeInteger(body.id) || body.id < 1 || body.id > 999_999_999_999_999) {
    throw new SiteApiError("SITE_INVALID_REQUEST");
  }
  let change: WidgetChange<Patch>;
  if (body.undo === true) change = { revision, undo: true, confirm: true };
  else {
    if (!widgetId(body.widget)) throw new SiteApiError("SITE_INVALID_REQUEST");
    change = { revision, widget: body.widget, ...parsePatch(), confirm: true };
  }
  const allowed = ["connectionId", "connectionVersion", "kind", "id", ...Object.keys(change)];
  if (Object.keys(body).some(key => !allowed.includes(key))) throw new SiteApiError("SITE_INVALID_REQUEST");
  return change;
}

// The companion stores overrides only. An absent key means the theme default.
// Never return the raw WordPress response, even on a failed verification.
function parseState<Value>(input: unknown, session: WordPressRestSession, parse: (value: unknown) => Value | null): WidgetState<Value> | null {
  if (!record(input) || input.version !== 1 || typeof input.revision !== "string" || !/^[a-f0-9]{64}$/u.test(input.revision)
    || typeof input.canUndo !== "boolean" || !record(input.values) || Object.keys(input.values).length > maxWidgets) return null;
  const values: Record<string, Value> = {};
  for (const [widget, raw] of Object.entries(input.values)) {
    if (!widgetId(widget) || session.containsSecret(widget)) return null;
    const value = parse(raw);
    if (value === null) return null;
    values[widget] = value;
  }
  return { version: 1, revision: input.revision, values, canUndo: input.canUndo };
}

function refusal(status: number) {
  switch (status) {
    case 400: return new SiteApiError("SITE_INVALID_REQUEST");
    case 401: return new SiteApiError("SITE_AUTH_FAILED", 401);
    case 403: return new SiteApiError("SITE_PERMISSION_DENIED", 403);
    case 404:
    case 422: return new SiteApiError("SITE_CONTENT_UNSUPPORTED", 422);
    case 409: return new SiteApiError("SITE_CONTENT_CHANGED", 409);
    default: return null;
  }
}

// Values have already been parsed as integers or canonical style objects.
const same = (left: unknown, right: unknown) => JSON.stringify(left) === JSON.stringify(right);
function sameValues(left: Record<string, unknown>, right: Record<string, unknown>) {
  return Object.keys(left).length === Object.keys(right).length && Object.keys(left).every(key => same(left[key], right[key]));
}

// One attempt, including undo. A transport failure after dispatch requires an
// explicit reload. Never send a compensating write to an uncertain revision.
async function applyWidgetChange<Value, Patch extends object>(session: WordPressRestSession, path: string, before: WidgetState<Value>,
  change: WidgetChange<Patch>, editable: Set<string>, settings: WidgetSettings<Value, Patch>) {
  try {
    const response = await session.post(path, change);
    if (response.status !== 200) return refusal(response.status) ?? uncertain();
    const after = parseState(response.data, session, settings.parseValue);
    if (!after || after.revision === before.revision) return uncertain();
    if ("undo" in change) {
      const changed = Object.keys({ ...before.values, ...after.values }).filter(widget => !same(before.values[widget], after.values[widget]));
      if (after.canUndo || changed.length !== 1 || !editable.has(changed[0])) return uncertain();
    } else {
      const expected = { ...before.values }, value = settings.nextValue(change);
      if (value === null) delete expected[change.widget];
      else expected[change.widget] = value;
      if (!after.canUndo || !sameValues(expected, after.values)) return uncertain();
    }
    const readback = await session.get(path);
    const verified = readback.status === 200 && parseState(readback.data, session, settings.parseValue);
    if (!verified || verified.revision !== after.revision || verified.canUndo !== after.canUndo
      || !sameValues(verified.values, after.values)) return uncertain();
    return verified;
  } catch { return uncertain(); }
}

async function readWidgetState<Value, Patch extends object>(session: WordPressRestSession, ref: WordPressContentRef,
  settings: WidgetSettings<Value, Patch>, write?: WidgetWrite<Patch>) {
  const document = await readWordPressContentInSession(session, ref);
  if (document.permissions.publish !== true) return new SiteApiError("SITE_PERMISSION_DENIED", 403);
  if (document.status !== "publish" || document.redacted || !document.url || !document.siteCompanion || !document.elementor
    || !document.editableFields.includes("content")) {
    return new SiteApiError("SITE_CONTENT_UNSUPPORTED", 422);
  }
  // Restrict selection to editable title and editor leaves in this document.
  // The companion also verifies the real widget type and lock under SQL lock.
  const editable = new Set<string>();
  for (const { key } of document.elementor.items) {
    const match = /^([a-zA-Z0-9_-]{1,64}):(?:title|editor|title_text|description_text):\d+$/u.exec(key);
    if (match && widgetId(match[1])) editable.add(match[1]);
  }
  if (!editable.size || write && "widget" in write.change && !editable.has(write.change.widget)) {
    return new SiteApiError("SITE_CONTENT_UNSUPPORTED", 422);
  }
  // Use only the companion version returned by this authenticated read. The
  // same per-version parser protects the proposal, write receipt and readback.
  const parseValue = (value: unknown) => settings.parseValue(value, document.siteCompanion);
  if (write && "widget" in write.change) {
    const next = settings.nextValue(write.change);
    if (next !== null && parseValue(next) === null) return new SiteApiError("SITE_CONTENT_UNSUPPORTED", 422);
  }
  const path = "inrcy-site/v1/" + ref.kind + "/" + ref.id + "/" + settings.endpoint;
  const response = await session.get(path);
  if (response.status !== 200) return refusal(response.status) ?? new SiteApiError("SITE_UNAVAILABLE", 503);
  const before = parseState(response.data, session, parseValue);
  if (!before) return new SiteApiError("SITE_INVALID_RESPONSE", 502);
  return { document, path, editable, before, parseValue };
}

// The suggestion endpoint needs both revisions, but must never get a write
// callback. Read both under the same authenticated session and deadline.
export async function readWidgetSnapshot<Value, Patch extends object>(context: SiteWorkspaceContext, ref: WordPressContentRef,
  signal: AbortSignal, settings: WidgetSettings<Value, Patch>) {
  const options = { signal, interactiveRead: true, knownApiStyle: context.connection.snapshot.apiStyle };
  const state = await withWordPressRestSession(context.credentials, options, session => readWidgetState(session, ref, settings));
  if (state instanceof SiteApiError) throw state;
  return { document: state.document, before: state.before };
}

export async function writeWidgetSettings<Value, Patch extends object>(context: SiteWorkspaceContext, ref: WordPressContentRef,
  signal: AbortSignal, settings: WidgetSettings<Value, Patch>, write: WidgetWrite<Patch>) {
  const result = await withWordPressRestSession(context.credentials, { signal }, async session => {
    const state = await readWidgetState(session, ref, settings, write);
    if (state instanceof SiteApiError) return state;
    const { path, editable, before } = state;
    const { change, beforeWrite } = write;
    if (before.revision !== change.revision) return new SiteApiError("SITE_CONTENT_CHANGED", 409);
    if ("undo" in change ? !before.canUndo : same(before.values[change.widget] ?? null, settings.nextValue(change))) {
      return new SiteApiError("SITE_NOTHING_TO_APPLY", 422);
    }
    if ("widget" in change && !Object.hasOwn(before.values, change.widget) && Object.keys(before.values).length >= maxWidgets) {
      return new SiteApiError("SITE_CONTENT_UNSUPPORTED", 422);
    }
    try { await beforeWrite(); }
    catch (error) { return error instanceof SiteApiError ? error : new SiteApiError("SITE_UNAVAILABLE", 503); }
    signal.throwIfAborted();
    return applyWidgetChange(session, path, before, change, editable, { ...settings, parseValue: state.parseValue });
  });
  // Keep the fixed API errors outside the connector's provider-error sanitizer.
  if (result instanceof SiteApiError) throw result;
  return result;
}
