import "server-only";
import { createHash } from "node:crypto";
import { nativeGatewayPrincipals } from "./nativeGatewayProtocol";
import { nativeGatewayOvhFetch, nativeGatewayOvhSecret, type GatewayOvhPlan } from "./nativeGatewayOvh";
import type { CommonPoolRuntimeObservation } from "./commonSqlPoolContracts";

type Authority = { id: string; resourceKey?: string; identityFingerprint: string; hostingKey: string };
const object = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);
const number = (v: unknown) => Number.isSafeInteger(v) && Number(v) >= 0;
const fail = (): never => { throw Error("SITE_SQL_RUNTIME_CAPACITY_UNAVAILABLE"); };
export function pinnedOvhMetricsEndpoint(value: unknown): URL {
  if (typeof value !== "string") return fail();
  let endpoint: URL; try { endpoint = new URL(value); } catch { return fail(); }
  if (endpoint.protocol !== "https:" || !/^cluster[0-9]+\.mimir\.observability\.ovh\.net$/u.test(endpoint.hostname) || endpoint.port !== "19101"
    || endpoint.username || endpoint.password || endpoint.search || endpoint.hash || endpoint.pathname !== "/") return fail();
  return endpoint;
}
/** Same container-scoped memory+swap curve as OVH Manager; treat it as a conservative RAM upper bound. */
export function parseOvhRuntimeMemory(value: unknown, resourceKey: string, now = Date.now()) {
  if (!object(value) || value.status !== "success" || !object(value.data) || value.data.resultType !== "matrix" || !Array.isArray(value.data.result) || value.data.result.length !== 1) return fail();
  const series = value.data.result[0];
  if (!object(series) || !object(series.metric) || series.metric.__name__ !== "containers_swap" || series.metric.container_name !== resourceKey
    || !Array.isArray(series.values) || series.values.length < 1 || series.values.length > 10) return fail();
  let previous = -Infinity, maximum = 0;
  for (const point of series.values) {
    if (!Array.isArray(point) || point.length !== 2 || typeof point[0] !== "number" || !Number.isFinite(point[0]) || point[0] <= previous || point[0] * 1000 < now - 360000 || point[0] * 1000 > now + 30000
      || typeof point[1] !== "string" || !/^[0-9]+(?:\.0+)?$/u.test(point[1]) || !number(Number(point[1]))) return fail();
    previous = point[0]; maximum = Math.max(maximum, Number(point[1]));
  }
  if (previous * 1000 < now - 180000) return fail();
  return { memoryUsedBytes: maximum, observedAt: new Date(previous * 1000).toISOString(), measurementMode: "provider-memory-plus-swap-five-minute-peak" as const };
}
/** Range-query point timestamps are evaluation times; timestamp(metric) attests the source scrape. */
export function parseOvhRuntimeScrapeTime(value: unknown, resourceKey: string, now = Date.now()) {
  if (!object(value) || value.status !== "success" || !object(value.data) || value.data.resultType !== "matrix" || !Array.isArray(value.data.result) || value.data.result.length !== 1) return fail();
  const series = value.data.result[0];
  if (!object(series) || !object(series.metric) || series.metric.container_name !== resourceKey || series.metric.__name__ !== undefined
    || !Array.isArray(series.values) || series.values.length < 1 || series.values.length > 10) return fail();
  let evaluation = -Infinity, source = -Infinity;
  for (const point of series.values) {
    if (!Array.isArray(point) || point.length !== 2 || typeof point[0] !== "number" || !Number.isFinite(point[0]) || point[0] <= evaluation || point[0] * 1000 < now - 360000 || point[0] * 1000 > now + 30000
      || typeof point[1] !== "string" || !/^[0-9]+(?:\.[0-9]+)?$/u.test(point[1])) return fail();
    const observed = Number(point[1]) * 1000;
    if (!Number.isFinite(observed) || observed < source || observed > point[0] * 1000 + 5000) return fail();
    evaluation = point[0]; source = observed;
  }
  if (evaluation * 1000 < now - 180000 || source < now - 180000 || source > now + 5000) return fail();
  return new Date(source).toISOString();
}
function memoryLimit(resource: unknown) {
  if (!object(resource) || !object(resource.ram) || typeof resource.ram.value !== "number") return fail();
  const unit = { B: 1, KB: 1024, MB: 1048576, GB: 1073741824 }[String(resource.ram.unit)];
  const bytes = resource.ram.value * Number(unit);
  if (!unit || !number(bytes) || bytes < 1) return fail(); return bytes;
}
async function boundedJson(response: Response) {
  if (!response.ok) { void response.body?.cancel().catch(() => {}); return fail(); }
  const reader = response.body?.getReader(); if (!reader) return fail(); const chunks: Uint8Array[] = []; let bytes = 0;
  try { for (;;) { const part = await reader.read(); if (part.done) break; bytes += part.value.byteLength; if (bytes > 1048576) { void reader.cancel().catch(() => {}); return fail(); } chunks.push(part.value); } }
  finally { reader.releaseLock(); }
  try { return JSON.parse(Buffer.concat(chunks).toString("utf8")); } catch { return fail(); }
}
export function createCommonPoolRuntimeMetricsReader(deps: {
  resource(resourceKey: string, signal: AbortSignal): Promise<unknown>;
  token(resourceKey: string, signal: AbortSignal): Promise<unknown>;
  fetcher?: typeof fetch; now?: () => number;
}) {
  const fetcher = deps.fetcher ?? fetch, now = deps.now ?? Date.now;
  return async (authority: Authority, native: Record<string, unknown>, signal: AbortSignal): Promise<CommonPoolRuntimeObservation> => {
    if (typeof authority.resourceKey !== "string" || !/^[a-z0-9][a-z0-9.-]{0,127}$/u.test(authority.resourceKey)) return fail();
    const connections = native.connections;
    if (!object(connections) || !number(connections.used) || !number(connections.limit) || Number(connections.limit) < 1
      || typeof connections.observedAt !== "string" || !Number.isFinite(Date.parse(connections.observedAt)) || Date.parse(connections.observedAt) < now() - 180000 || Date.parse(connections.observedAt) > now() + 30000) return fail();
    const [resource, credentials] = await Promise.all([deps.resource(authority.resourceKey, signal), deps.token(authority.resourceKey, signal)]);
    if (!object(resource) || resource.serviceName !== undefined && resource.serviceName !== authority.resourceKey || !object(credentials) || typeof credentials.token !== "string"
      || credentials.token.length < 16 || credentials.token.length > 16384 || /[\p{C}\s]/u.test(credentials.token)) return fail();
    const endpoint = pinnedOvhMetricsEndpoint(credentials.endpoint), observedNow = now(), expression = `containers_swap{container_name="${authority.resourceKey}"}`;
    const graph = async (query: string) => {
      const url = new URL("/prometheus/api/v1/query_range", endpoint); url.searchParams.set("query", query);
      url.searchParams.set("start", new Date(observedNow - 300000).toISOString()); url.searchParams.set("end", new Date(observedNow).toISOString()); url.searchParams.set("step", "60");
      return boundedJson(await fetcher(url.href, { method: "GET", redirect: "error", credentials: "omit", cache: "no-store", signal: AbortSignal.any([signal, AbortSignal.timeout(15000)]),
        headers: { Accept: "application/json", "Content-Type": "application/x-www-form-urlencoded", Authorization: `Bearer ${credentials.token}` } }));
    };
    const [curve, scrape] = await Promise.all([graph(expression), graph(`timestamp(${expression})`)]);
    const memory = parseOvhRuntimeMemory(curve, authority.resourceKey, now()), sourceObservedAt = parseOvhRuntimeScrapeTime(scrape, authority.resourceKey, now());
    const result = { memoryUsedBytes: memory.memoryUsedBytes, memoryLimitBytes: memoryLimit(resource), connectionsUsed: Number(connections.used), connectionLimit: Number(connections.limit),
      observedAt: new Date(Math.min(Date.parse(memory.observedAt), Date.parse(sourceObservedAt), Date.parse(connections.observedAt))).toISOString() };
    return { ...result, proofHash: createHash("sha256").update(JSON.stringify({ version: 1, purpose: "common_pool_runtime_metrics", authorityId: authority.id,
      resourceKey: authority.resourceKey, authorityFingerprint: authority.identityFingerprint, measurementMode: memory.measurementMode, ...result })).digest("hex") };
  };
}
/** Provider credentials and the temporary graph token stay in the application process. */
export async function readConfiguredCommonPoolRuntimeMetrics(authority: Authority, native: Record<string, unknown>, signal: AbortSignal) {
  const principal = nativeGatewayPrincipals().get(authority.id.toLowerCase());
  if (!principal || principal.resourceKey !== authority.resourceKey || principal.hostingKey !== authority.hostingKey || principal.identityFingerprint !== authority.identityFingerprint) return fail();
  const secret = nativeGatewayOvhSecret(authority.id);
  const get = (resourceKey: string, suffix: string, fields: string[], requestSignal: AbortSignal) => {
    if (resourceKey !== principal.resourceKey || !["", "/metricsToken"].includes(suffix)) return fail();
    const plan: GatewayOvhPlan = { action: "runtime-observation", method: "GET", path: `/hosting/privateDatabase/${resourceKey}${suffix}`, body: null,
      allow404: false, mutation: false, resultFields: fields, fqdn: null, schemaName: null };
    return nativeGatewayOvhFetch(secret, plan, requestSignal);
  };
  return createCommonPoolRuntimeMetricsReader({ resource: (key, s) => get(key, "", ["serviceName", "ram"], s), token: (key, s) => get(key, "/metricsToken", ["endpoint", "token"], s) })(authority, native, signal);
}
