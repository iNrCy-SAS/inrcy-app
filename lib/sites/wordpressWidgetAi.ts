import "server-only";
import { aiGenerateJSON } from "@/lib/aiGatewayClient";
import { createAiOperationBudget } from "@/lib/aiGatewayPolicy";
import { createHash } from "node:crypto";
import { readSiteBody, requireSiteAccess, requireSiteMutation, SiteApiError, siteJson } from "@/lib/sites/access";
import { SITE_EDIT_CREDITS } from "@/lib/sites/siteCreditPricing";
import { siteEditOperation } from "@/lib/sites/siteEditAllowance";
import { siteWordPressTable } from "@/lib/sites/siteWordPressStorage";
import { resolveWorkspaceConnection, revalidateWorkspaceContext, siteContentId, siteContentKind, siteRevision, workspaceError, workspaceTarget, type SiteWorkspaceContext } from "./workspaceAccess";
import { loadWordPressAiProfile } from "./siteImprovementAi";
import type { WordPressContentDocument, WordPressContentRef } from "./wordpressContent";
import { wordPressElementorAiSnapshot, wordPressElementorAiTextSupported } from "./wordpressElementorAiCapabilities";
import { styleWidgetId } from "./wordpressWidgetStyle";


type Operation = "spacing" | "appearance";
const digest = (input: unknown) => createHash("sha256").update(JSON.stringify(input)).digest("hex");
const widgetId = (id: unknown): id is string => typeof id === "string" && /^[A-Za-z0-9_-]{1,64}$/u.test(id)
  && !Object.hasOwn(Object.prototype, id);
export const invalidWidgetResponse = () => new SiteApiError("SITE_AI_INVALID_RESPONSE", 502);
export const noChange = () => new SiteApiError("SITE_NOTHING_TO_APPLY", 422);
const normalize = (text: string) => text.normalize("NFKD").toLowerCase().replace(/\p{M}/gu, "")
  .replace(/[^\p{L}\p{N}]+/gu, " ").trim();
const includes = (text: string, label: string) => (" " + text + " ").includes(" " + label + " ");

function widgetDirection(body: Record<string, unknown>, operation: Operation) {
  const { requestId, instruction, locale, selected, collisions } = body;
  const allowed = ["connectionId", "connectionVersion", "kind", "id", "revision", "requestId", "instruction", "locale", "selected", "collisions"];
  if (Object.keys(body).some(key => !allowed.includes(key)) || typeof body.id !== "number" || body.id > 999_999_999_999_999
    || typeof requestId !== "string" || !/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu.test(requestId)
    || typeof locale !== "string" || !/^[a-z]{2}(?:-[a-z]{2})?$/iu.test(locale)
    || typeof instruction !== "string" || !instruction.trim() || instruction.length > 2000
    || /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f<>]|^\s*\[/u.test(instruction)
    || selected !== null && !widgetId(selected) || !Array.isArray(collisions) || collisions.length > (operation === "spacing" ? 12 : 0)
    || !collisions.every(widgetId) || new Set(collisions).size !== collisions.length) throw new SiteApiError("SITE_INVALID_REQUEST");
  return { operation, requestId: requestId.toLowerCase(), instruction: instruction.trim(), locale, selected, collisions };
}
type Direction = ReturnType<typeof widgetDirection>;

/** Join fragments within a field, never across title and description. The
 * browser supplies no labels and the operation applies to the whole widget. */
function widgetTarget(document: WordPressContentDocument, direction: Direction) {
  if (document.permissions.publish !== true) throw new SiteApiError("SITE_PERMISSION_DENIED", 403);
  const snapshot = wordPressElementorAiSnapshot(document);
  if (document.status !== "publish" || !document.url || document.redacted || !document.siteCompanion || !snapshot) {
    throw new SiteApiError("SITE_CONTENT_UNSUPPORTED", 422);
  }
  const groups = new Map<string, { fields: Map<string, Map<number, string>>; invalid: boolean; widgetType?: string }>();
  for (const { key, text, widgetType } of snapshot.items) {
    const [id, kind, fragment] = key.split(":");
    if (!styleWidgetId(key, document.siteCompanion, widgetType)) continue;
    let group = groups.get(id);
    if (!group) { group = { fields: new Map(), invalid: false, widgetType }; groups.set(id, group); }
    if (group.widgetType !== widgetType) group.invalid = true;
    const parts = group.fields.get(kind) ?? new Map<number, string>();
    const index = Number(fragment);
    if (!Number.isSafeInteger(index) || parts.has(index) || !wordPressElementorAiTextSupported(text)) group.invalid = true;
    parts.set(index, text);
    group.fields.set(kind, parts);
  }
  const widgets = [];
  for (const [id, { fields, invalid, widgetType }] of groups) {
    if (invalid || fields.size > 1 && (fields.has("editor") || fields.has("title") && widgetType !== "call-to-action")) continue;
    const labels = [];
    for (const [kind, parts] of fields) {
      const text = [...parts].sort(([a], [b]) => a - b).map(([, part]) => part).join(" ");
      const label = normalize(text);
      if (label) labels.push({ kind, text, label });
    }
    if (labels.length) widgets.push({ id, labels });
  }
  const { instruction, collisions, selected } = direction;
  const quotes = [...instruction.matchAll(/[«“"「]([^»”"」\n]+)[»”"」]/gu)].map(match => normalize(match[1]));
  const request = normalize(instruction);
  // An explicit quote wins over an accidental click on the text underneath.
  // An unknown or duplicated quotation cannot silently fall back to that click.
  const matches = (label: string) => quotes.length ? quotes.some(quote => includes(label, quote))
    : label.length >= 5 && label.includes(" ") && includes(request, label);
  const named = widgets.filter(w => w.labels.some(field => matches(field.label)));
  const clicked = widgets.find(w => w.id === selected);
  const overlapping = widgets.filter(w => collisions.includes(w.id));
  let target = named[0];
  if (quotes.length || named.length) {
    if (named.length !== 1) throw noChange();
    if (quotes.some(quote => quote.length < 5 || !target.labels.some(field => includes(field.label, quote)))) throw noChange();
    if (!quotes.length && direction.operation === "appearance" && selected !== null && target !== clicked) throw noChange();
  } else if (clicked && (!overlapping.length || overlapping.includes(clicked))) {
    target = clicked;
  } else if (overlapping.length === 1 && (!clicked || widgets.indexOf(clicked) === widgets.indexOf(overlapping[0]) + 1)) {
    target = overlapping[0];
  } else throw noChange();
  const field = target.labels.find(item => matches(item.label)) ?? target.labels.find(item => item.kind === "title_text") ?? target.labels[0];
  return { widget: target.id, kind: field.kind.split("__")[0], label: field.text.slice(0, 240),
    quoted: !!named.length, selected: target === clicked, collision: overlapping.includes(target) };
}

export type WidgetContext<Value> = {
  accountId: string; direction: Direction; target: ReturnType<typeof widgetTarget>; current: Value | undefined;
  siteCompanion?: string;
  signal: AbortSignal; beforeProvider: () => Promise<void>;
};

export async function askWidgetModel<Value>(
  { accountId, direction, target, signal, beforeProvider }: WidgetContext<Value>,
  field: "gap" | "style", schema: Record<string, unknown>, system: string, context: Record<string, unknown>,
) {
  const { preferences } = await loadWordPressAiProfile(accountId);
  const input = JSON.stringify({ locale: direction.locale, instruction: direction.instruction, target, ...context });
  await beforeProvider();
  signal.throwIfAborted();
  let output: Record<string, unknown>;
  try {
    output = await aiGenerateJSON<typeof output>({
      accountId, feature: "sites.improve", engine: preferences.engine, budget: createAiOperationBudget("sites.improve"),
      maxOutputTokens: 260, timeoutMs: 20000, retries: 0, input,
      system: system + "\nLe réglage s’applique au bloc entier, y compris toutes les lignes d’une liste. Les liens, icônes et images restent inchangés.",
      responseSchema: { name: field === "gap" ? "inrcy_wordpress_spacing_v1" : "inrcy_wordpress_appearance_v1", strict: true, schema: {
        type: "object", additionalProperties: false, required: ["widget", field], properties: {
          widget: { type: ["string", "null"], enum: [target.widget, null] },
          [field]: schema,
        },
      } },
    });
  } catch { throw new SiteApiError("SITE_AI_UNAVAILABLE", 503); }
  signal.throwIfAborted();
  if (!output || typeof output !== "object" || Array.isArray(output) || Object.keys(output).length !== 2
    || !Object.hasOwn(output, "widget") || !Object.hasOwn(output, field)) throw invalidWidgetResponse();
  if (output.widget === null && output[field] === null) throw noChange();
  if (output.widget !== target.widget || output[field] == null) throw invalidWidgetResponse();
  return output[field];
}

type ReadSnapshot<Value> = (context: SiteWorkspaceContext, ref: WordPressContentRef, signal: AbortSignal) =>
  Promise<{ document: WordPressContentDocument; state: { revision: string; values: Record<string, Value> } }>;

/** Proposal only. Publication requires a separate, explicit confirmation and
 * the reviewed companion revision. No write operation is provided to the model. */
export async function requestWidgetSuggestion<Value>(
  request: Request, operation: Operation, readSnapshot: ReadSnapshot<Value>,
  suggest: (context: WidgetContext<Value>) => Promise<{ widget: string; gap: number } | { widget: string; style: Value }>,
) {
  let release: (() => Promise<unknown>) | undefined;
  try {
    const access = await requireSiteAccess(request);
    const limited = await requireSiteMutation(request, access);
    if (limited) return limited;
    const body = await readSiteBody(request, 12288);
    const direction = widgetDirection(body, operation);
    const ref = { kind: siteContentKind(body.kind), id: siteContentId(body.id) };
    const revision = siteRevision(body.revision);
    const context = await resolveWorkspaceConnection(access, workspaceTarget(body));
    const guard = async () => {
      request.signal.throwIfAborted();
      await revalidateWorkspaceContext(request, context);
      const active = await siteWordPressTable(access.accountId, "changes").select("id").eq("account_id", access.accountId)
        .eq("site_url", context.siteUrl).eq("content_kind", ref.kind).eq("content_id", ref.id).in("status", ["applying", "reconcile_required"]).limit(1);
      if (active.error || !Array.isArray(active.data)) throw new SiteApiError("SITE_STORAGE_UNAVAILABLE", 503);
      if (active.data.length) throw new SiteApiError("SITE_RECONCILIATION_REQUIRED", 409);
      request.signal.throwIfAborted();
    };
    const readTarget = async () => {
      const { document, state } = await readSnapshot(context, ref, request.signal);
      if (document.revision !== revision || document.id !== ref.id || document.kind !== ref.kind) throw new SiteApiError("SITE_CONTENT_CHANGED", 409);
      return { target: widgetTarget(document, direction), state, siteCompanion: document.siteCompanion };
    };
    const { target, state, siteCompanion } = await readTarget();
    const current = state.values[target.widget];
    if (current === undefined && Object.keys(state.values).length >= 100) throw new SiteApiError("SITE_CONTENT_UNSUPPORTED", 422);
    const identity = ["wp-" + operation + "-v1", access.accountId, access.actorId, context.connection.id, context.connection.version, direction.requestId];
    const fingerprint = digest(identity);
    const key = [fingerprint.slice(0, 8), fingerprint.slice(8, 12), "8" + fingerprint.slice(13, 16), "8" + fingerprint.slice(17, 20), fingerprint.slice(20, 32)].join("-");
    const hash = digest([identity, ref, revision, state.revision, direction]);
    const beforeProvider = async () => {
      await guard();
      const reservation = await siteEditOperation(access, key, hash, "reserve", SITE_EDIT_CREDITS);
      if (!reservation.claimed || reservation.state !== "reserved") throw new SiteApiError("SITE_CHANGE_STATE_CONFLICT", 409);
      release = () => siteEditOperation(access, key, hash, "release", SITE_EDIT_CREDITS);
    };
    const proposal = await suggest({ accountId: access.accountId, direction, target, current, siteCompanion, signal: request.signal, beforeProvider });
    await revalidateWorkspaceContext(request, context);
    const refreshed = await readTarget();
    if (refreshed.siteCompanion !== siteCompanion || refreshed.target.widget !== proposal.widget || refreshed.state.revision !== state.revision
      || JSON.stringify(refreshed.state.values[proposal.widget]) !== JSON.stringify(current)) throw new SiteApiError("SITE_CONTENT_CHANGED", 409);
    await guard();
    release = undefined;
    const completed = await siteEditOperation(access, key, hash, "complete", SITE_EDIT_CREDITS);
    if (completed.state !== "completed") throw new SiteApiError("SITE_STORAGE_UNAVAILABLE", 503);
    return siteJson({ ok: true, accountId: access.accountId, settingsRevision: state.revision, ...proposal });
  } catch (error) {
    if (release) try { await release(); } catch (accountingError) { return workspaceError(accountingError); }
    return workspaceError(error);
  }
}
