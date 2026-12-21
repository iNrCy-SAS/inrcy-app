import "server-only";
import { SiteApiError } from "./access";
import { supportsWordPressCompanion, withWordPressRestSession, type WordPressCredentials, type WordPressRestSession } from "./wordpress";

export const WORDPRESS_COMPANION_SLUG = "inrcy-site-companion";
const PLUGIN_ID = `${WORDPRESS_COMPANION_SLUG}/${WORDPRESS_COMPANION_SLUG}`;
const PLUGIN_ROUTE = `wp/v2/plugins/${PLUGIN_ID}`;
const FIELDS = "plugin,status,name,author,textdomain,network_only,version";
export type WordPressCompanionAction = "install" | "activate" | "manual" | "active";
type Plugin = { plugin: string; status: "inactive" | "active" | "network-active"; name: string; author: string; textdomain: string; network_only: false; version: string };
type Options = { signal?: AbortSignal; beforeWrite?: () => Promise<void> };
export type WordPressCompanionStatus = {
  action: WordPressCompanionAction;
  widgetUpdate?:true;
  status: "active" | "detected" | "update" | "inactive" | "missing" | "unverified";
};
type Inspection = { action: WordPressCompanionAction; canActivate: boolean; canInstall: boolean; plugin: Plugin | null; absent?: boolean };
const row = (value: unknown): Record<string, unknown> | null => value !== null && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : null;
const directoryAllowed = () => process.env.INRCY_WP_ORG_COMPANION_SLUG === WORDPRESS_COMPANION_SLUG;

/** Fixed plugin identity from WordPress's native unmarked-up plugin record.
 * This is a bounded identity check, not a cryptographic signature assertion. */
function verifiedPlugin(value: unknown): Plugin | null {
  const data = row(value);
  if (!data || data.plugin !== PLUGIN_ID || data.name !== "iNrCy Site Companion" || data.author !== "iNrCy"
    || data.textdomain !== WORDPRESS_COMPANION_SLUG || data.network_only !== false || typeof data.version !== "string"
    || !data.version.trim() || data.version.length > 100 || typeof data.status !== "string" || !["inactive", "active", "network-active"].includes(data.status)) return null;
  return data as Plugin;
}
function knownFailure(status: number) {
  if (status === 401) throw new SiteApiError("SITE_AUTH_FAILED", 401);
  if (status === 403) throw new SiteApiError("SITE_PERMISSION_DENIED", 403);
  throw new SiteApiError("SITE_RECONCILIATION_REQUIRED", 409);
}
async function inspection(session: WordPressRestSession): Promise<Inspection> {
  const fallback: Inspection = { action: "manual", canActivate: false, canInstall: false, plugin: null };
  // Session authentication proves Application Password use. Explicit capabilities
  // are read fresh rather than inferred from a role name or stored connection.
  const identity = await session.get("wp/v2/users/me", { context: "edit", _fields: "id,capabilities,inrcy_site_companion" });
  if (identity.status === 401) throw new SiteApiError("SITE_AUTH_FAILED", 401);
  if (identity.status !== 200) return fallback;
  const user = row(identity.data), caps = row(user?.capabilities);
  const canActivate = caps?.activate_plugins === true && caps.edit_pages === true, canInstall = caps?.install_plugins === true;
  if (!canActivate) return fallback;
  const plugins = await session.get("wp/v2/plugins", { context: "edit", _fields: FIELDS });
  if (plugins.status === 401) throw new SiteApiError("SITE_AUTH_FAILED", 401);
  if (plugins.status !== 200 || !Array.isArray(plugins.data) || plugins.data.length > 1000) return { ...fallback, canActivate, canInstall };
  if (plugins.data.some(value => { const data = row(value); return !data || typeof data.plugin !== "string" || !data.plugin || data.plugin.length > 256; })) return { ...fallback, canActivate, canInstall };
  // A conflicting directory, duplicated name or textdomain never becomes an
  // invitation to install over it or activate a similarly named plugin.
  const candidates = plugins.data.filter(value => {
    const data = row(value);
    return data && (typeof data.plugin === "string" && data.plugin.startsWith(`${WORDPRESS_COMPANION_SLUG}/`)
      || data.name === "iNrCy Site Companion" || data.textdomain === WORDPRESS_COMPANION_SLUG);
  });
  if (candidates.length) {
    const plugin = candidates.length === 1 ? verifiedPlugin(candidates[0]) : null;
    // A plugin-directory row alone never proves that the editor is usable.
    // This GET is repeated after activation, independently of the POST response.
    const action = !plugin || !supportsWordPressCompanion(plugin.version) ? "manual"
      : plugin.status === "inactive" ? "activate"
      : user?.inrcy_site_companion === plugin.version ? "active" : "manual";
    return { action, canActivate, canInstall, plugin };
  }
  return { action: directoryAllowed() && canInstall ? "install" : "manual", canActivate, canInstall, plugin: null, absent:true };
}

async function inSession<T>(credentials: WordPressCredentials, options: Options, operation: (session: WordPressRestSession) => Promise<T>): Promise<T> {
  // The generic connector intentionally sanitizes provider exceptions. Keep our
  // fixed application/authority errors outside its sanitizing catch boundary.
  const result = await withWordPressRestSession(credentials, options, async session => {
    try { return { ok: true as const, value: await operation(session) }; }
    catch (error) { if (error instanceof SiteApiError) return { ok: false as const, error }; throw error; }
  });
  if (!result.ok) throw result.error;
  return result.value;
}

export async function inspectWordPressCompanion(credentials: WordPressCredentials, options: Options = {}): Promise<WordPressCompanionAction> {
  return inSession(credentials, options, async session => session.companionReady ? "active" : (await inspection(session)).action);
}

/** Separate installation rights from the ability to use an active plugin.
 * The optional, read-only namespace check never grants a plugin action.
 * Only fixed states are returned to the browser, never remote plugin metadata. */
export async function wordPressCompanionStatus(credentials: WordPressCredentials, options: Options = {}): Promise<WordPressCompanionStatus> {
  return inSession<WordPressCompanionStatus>(credentials, options, async session => {
    // The current plugin confirms its own version and editing rights on users/me.
    // On the normal path no extra request to the plugins directory is needed.
    if(session.companionReady===true)return {action:"active",status:"active",...(session.companionWidgetUpdate ? {widgetUpdate:true as const} : {})};
    const {action,plugin,canActivate,absent}=await inspection(session);
    if(plugin){
      const version=/^(\d{1,4})\.(\d{1,4})\.(\d{1,4})$/u.exec(plugin.version);
      if(version && (Number(version[1])<1 || Number(version[1])===1 && Number(version[2])<2))return {action,status:"update"};
      if(action==="activate")return {action,status:"inactive"};
      if(action==="active")return {action,status:"active"};
      return {action,status:"unverified"};
    }
    if(absent)return {action,status:"missing"};
    if(!canActivate){
      const result=await session.get("inrcy-elementor/v1",{_fields:"namespace,routes"});
      if(result.status===401)throw new SiteApiError("SITE_AUTH_FAILED",401);
      const data=row(result.data),routes=row(data?.routes);
      const native=row(routes?.["/inrcy-elementor/v1/native-seo/(?P<id>[1-9][0-9]{0,14})"]);
      if(result.status===200 && data?.namespace==="inrcy-elementor/v1" && Array.isArray(native?.methods) && native.methods.includes("POST")){
        return {action,status:"detected"};
      }
    }
    return {action,status:"unverified"};
  });
}

/** No caller-supplied slug, download URL, filesystem path, force or overwrite.
 * Installation stays inactive until its read-back identity has been verified. */
export async function enableWordPressCompanion(credentials: WordPressCredentials, action: "install" | "activate", options: Options = {}): Promise<"active"> {
  return inSession<"active">(credentials, options, async session => {
    if (session.companionReady) return "active";
    let current = await inspection(session);
    if (current.action === "active") return "active";
    if (!current.canActivate || action === "install" && !current.canInstall) throw new SiteApiError("SITE_PERMISSION_DENIED", 403);
    if (current.action !== action || action === "install" && !directoryAllowed()) throw new SiteApiError("SITE_CHANGE_STATE_CONFLICT", 409);
    if (action === "install") {
      await options.beforeWrite?.(); options.signal?.throwIfAborted();
      if (!directoryAllowed()) throw new SiteApiError("SITE_CHANGE_STATE_CONFLICT", 409);
      let installed;
      try { installed = await session.post("wp/v2/plugins", { slug: WORDPRESS_COMPANION_SLUG, status: "inactive" }); }
      catch { throw new SiteApiError("SITE_RECONCILIATION_REQUIRED", 409); }
      if (installed.status < 200 || installed.status >= 300) knownFailure(installed.status);
      const installedPlugin = verifiedPlugin(installed.data);
      if (!installedPlugin || installedPlugin.status !== "inactive" || !supportsWordPressCompanion(installedPlugin.version)) throw new SiteApiError("SITE_RECONCILIATION_REQUIRED", 409);
      current = await inspection(session).catch(() => { throw new SiteApiError("SITE_RECONCILIATION_REQUIRED", 409); });
      if (current.action !== "activate" || current.plugin?.version !== installedPlugin.version) throw new SiteApiError("SITE_RECONCILIATION_REQUIRED", 409);
    }
    const expectedVersion = current.plugin?.version;
    // Re-read before the final authority guard, without retrying a previous
    // write. Changed/mismatched installations require a fresh review.
    const before = await inspection(session);
    if (before.action === "active" && before.plugin?.version === expectedVersion) return "active";
    if (before.action !== "activate" || !before.canActivate || before.plugin?.version !== expectedVersion) throw new SiteApiError("SITE_CHANGE_STATE_CONFLICT", 409);
    await options.beforeWrite?.(); options.signal?.throwIfAborted();
    let activated;
    try { activated = await session.post(PLUGIN_ROUTE, { status: "active" }); }
    catch { throw new SiteApiError("SITE_RECONCILIATION_REQUIRED", 409); }
    if (activated.status < 200 || activated.status >= 300) knownFailure(activated.status);
    const after = await inspection(session).catch(() => { throw new SiteApiError("SITE_RECONCILIATION_REQUIRED", 409); });
    if (after.action !== "active" || after.plugin?.version !== expectedVersion) throw new SiteApiError("SITE_RECONCILIATION_REQUIRED", 409);
    return "active";
  });
}
