import { NextResponse } from "next/server";
import { createHash } from "node:crypto";
import { Redis } from "@upstash/redis";
import { withApi } from "@/lib/observability/withApi";
import { optionalEnv, requireEnv } from "@/lib/env";
import { runDeepHealthChecks } from "@/lib/health/checks";
import { log } from "@/lib/observability/logger";
import { captureApiException } from "@/lib/observability/sentry";
import { sendMonitoringMail } from "@/lib/txMailer";
import { isTxSmtpCircuitOpenError } from "@/lib/txSmtpCircuit";
import { shouldBypassUpstashInCurrentEnv } from "@/lib/upstashMode";

export const runtime = "nodejs";

function isAuthorizedCron(req: Request) {
  const cronSecret = process.env.VERCEL_CRON_SECRET || process.env.CRON_SECRET || "";
  if (!cronSecret) return false;

  const auth = req.headers.get("authorization") || "";
  const bearer = auth.startsWith("Bearer ") ? auth.slice(7).trim() : "";
  const headerSecret = (req.headers.get("x-cron-secret") || "").trim();
  const querySecret = new URL(req.url).searchParams.get("secret") || "";

  return bearer === cronSecret || headerSecret === cronSecret || querySecret === cronSecret;
}

function getRedis() {
  const url = requireEnv("KV_REST_API_URL");
  const token = requireEnv("KV_REST_API_TOKEN");
  return new Redis({ url, token, retry: { retries: 0 }, signal: () => AbortSignal.timeout(2500) });
}

function buildAlertBody(report: Awaited<ReturnType<typeof runDeepHealthChecks>>) {
  const lines = [
    `Santé infra iNrCy: ${report.ok ? "OK" : "KO"}`,
    `Date: ${report.ts}`,
    `Version: ${report.version || "n/a"}`,
    `Durée totale: ${report.total_ms} ms`,
    "",
    ...Object.entries(report.checks).map(([name, check]) => {
      const parts = [name, check.ok ? "OK" : "KO"];
      if (check.skipped) parts.push("skipped");
      if (typeof check.ms === "number") parts.push(`${check.ms} ms`);
      if (check.error) parts.push(`error=${check.error}`);
      if (check.warning) parts.push(`warning=${check.warning}`);
      if (check.details) parts.push(`details=${JSON.stringify(check.details)}`);
      return `- ${parts.join(" | ")}`;
    }),
  ];

  return lines.join("\n");
}

type Report = Awaited<ReturnType<typeof runDeepHealthChecks>>;
type AlertStatus = "not_needed" | "not_configured" | "deduplicated" | "sent" | "failed";

function failureFingerprint(report: Report) {
  const failures = Object.entries(report.checks)
    .filter(([, check]) => !check.ok)
    .map(([name, check]) => ({ name, error: check.error || null }));
  return createHash("sha256").update(JSON.stringify(failures)).digest("hex").slice(0, 20);
}

// Keep only the current incident per warm instance if Redis itself is down.
let lastAlert: { fingerprint: string; until: number } | undefined;
let lastLog: { fingerprint: string; until: number } | undefined;

async function sendFailureAlert(report: Report, fingerprint: string): Promise<AlertStatus> {
  const alertTo = optionalEnv("HEALTHCHECK_ALERT_TO", "").trim();
  if (!alertTo) return "not_configured";

  const configured = Number(optionalEnv("HEALTHCHECK_ALERT_DEDUPE_SECONDS", "21600"));
  const dedupeSeconds = Number.isSafeInteger(configured) && configured > 0 ? configured : 21600;
  const key = `healthcheck:alert:${fingerprint}`;
  let redis: Redis | undefined;

  if (report.checks.kv.ok && !shouldBypassUpstashInCurrentEnv()) {
    try {
      redis = getRedis();
      // Only a short lease until delivery succeeds. Retry on the next cron if SMTP fails.
      if (await redis.set(key, "1", { nx: true, ex: Math.min(120, dedupeSeconds) }) !== "OK") return "deduplicated";
    } catch {
      redis = undefined;
    }
  }

  if (!redis && lastAlert?.fingerprint === fingerprint && lastAlert.until > Date.now()) return "deduplicated";

  const text = buildAlertBody(report);
  await sendMonitoringMail({
    to: alertTo,
    subject: "iNrCy — Alerte healthcheck infra",
    text,
    html: `<pre>${text.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;")}</pre>`,
  });
  lastAlert = { fingerprint, until: Date.now() + dedupeSeconds * 1000 };
  await redis?.expire(key, dedupeSeconds).catch(() => undefined);
  return "sent";
}

async function shouldEmitFailureLog(report: Report, fingerprint: string) {
  const configuredSeconds = Number(
    optionalEnv("HEALTHCHECK_FAILURE_LOG_DEDUPE_SECONDS", "3600"),
  );
  const dedupeSeconds = Number.isFinite(configuredSeconds)
    ? Math.min(24 * 60 * 60, Math.max(5 * 60, Math.floor(configuredSeconds)))
    : 3600;

  if (report.checks.kv.ok && !shouldBypassUpstashInCurrentEnv()) {
    try {
      const result = await getRedis().set(
        `healthcheck:failure-log:${fingerprint}`,
        "1",
        { nx: true, ex: dedupeSeconds },
      );
      return result === "OK";
    } catch {
      // Fall back to the same per-instance deduplication as a failed ping.
    }
  }
  if (lastLog?.fingerprint === fingerprint && lastLog.until > Date.now()) return false;
  lastLog = { fingerprint, until: Date.now() + dedupeSeconds * 1000 };
  return true;
}

export const GET = withApi(async (req) => {
  if (!isAuthorizedCron(req)) {
    return NextResponse.json({ error: "Accès non autorisé." }, { status: 401 });
  }

  const report = await runDeepHealthChecks();
  const delayed = Number(report.checks.media_pipeline?.details?.delayed_publication_preparations || 0);
  if (delayed > 0) {
    log.warn("cron_health_publication_preparation_delayed", {
      route: "/api/cron/health",
      delayed_publication_preparations: delayed,
      threshold_minutes: 30,
    });
  }
  let alertStatus: AlertStatus = "not_needed";

  if (!report.ok) {
    const fingerprint = failureFingerprint(report);
    try {
      alertStatus = await sendFailureAlert(report, fingerprint);
    } catch (error) {
      alertStatus = "failed";
      const alertLog = isTxSmtpCircuitOpenError(error) ? log.info : log.error;
      alertLog("cron_health_alert_failed", {
        route: "/api/cron/health",
        error: isTxSmtpCircuitOpenError(error) ? "smtp_circuit_open" : "monitoring_mail_failed",
      });
    }

    const failureDetails = {
      route: "/api/cron/health",
      checks: report.checks,
      total_ms: report.total_ms,
      alert_sent: alertStatus === "sent",
      alert_status: alertStatus,
    };
    if (await shouldEmitFailureLog(report, fingerprint)) {
      log.error("cron_health_failed", failureDetails);
      if (!report.checks.kv.ok) {
        captureApiException(req, new Error(report.checks.kv.error || "kv_unavailable"), {
          area: "health", operation: "redis_ping", statusCode: 503,
        });
      }
    } else {
      log.info("cron_health_failure_deduplicated", failureDetails);
    }
  } else {
    lastAlert = undefined;
    lastLog = undefined;
    log.info("cron_health_ok", {
      route: "/api/cron/health",
      total_ms: report.total_ms,
      media_pipeline: report.checks.media_pipeline,
    });
  }

  return NextResponse.json(
    {
      ...report,
      alert_sent: alertStatus === "sent",
      alert_status: alertStatus,
    },
    { status: report.ok ? 200 : 503 }
  );
}, { route: "/api/cron/health" });
