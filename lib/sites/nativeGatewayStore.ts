import "server-only";
import { siteAdminDatabase as supabaseAdmin } from "./siteAdminDatabase";
import { NativeGatewayError, gatewayObject, gatewayUuid, type NativeGatewayEnvelope, type NativeGatewayLease } from "./nativeGatewayProtocol";
import type { GatewayOvhAuthority, GatewayOvhSlot } from "./nativeGatewayOvh";
export type GatewayPool = { id: string; technical_url: string; qualification_status: string; qualification_revision: number; qualification_fingerprint: string | null; version: number };
export type GatewayClaim = { id: string; claimed: boolean; state: "processing" | "completed" | "unknown"; result: unknown };
const deadline = () => AbortSignal.timeout(15_000);
export async function nativeGatewayRpc(name: string, args: Record<string, unknown>) {
  const { data, error } = await supabaseAdmin.rpc(name, args).abortSignal(deadline());
  if (error) {
    const code = typeof error.message === "string" && /^SITE_SQL_[A-Z_]{3,100}$/u.test(error.message) ? error.message : "SITE_SQL_GATEWAY_STORAGE_UNAVAILABLE";
    throw new NativeGatewayError(code, code.endsWith("UNAVAILABLE") ? 503 : 409);
  }
  return data as unknown;
}
export const gatewayLeaseArgs = (authorityId: string, lease: NativeGatewayLease) => ({ p_authority_id: authorityId, p_slot_id: lease.slotId, p_epoch: lease.lease.epoch, p_fence: lease.lease.leaseId, p_expected_version: lease.lease.jobVersion });
export async function nativeGatewayAuthority(authorityId: string): Promise<GatewayOvhAuthority> {
  const { data, error } = await supabaseAdmin.from("site_sql_authorities").select("id,state,namespace_mode,identity_fingerprint,control_principal_hash,host,port,resource_key,hosting_key,tls_verified").eq("id", authorityId).abortSignal(deadline()).maybeSingle();
  if (error || !data || data.id !== authorityId || data.state !== "verified" || data.tls_verified !== true || data.namespace_mode !== "database_per_site" || typeof data.hosting_key !== "string") throw new NativeGatewayError("SITE_SQL_GATEWAY_SCOPE_REJECTED");
  // This is the entire authority DTO; never include secret refs or other resources.
  return { id: data.id, state: "verified", namespace_mode: "database_per_site", identity_fingerprint: data.identity_fingerprint, control_principal_hash: data.control_principal_hash, host: data.host, port: data.port, resource_key: data.resource_key, hosting_key: data.hosting_key };
}
export async function nativeGatewayManagedSlots(authorityId: string) {
  const { data, error } = await supabaseAdmin.from("site_sql_pool_slots").select("id,operation_id,schema_name,phase,budget_bytes,table_budget").eq("authority_id", authorityId).limit(1001).abortSignal(deadline());
  if (error || !Array.isArray(data) || data.length > 1000) throw new NativeGatewayError("SITE_SQL_GATEWAY_REGISTRY_UNAVAILABLE", 503);
  return data.map(r => ({ id: r.id, operation_id: r.operation_id, schema_name: r.schema_name, phase: r.phase, budget_bytes: r.budget_bytes, table_budget: r.table_budget }));
}
function parsedLease(data: unknown, authorityId: string, lease: NativeGatewayLease): GatewayOvhSlot {
  if (!gatewayObject(data) || data.id !== lease.slotId || data.authority_id !== authorityId || data.fence !== lease.lease.leaseId || data.epoch !== lease.lease.epoch || data.version !== lease.lease.jobVersion || Date.parse(String(data.lease_expires_at)) !== Date.parse(lease.lease.expiresAt)) throw new NativeGatewayError("SITE_SQL_LEASE_CONFLICT", 409);
  return data as unknown as GatewayOvhSlot;
}
export async function nativeGatewayAssertLease(authorityId: string, lease: NativeGatewayLease, mutation = false): Promise<GatewayOvhSlot> {
  return parsedLease(await nativeGatewayRpc("site_native_gateway_assert_lease", { ...gatewayLeaseArgs(authorityId, lease), p_mutation: mutation }), authorityId, lease);
}
export async function nativeGatewayAssertQualificationLease(authorityId: string, lease: NativeGatewayLease): Promise<GatewayOvhSlot> {
  return parsedLease(await nativeGatewayRpc("site_native_gateway_assert_qualification_lease", gatewayLeaseArgs(authorityId, lease)), authorityId, lease);
}
export async function nativeGatewayPool(slot: GatewayOvhSlot): Promise<GatewayPool> {
  if (!gatewayUuid(slot.pool_id)) throw new NativeGatewayError("SITE_SQL_GATEWAY_SCOPE_REJECTED");
  const { data, error } = await supabaseAdmin.from("site_wordpress_pool").select("id,technical_url,qualification_status,qualification_revision,qualification_fingerprint,version").eq("id", slot.pool_id).abortSignal(deadline()).maybeSingle();
  if (error || !data || data.id !== slot.pool_id || data.technical_url !== slot.placement?.technicalUrl) throw new NativeGatewayError("SITE_SQL_GATEWAY_SCOPE_REJECTED");
  return data;
}
export async function nativeGatewayRoute(slot: GatewayOvhSlot) {
  const { data, error } = await supabaseAdmin.from("site_wordpress_pool_routes").select("pool_id,technical_url,qualification_revision,ovh_service_name,document_root,base_identity,installation_fingerprint,verified_at").eq("pool_id", slot.pool_id).abortSignal(deadline()).maybeSingle();
  if (error || data && (data.pool_id !== slot.pool_id || data.technical_url !== slot.placement?.technicalUrl || data.ovh_service_name !== slot.placement?.hostingKey)) throw new NativeGatewayError("SITE_SQL_GATEWAY_SCOPE_REJECTED");
  return data;
}
export async function nativeGatewayBegin(envelope: NativeGatewayEnvelope, requestHash: string, effectKey: string, payloadHash: string, slotId: string | null): Promise<GatewayClaim> {
  const data = await nativeGatewayRpc("site_native_gateway_begin", { p_authority_id: envelope.authorityId, p_request_id: envelope.requestId, p_request_hash: requestHash, p_effect_key: effectKey, p_payload_hash: payloadHash, p_operation: envelope.operation, p_slot_id: slotId });
  if (!gatewayObject(data) || !gatewayUuid(data.id) || typeof data.claimed !== "boolean" || !["processing", "completed", "unknown"].includes(String(data.state))) throw new NativeGatewayError("SITE_SQL_GATEWAY_INVALID_RESPONSE", 503);
  return data as unknown as GatewayClaim;
}
export async function nativeGatewayFinish(authorityId: string, effectId: string, state: "completed" | "unknown", result: unknown = null) {
  if (await nativeGatewayRpc("site_native_gateway_finish", { p_authority_id: authorityId, p_effect_id: effectId, p_state: state, p_result: result }) !== true) throw new NativeGatewayError("SITE_SQL_GATEWAY_OUTCOME_UNKNOWN", 503);
}
export async function nativeGatewayTaskOwned(authorityId: string, slot: GatewayOvhSlot, taskId: number) {
  const { data, error } = await supabaseAdmin.from("site_native_gateway_effects").select("result").eq("authority_id", authorityId).eq("slot_id", slot.id).eq("operation", "ovh").eq("state", "completed").limit(100).abortSignal(deadline());
  if (error || !Array.isArray(data)) throw new NativeGatewayError("SITE_SQL_GATEWAY_SCOPE_REJECTED");
  if (!data.some(r => gatewayObject(r.result) && (r.result.id === taskId || r.result.taskId === taskId))
    && await nativeGatewayRpc("site_ssl_task_owned", { p_authority_id: authorityId, p_slot_id: slot.id, p_task_id: taskId }) !== true) throw new NativeGatewayError("SITE_SQL_GATEWAY_SCOPE_REJECTED");
}
export async function nativeGatewayPeek(authorityId: string, effectKey: string) {
  const { data, error } = await supabaseAdmin.from("site_native_gateway_effects").select("id,payload_hash,operation,slot_id,state,result").eq("authority_id", authorityId).eq("effect_key", effectKey).abortSignal(deadline()).maybeSingle();
  if (error) throw new NativeGatewayError("SITE_SQL_GATEWAY_STORAGE_UNAVAILABLE", 503);
  return data;
}
