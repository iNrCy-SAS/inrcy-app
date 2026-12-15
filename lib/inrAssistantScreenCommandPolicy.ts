import { isAccountingDashboardRoute, type DashboardEdition } from "./dashboardEdition.ts";
import type { InrAssistantUiAction } from "./inrAssistantUiActions.ts";

/** An allowed tool name never grants all of its commands. Keep the Basic
 * command surface independent from Premium/commercial form handlers. */
export const INR_ASSISTANT_BASIC_SCREEN_COMMANDS = [
  "configure_video_retouch", "select_video_source", "save_video_retouch", "optimize_media",
  "select_image_source", "configure_image_retouch", "reset_image_retouch", "save_image_retouch",
  "download_media", "download_stats_report", "download_account_export", "download_subscription_invoice", "configure_cookie_consent",
  "generate_website_widget_code", "show_website_widget_code", "copy_website_widget_code",
  "configure_business_form", "configure_media_library", "configure_stats_view", "download_badge_qr",
] as const;

const ACCOUNTING_COMMANDS = new Set(["export_document_pdf", "prepare_document_mail", "create_document_template"]);

export function isInrAssistantAccountingAction(action: InrAssistantUiAction): boolean {
  if (action.type === "command") return ACCOUNTING_COMMANDS.has(action.command.command);
  const url = new URL(action.navigation.href, "https://app.inrcy.local");
  return isAccountingDashboardRoute(url.pathname, url.searchParams);
}

export function isInrAssistantScreenCommandAllowed(edition: DashboardEdition, command: string, accountingAccess = false): boolean {
  if (ACCOUNTING_COMMANDS.has(command)) return accountingAccess === true;
  return edition !== "basic" || INR_ASSISTANT_BASIC_SCREEN_COMMANDS.some(allowed => allowed === command);
}
