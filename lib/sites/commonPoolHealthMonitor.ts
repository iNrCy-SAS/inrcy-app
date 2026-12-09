import "server-only";
import { siteAdminDatabase as supabaseAdmin } from "./siteAdminDatabase";
import { ADMIN_USER_IDS } from "@/lib/roles";
import { insertNotificationOnce } from "@/lib/notificationWriter";
import { poolHealthAdminRecipientIds, runPoolHealthMonitorWith, type PoolIncidentObservation } from "./commonPoolHealthAlerts";
import { evaluateCommonPoolHealth, parseCommonPoolHealthIncident, parseCommonPoolHealthSnapshot, type PoolHealthFinding, type PoolHealthIncident, type PoolHealthReport } from "./commonPoolHealthPolicy";
import { refreshTechnicalTlsInventory } from "./sslMonitor";

const INCIDENT_FIELDS = "id,incident_key,code,resource_key,severity,state,episode,opened_at,last_seen_at,resolved_at";
const object = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);
async function rpc(name: string, args: Record<string, unknown> = {}) {
  const { data, error } = await supabaseAdmin.rpc(name, args).abortSignal(AbortSignal.timeout(15_000));
  if (error) throw Error("SITE_SQL_HEALTH_STORAGE_UNAVAILABLE");
  return data as unknown;
}
async function readSnapshot() { return parseCommonPoolHealthSnapshot(await rpc("site_sql_pool_status")); }
async function readIncidents(): Promise<PoolHealthIncident[]> {
  // Keep resolved episodes too: an interrupted recovery notice must not expire before retry.
  const { data, error } = await supabaseAdmin.from("site_sql_pool_incidents").select(INCIDENT_FIELDS)
    .order("last_seen_at", { ascending: false }).limit(501).abortSignal(AbortSignal.timeout(15_000));
  if (error || !Array.isArray(data) || data.length > 500) throw Error("SITE_SQL_HEALTH_STORAGE_UNAVAILABLE");
  return data.map(parseCommonPoolHealthIncident);
}
async function adminRecipientIds(): Promise<string[]> {
  const { data, error } = await supabaseAdmin.from("profiles").select("user_id,role").eq("role", "admin").limit(100).abortSignal(AbortSignal.timeout(15_000));
  if (error) throw Error("SITE_SQL_HEALTH_RECIPIENTS_UNAVAILABLE");
  return poolHealthAdminRecipientIds(data ?? [], ADMIN_USER_IDS);
}
function parseObservation(value: unknown): PoolIncidentObservation | null {
  if (value === null) return null;
  if (!object(value) || typeof value.id !== "string" || !/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/iu.test(value.id)
    || !Number.isSafeInteger(value.episode) || Number(value.episode) < 1 || !["open", "resolved"].includes(String(value.state))
    || !["warning", "critical"].includes(String(value.severity)) || !["opened", "escalated", "resolved", "unchanged"].includes(String(value.transition))) throw Error("SITE_SQL_HEALTH_INVALID_RESPONSE");
  return { id: value.id, episode: Number(value.episode), state: value.state as "open" | "resolved", severity: value.severity as "warning" | "critical", transition: value.transition as PoolIncidentObservation["transition"] };
}
async function observe(finding: PoolHealthFinding) {
  return parseObservation(await rpc("site_sql_pool_incident_observe", { p_key: finding.key, p_code: finding.code, p_resource_key: finding.resourceKey, p_severity: finding.severity, p_active: finding.active, p_details: finding.details }));
}

/** Internal cron entry point; no WCD call and no email send. An outage in one pair cannot stop the other checks. */
export async function runCommonPoolHealthMonitor() {
  // A failed probe must not overwrite old evidence with a fabricated healthy observation.
  // SQL freshness/expiry remains authoritative even if this bounded pass is interrupted.
  await refreshTechnicalTlsInventory().catch(() => undefined);
  return runPoolHealthMonitorWith({ readSnapshot, readIncidents, adminRecipientIds, observe, insertNotification: insertNotificationOnce,
    heartbeat: async () => { await rpc("site_sql_pool_monitor_heartbeat"); } });
}

export type CommonPoolHealthAdminState = { ok: true; accountId: string; report: PoolHealthReport; incidents: PoolHealthIncident[]; backupVerification: "not_established"; measurementSource: "native_direct"; providerQuotaUsage: "indicative_delayed" };
/** Read-only snapshot. Authorization is enforced by the admin-only route before this call. */
export async function readCommonPoolHealthAdminState(accountId: string): Promise<CommonPoolHealthAdminState> {
  const [snapshot, incidents] = await Promise.all([readSnapshot(), readIncidents()]);
  const report = evaluateCommonPoolHealth(snapshot, { previous: incidents });
  return { ok: true, accountId, report: { ...report, findings: report.findings.filter(f => f.active) }, incidents: incidents.filter(i => i.state === "open"), backupVerification: "not_established", measurementSource: "native_direct", providerQuotaUsage: "indicative_delayed" };
}
