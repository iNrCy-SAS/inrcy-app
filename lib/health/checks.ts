import "server-only";

import nodemailer from "nodemailer";
import { Redis } from "@upstash/redis";
import { requireEnv, optionalEnv } from "@/lib/env";
import { supabaseAdmin } from "@/lib/supabaseAdmin";
import { shouldBypassUpstashInCurrentEnv } from "@/lib/upstashMode";
import { kvFailureCode } from "@/lib/observability/dependencyErrors";
import { stripeGet } from "@/lib/stripeRest";
import { buildMediaPipelineCertificationSnapshot } from "@/lib/mediaPipelineCertification";
import { verifySmtpWithHandshakeRetry } from "@/lib/health/smtpRetryPolicy";
import {
  assertTxSmtpCircuitClosed,
  clearTxSmtpCircuit,
  openTxSmtpCircuit,
  isTxSmtpAuthenticationFailure,
  isTxSmtpCircuitOpenError,
} from "@/lib/txSmtpCircuit";
import { canUseTxResendFallback, readTxResendFallbackQuotaStatus, verifyTxResendFallback } from "@/lib/txResend";

export type HealthCheckName =
  | "supabase"
  | "kv"
  | "stripe"
  | "smtp"
  | "media_pipeline";

export type HealthCheckResult = {
  ok: boolean;
  ms: number | null;
  skipped?: boolean;
  error?: string | null;
  warning?: string | null;
  details?: Readonly<Record<string, string | number | boolean | null>>;
};

export type DeepHealthReport = {
  ok: boolean;
  ts: string;
  version: string | null;
  total_ms: number;
  checks: Record<HealthCheckName, HealthCheckResult>;
};

type GlobalWithHealthRedis = typeof globalThis & {
  __inrcy_health_redis?: Redis;
};

function getVersion() {
  return (
    process.env.VERCEL_GIT_COMMIT_SHA ||
    process.env.NEXT_PUBLIC_COMMIT_SHA ||
    null
  );
}

function normalizeError(error: unknown) {
  if (error instanceof Error) return error.message;
  return String(error || "unknown_error");
}

async function timeCheck(fn: () => Promise<void>): Promise<HealthCheckResult> {
  const t0 = Date.now();
  try {
    await fn();
    return { ok: true, ms: Date.now() - t0, error: null };
  } catch (error) {
    return {
      ok: false,
      ms: Date.now() - t0,
      error: normalizeError(error),
    };
  }
}

function getRedis() {
  const url = requireEnv("KV_REST_API_URL");
  const token = requireEnv("KV_REST_API_TOKEN");
  const g = globalThis as GlobalWithHealthRedis;
  if (!g.__inrcy_health_redis) {
    g.__inrcy_health_redis = new Redis({ url, token, retry: { retries: 0 }, signal: () => AbortSignal.timeout(2500) });
  }
  return g.__inrcy_health_redis as Redis;
}

function canCheckSmtp() {
  return Boolean(
    process.env.TX_SMTP_HOST &&
      process.env.TX_SMTP_PORT &&
      process.env.TX_SMTP_USER &&
      process.env.TX_SMTP_PASS
  );
}

async function probeTable(table: string, columns = "*") {
  const { error, status } = await supabaseAdmin.from(table).select(columns, { head: true }).limit(1);
  if (error) throw new Error(`table_${table}:${error.message}`);
  // PostgREST JS maps a bodyless 404 on HEAD to 204 with no error.
  if (status !== 200 && status !== 206) throw new Error(`table_${table}:unexpected_status_${status}`);
}

async function checkSupabase() {
  return timeCheck(() => probeTable("profiles", "user_id"));
}

async function checkKv(): Promise<HealthCheckResult> {
  if (shouldBypassUpstashInCurrentEnv()) {
    if (process.env.VERCEL_ENV === "production") {
      return { ok: false, ms: null, error: "kv_not_configured" };
    }
    return {
      ok: true,
      ms: null,
      skipped: true,
      error: null,
    };
  }

  return timeCheck(async () => {
    try {
      if (await getRedis().ping() !== "PONG") throw new Error("invalid_ping_response");
    } catch (error) {
      throw new Error(kvFailureCode(error));
    }
  });
}

async function checkStripe() {
  return timeCheck(async () => {
    await stripeGet("/balance");
  });
}

async function checkMediaPipeline(): Promise<HealthCheckResult> {
  const started = Date.now();
  const snapshot = buildMediaPipelineCertificationSnapshot();

  if (snapshot.stage === "disabled") {
    return {
      ok: true,
      ms: null,
      skipped: true,
      error: null,
      warning: null,
      details: {
        stage: snapshot.stage,
        full_cutover: false,
      },
    };
  }

  if (snapshot.errors.length > 0) {
    return {
      ok: false,
      ms: Date.now() - started,
      error: `invalid_flags:${snapshot.errors.join(" | ")}`,
      warning: snapshot.warnings.join(" | ") || null,
      details: {
        stage: snapshot.stage,
        full_cutover: snapshot.fullCutoverEnabled,
      },
    };
  }

  try {
    await Promise.all(
      [
        "pro_media_library",
        "publication_workspaces",
        "publication_workspace_media",
        "media_variants",
        "media_processing_jobs",
      ].map((table) => probeTable(table)),
    );

    const [boosterBucket, privateBucket] = await Promise.all([
      supabaseAdmin.storage.getBucket("booster"),
      supabaseAdmin.storage.getBucket("inrcy-pro-media"),
    ]);
    if (boosterBucket.error) {
      throw new Error(`bucket_booster:${boosterBucket.error.message}`);
    }
    if (privateBucket.error) {
      throw new Error(`bucket_inrcy_pro_media:${privateBucket.error.message}`);
    }
    if (privateBucket.data?.public) {
      throw new Error("bucket_inrcy_pro_media_must_be_private");
    }

    const nowIso = new Date().toISOString();
    const staleWorkspaceIso = new Date(Date.now() - 30 * 60_000).toISOString();
    const [expiredJobs, stalePublishing, failedJobs, delayedPreparations] = await Promise.all([
      supabaseAdmin
        .from("media_processing_jobs")
        .select("id", { count: "exact", head: true })
        .eq("status", "processing")
        .lt("lock_expires_at", nowIso),
      supabaseAdmin
        .from("publication_workspaces")
        .select("id", { count: "exact", head: true })
        .eq("status", "publishing")
        .lt("updated_at", staleWorkspaceIso),
      supabaseAdmin
        .from("media_processing_jobs")
        .select("id", { count: "exact", head: true })
        .eq("status", "failed")
        .gte("updated_at", new Date(Date.now() - 24 * 60 * 60_000).toISOString()),
      // Requeueing a failed thumbnail updates both the workspace and the
      // worker. The original publish request is the stable start of the wait.
      supabaseAdmin
        .from("app_events")
        .select("id", { count: "exact", head: true })
        .eq("type", "publish_async_job")
        .eq("payload->>stage", "media_preparation")
        .in("payload->>status", ["queued", "preparing"])
        .lt("created_at", staleWorkspaceIso),
    ]);

    for (const [label, result] of [
      ["expired_jobs", expiredJobs],
      ["stale_publishing", stalePublishing],
      ["failed_jobs_24h", failedJobs],
      ["delayed_publication_preparations", delayedPreparations],
    ] as const) {
      if (result.error) throw new Error(`metric_${label}:${result.error.message}`);
      if (result.count == null) throw new Error(`metric_${label}:missing_count`);
    }

    const expiredJobCount = expiredJobs.count || 0;
    const stalePublishingCount = stalePublishing.count || 0;
    const failedJobCount = failedJobs.count || 0;
    const delayedCount = delayedPreparations.count || 0;
    const warningParts = [...snapshot.warnings];
    if (delayedCount > 0) {
      warningParts.push(`${delayedCount} publication(s) en préparation média depuis plus de 30 min`);
    }
    if (expiredJobCount > 0) {
      warningParts.push(`${expiredJobCount} job(s) avec lease expirée`);
    }
    if (stalePublishingCount > 0) {
      warningParts.push(`${stalePublishingCount} workspace(s) publishing depuis plus de 30 min`);
    }
    if (failedJobCount > 0) {
      warningParts.push(`${failedJobCount} job(s) échoué(s) sur les dernières 24 h`);
    }

    return {
      ok: true,
      ms: Date.now() - started,
      error: null,
      warning: warningParts.join(" | ") || null,
      details: {
        stage: snapshot.stage,
        full_cutover: snapshot.fullCutoverEnabled,
        expired_processing_jobs: expiredJobCount,
        stale_publishing_workspaces: stalePublishingCount,
        failed_jobs_24h: failedJobCount,
        delayed_publication_preparations: delayedCount,
      },
    };
  } catch (error) {
    return {
      ok: false,
      ms: Date.now() - started,
      error: normalizeError(error),
      warning: snapshot.warnings.join(" | ") || null,
      details: {
        stage: snapshot.stage,
        full_cutover: snapshot.fullCutoverEnabled,
      },
    };
  }
}

async function checkSmtp(): Promise<HealthCheckResult> {
  if (!canCheckSmtp()) {
    return {
      ok: true,
      ms: null,
      skipped: true,
      error: null,
    };
  }

  let authBlocked = false;
  const result = await timeCheck(async () => {
    const host = requireEnv("TX_SMTP_HOST");
    const port = Number(requireEnv("TX_SMTP_PORT"));
    const user = requireEnv("TX_SMTP_USER");
    const pass = requireEnv("TX_SMTP_PASS");
    const secureEnv = optionalEnv("TX_SMTP_SECURE", "");
    const isProd = process.env.NODE_ENV === "production";
    const tlsRejectUnauthorized =
      optionalEnv("TX_SMTP_TLS_REJECT_UNAUTHORIZED", isProd ? "true" : "false") !== "false";
    const secure =
      secureEnv === "true" ? true : secureEnv === "false" ? false : port === 465;
    const identity = { host, port, user, pass, secure };

    try {
      await assertTxSmtpCircuitClosed(identity);
      await verifySmtpWithHandshakeRetry(async (attempt) => {
        // The retry is only for the fast, pre-authentication OpenSSL protocol
        // alert observed from OVH. Bound its second connection to five seconds
        // so a health cron cannot be held up by an intermittent server.
        const retryTimeout = attempt === 2 ? 5_000 : 15_000;
        const transporter = nodemailer.createTransport({
          host,
          port,
          secure,
          auth: { user, pass },
          connectionTimeout: retryTimeout,
          greetingTimeout: retryTimeout,
          socketTimeout: attempt === 2 ? 5_000 : 20_000,
          tls: {
            rejectUnauthorized: tlsRejectUnauthorized,
          },
        });
        await transporter.verify();
      });
      await clearTxSmtpCircuit(identity);
    } catch (error) {
      authBlocked = isTxSmtpAuthenticationFailure(error) || isTxSmtpCircuitOpenError(error);
      await openTxSmtpCircuit(error, identity);
      throw error;
    }
  });
  if (result.ok || !authBlocked || !canUseTxResendFallback()) return result;
  const quotaStatus = await readTxResendFallbackQuotaStatus();
  const quota = quotaStatus.state;
  if (quota) return {
    ok: false,
    ms: result.ms,
    error: quota.scope === "daily" ? "TX_RESEND_DAILY_QUOTA_EXCEEDED" : "TX_RESEND_MONTHLY_QUOTA_EXCEEDED",
    warning: "Authentification SMTP refusée ; le quota du secours mail est atteint.",
    details: {
      provider: "resend", smtp_auth_blocked: true, quota_scope: quota.scope,
      retry_at: quota.retryAt, retry_at_is_estimate: quota.retryAtIsEstimate, quota_state_storage: quota.storage,
    },
  };
  const fallback = await timeCheck(() => verifyTxResendFallback(optionalEnv("TX_MAIL_FROM", process.env.TX_SMTP_USER || "")));
  return {
    ...fallback,
    ms: (result.ms || 0) + (fallback.ms || 0),
    warning: !fallback.ok
      ? "Authentification SMTP refusée. La vérification du domaine Resend a échoué."
      : quotaStatus.storage === "unavailable"
        ? "Authentification SMTP refusée. Domaine Resend vérifié mais état partagé des quotas inconnu."
        : "Authentification SMTP refusée. Domaine du secours Resend vérifié, capacité d’envoi non vérifiée.",
    details: { provider: "resend", smtp_auth_blocked: true, quota_state_storage: quotaStatus.storage, send_capacity_verified: false },
  };
}

export async function runDeepHealthChecks(): Promise<DeepHealthReport> {
  const started = Date.now();

  const [supabase, kv, stripe, smtp, mediaPipeline] = await Promise.all([
    checkSupabase(),
    checkKv(),
    checkStripe(),
    checkSmtp(),
    checkMediaPipeline(),
  ]);

  const checks: Record<HealthCheckName, HealthCheckResult> = {
    supabase,
    kv,
    stripe,
    smtp,
    media_pipeline: mediaPipeline,
  };

  const ok = Object.values(checks).every((check) => check.ok);

  return {
    ok,
    ts: new Date().toISOString(),
    version: getVersion(),
    total_ms: Date.now() - started,
    checks,
  };
}
