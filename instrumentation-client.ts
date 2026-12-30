// This file configures the initialization of Sentry on the client.
// The added config here will be used whenever a user loads a page in their browser.
// https://docs.sentry.io/platforms/javascript/guides/nextjs/

import * as Sentry from "@sentry/nextjs";
import { filterSentryEvent, scrubSentrySpan } from "@/lib/observability/sentryEventFilter";
import { resolveTracesSampleRate } from "@/lib/observability/sentrySampling";
import { installExpectedClientRejectionGuard } from "@/lib/clientExpectedErrors";

installExpectedClientRejectionGuard();

/** A resource error can be the rejection reason itself. Never read a URL,
 * selector or arbitrary element attribute into a diagnostic tag. */
function rejectedResourceType(original: unknown) {
  try {
    if (!original || typeof original !== "object") return;
    const reason = "type" in original && original.type === "unhandledrejection" && "reason" in original
      ? original.reason : original;
    if (!(reason instanceof Event) || reason.type !== "error") return;
    const target = reason.target as HTMLElement | null;
    switch (target?.tagName) {
      case "SCRIPT": return "script";
      case "IMG": return "image";
      case "VIDEO": return "video";
      case "AUDIO": return "audio";
      case "LINK": {
        const link = target as HTMLLinkElement;
        switch (link.rel) {
          case "stylesheet": return "stylesheet";
          case "modulepreload": return "modulepreload";
          case "icon": return "icon";
          case "preload":
            switch (link.as) {
              case "font": return "preload_font";
              case "style": return "preload_style";
              case "script": return "preload_script";
              case "image": return "preload_image";
              default: return "preload";
            }
          default: return "link";
        }
      }
    }
  } catch {
    // Inaccessible DOM objects must never prevent the original capture.
  }
}

const sentryDsn = process.env.NEXT_PUBLIC_SENTRY_DSN;

if (sentryDsn) {
  Sentry.init({
    dsn: sentryDsn,
    environment: process.env.NEXT_PUBLIC_VERCEL_ENV || process.env.NODE_ENV,
    release: process.env.NEXT_PUBLIC_VERCEL_GIT_COMMIT_SHA || undefined,
    sendDefaultPii: false,
    tracesSampleRate: resolveTracesSampleRate(process.env.NEXT_PUBLIC_SENTRY_TRACES_SAMPLE_RATE),
    beforeSendSpan(span) {
      return scrubSentrySpan(span);
    },
    beforeSendTransaction(event) {
      return filterSentryEvent(event, { scrubHeaders: true });
    },
    beforeSend(event, hint) {
      const resource = rejectedResourceType(hint?.originalException);
      if (resource) {
        event.tags = { ...event.tags, resource_type: resource };
        // The SDK's serialized DOM target may include private attributes.
        if (event.extra) delete event.extra.__serialized__;
      }
      return filterSentryEvent(event, { dropExpectedClientErrors: true });
    },
  });
}

export const onRouterTransitionStart = Sentry.captureRouterTransitionStart;
