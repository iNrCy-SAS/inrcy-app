import "server-only";
import { createHash } from "node:crypto";
import { WordPressConnectorError, withWordPressRestSession, type WordPressRestSession } from "./wordpress";
import { readWordPressContentInSession, WordPressContentError } from "./wordpressContent";
import type { SiteWorkspaceContext } from "./workspaceAccess";

type PageCommand = {
  id: number;
  operation: "trash" | "restore";
  expectedRevision: string;
  confirm: true;
};
type PageState = {
  id: number;
  status: "publish" | "draft" | "trash";
  revision: string;
  fingerprint: string;
};
const digest = (value: unknown): value is string => typeof value === "string" && /^[a-f0-9]{64}$/u.test(value);
const conflict = () => new WordPressContentError("WP_CONTENT_REVISION_CONFLICT");
const uncertain = (id: number) => new WordPressContentError("WP_CONTENT_VERIFICATION_FAILED", "applied-unverified", id);

function stateOf(value: unknown, id: number): PageState {
  const row = value as Partial<PageState> & { ok?: unknown; deleted?: unknown } | null;
  if (!row || row.ok !== true || row.id !== id || row.deleted !== undefined
    || !digest(row.revision) || !digest(row.fingerprint)
    || row.status !== "publish" && row.status !== "draft" && row.status !== "trash") {
    throw new WordPressContentError("WP_CONTENT_INVALID_RESPONSE");
  }
  return { id, status: row.status, revision: row.revision, fingerprint: row.fingerprint };
}

// Only a successfully verified trash operation gives the caller this revision.
// It binds the undo action to the same account, actor, connection and trash cycle.
function undoRevision(context: SiteWorkspaceContext, state: PageState) {
  return createHash("sha256").update(JSON.stringify([
    "wp-page-trash-v1", context.accountId, context.actorId, context.connection.id,
    context.connection.version, context.siteUrl, state.id, state.revision,
  ])).digest("hex");
}

function reject(status: number) {
  if (status === 401 || status === 403) throw new WordPressConnectorError(status === 401 ? "WP_AUTH_FAILED" : "WP_PERMISSION_DENIED");
  if (status === 409) throw conflict();
  if (status === 404 || status === 422) throw new WordPressContentError("WP_CONTENT_FIELD_UNAVAILABLE");
}

async function readState(session: WordPressRestSession, path: string, id: number) {
  const response = await session.get(path);
  reject(response.status);
  if (response.status !== 200) throw new WordPressContentError("WP_CONTENT_INVALID_RESPONSE");
  return stateOf(response.data, id);
}

/** Never fall back to core DELETE. Only Companion can check site roles and
 * trash retention on the WordPress host immediately before the transition. */
export async function changeWordPressPageTrash(context: SiteWorkspaceContext, command: PageCommand,
  signal: AbortSignal, beforeWrite: () => Promise<void>) {
  const { operation, id, expectedRevision } = command;
  if (!Number.isSafeInteger(id) || id < 1 || id > 999_999_999_999_999 || !digest(expectedRevision)
    || command.confirm !== true || operation !== "trash" && operation !== "restore") {
    throw new WordPressContentError("WP_CONTENT_INVALID_INPUT");
  }
  const path = `inrcy-elementor/v1/pages/${id}/trash`;
  const ref = { kind: "pages" as const, id };
  let guardError: unknown;
  try {
    return await withWordPressRestSession(context.credentials, { signal }, async session => {
      if (session.siteUrl !== context.siteUrl || session.capabilities.editPages !== true || session.capabilities.deletePages !== true) {
        throw new WordPressConnectorError("WP_PERMISSION_DENIED");
      }
      // Capture the server revision first. A concurrent change during the
      // content read or final account checks then fails the remote comparison.
      const before = await readState(session, path, id);
      if (operation === "trash") {
        if (before.status === "trash") throw conflict();
        const document = await readWordPressContentInSession(session, ref);
        if (document.status !== before.status || document.revision !== expectedRevision) throw conflict();
        if (!document.siteCompanion || Number(document.siteCompanion.split(".")[1]) < 2) {
          throw new WordPressContentError("WP_CONTENT_FIELD_UNAVAILABLE");
        }
      } else if (before.status !== "trash" || undoRevision(context, before) !== expectedRevision) {
        throw conflict();
      }
      try { await beforeWrite(); }
      catch (error) { guardError = error; throw error; }
      signal.throwIfAborted();
      let response;
      try { response = await session.post(path, { operation, revision: before.revision, confirm: true }); }
      catch { throw new WordPressContentError("WP_CONTENT_WRITE_OUTCOME_UNKNOWN", "unknown", id); }
      if (response.status !== 200) {
        // After dispatch a proxy error or unrecognized refusal does not prove
        // that WordPress skipped the write. Only known refusals precede it.
        const code = (response.data as { code?: unknown } | null)?.code;
        if (response.status === 401 || response.status === 403
          || response.status === 409 && (code === "inrcy_page_trash_conflict" || code === "inrcy_page_trash_busy")
          || response.status === 422 && (code === "inrcy_page_trash_protected" || code === "inrcy_page_trash_disabled")) {
          reject(response.status);
        }
        throw uncertain(id);
      }
      try {
        const status = operation === "trash" ? "trash" : "draft";
        const ack = stateOf(response.data, id);
        if (ack.status !== status || ack.revision === before.revision || ack.fingerprint !== before.fingerprint) throw uncertain(id);
        const after = await readState(session, path, id);
        if (after.status !== status || after.revision !== ack.revision || after.fingerprint !== before.fingerprint) throw uncertain(id);
        const document = await readWordPressContentInSession(session, ref);
        if (document.status !== status) throw uncertain(id);
        return { ...ref, status, previousStatus: before.status, verified: true as const,
          revision: status === "trash" ? undoRevision(context, after) : document.revision };
      } catch { throw uncertain(id); }
    });
  } catch (error) { throw guardError ?? error; }
}
